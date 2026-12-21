package com.teamscheduler.engine.command

import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.IdGenerator
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.persist.IntegrityRepair
import com.teamscheduler.engine.recurrence.AutomationProcessor
import com.teamscheduler.engine.recurrence.RecurrenceMaterializer
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.PaletteKind
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.WeekWindow
import com.teamscheduler.engine.time.formatMinuteOfDay
import java.time.LocalDateTime

/**
 * The single place where board state changes. Every command is validated and checked against
 * the acting member's role before a new immutable state is produced.
 */
class BoardReducer(
    private val ids: IdGenerator,
    private val clock: () -> LocalDateTime,
) {
    private val materializer = RecurrenceMaterializer(ids)
    private val automation = AutomationProcessor(ids)

    fun reduce(state: BoardState, command: Command, actor: Member? = state.viewer ?: state.owner): Outcome {
        val who = actor ?: return Outcome.Rejected("No one is signed in to this board")
        val outcome = try {
            apply(state, command, who)
        } catch (e: IllegalArgumentException) {
            Outcome.Rejected(e.message ?: "Invalid change")
        }
        return if (outcome is Outcome.Applied && outcome.state !== state) {
            outcome.copy(state = outcome.state.copy(revision = state.revision + 1))
        } else {
            outcome
        }
    }

    private fun reject(reason: String) = Outcome.Rejected(reason)

    private fun apply(state: BoardState, command: Command, actor: Member): Outcome {
        val now = clock()
        return when (command) {
            is Command.CreateTask -> createTask(state, command.draft, actor, now)
            is Command.UpdateTask -> updateTask(state, command, actor, now)
            is Command.DeleteTask -> deleteTask(state, command, actor)
            is Command.PlaceTask -> placeTask(state, command, actor, now)
            is Command.UnscheduleTask -> {
                val task = state.task(command.taskId) ?: return reject("Task not found")
                if (!AccessPolicy.canSchedule(actor, task)) return reject("${actor.role.label}s cannot reschedule this task")
                if (task.start == null) return Outcome.Applied(state)
                Outcome.Applied(
                    state.replaceTask(task.copy(start = null, occurrence = task.occurrence?.copy(detached = true), updatedAt = now)),
                    "'${task.title}' moved to the backlog",
                    task.id,
                )
            }
            is Command.ResizeTask -> {
                val task = state.task(command.taskId) ?: return reject("Task not found")
                if (!AccessPolicy.canSchedule(actor, task) && !AccessPolicy.canEdit(actor, task)) return reject("You cannot resize this task")
                val duration = Task.clampDuration(command.durationMinutes)
                val start = task.start
                if (start != null && start.minute + duration > MINUTES_PER_DAY) return reject("Would run past midnight")
                Outcome.Applied(
                    state.replaceTask(task.copy(durationMinutes = duration, occurrence = task.occurrence?.copy(detached = true), updatedAt = now)),
                    null,
                    task.id,
                )
            }
            is Command.AssignTask -> {
                val task = state.task(command.taskId) ?: return reject("Task not found")
                if (!AccessPolicy.canAssign(actor, task)) return reject("${actor.role.label}s cannot reassign this task")
                validateAssignee(state, command.assigneeId, task, actor)?.let { return reject(it) }
                val name = state.member(command.assigneeId)?.name ?: "nobody"
                Outcome.Applied(
                    state.replaceTask(task.copy(assigneeId = command.assigneeId, occurrence = task.occurrence?.copy(detached = true), updatedAt = now)),
                    "'${task.title}' assigned to $name",
                    task.id,
                )
            }
            is Command.ChangeStatus -> changeStatus(state, command, actor, now)
            is Command.SetPinned -> {
                val task = state.task(command.taskId) ?: return reject("Task not found")
                if (!AccessPolicy.canEdit(actor, task)) return reject("You cannot edit this task")
                Outcome.Applied(state.replaceTask(task.copy(pinned = command.pinned, updatedAt = now)), null, task.id)
            }
            is Command.ApplyReshuffle -> applyReshuffle(state, command, actor, now)
            is Command.ApplyDispatch -> {
                if (!AccessPolicy.has(actor, Permission.ASSIGN_ANY)) return reject("Only the owner can auto-dispatch")
                var applied = 0
                val updated = command.plan.assignments.mapNotNull { a ->
                    val t = state.task(a.taskId) ?: return@mapNotNull null
                    if (t.assigneeId != null || !t.isOpen || state.member(a.memberId)?.active != true) return@mapNotNull null
                    applied++
                    t.copy(assigneeId = a.memberId, updatedAt = now)
                }
                if (applied == 0) return reject("Nothing left to dispatch")
                Outcome.Applied(state.replaceTasks(updated), "Dispatched $applied task${if (applied == 1) "" else "s"}")
            }
            is Command.UpsertMember -> upsertMember(state, command.member, actor)
            is Command.SetMemberActive -> {
                if (!AccessPolicy.has(actor, Permission.MANAGE_MEMBERS)) return reject("Only the owner can manage members")
                val m = state.member(command.memberId) ?: return reject("Member not found")
                if (!command.active && m.role == Role.OWNER && state.members.count { it.role == Role.OWNER && it.active } <= 1) {
                    return reject("The studio needs at least one active owner")
                }
                Outcome.Applied(state.copy(members = state.members.map { if (it.id == m.id) it.copy(active = command.active) else it }))
            }
            is Command.RemoveMember -> removeMember(state, command, actor)
            is Command.UpsertSeries -> upsertSeries(state, command, actor, now)
            is Command.DeleteSeries -> {
                if (!AccessPolicy.has(actor, Permission.MANAGE_SERIES)) return reject("Only the owner can manage recurring work")
                val series = state.series(command.seriesId) ?: return reject("Recurring task not found")
                val today = now.toLocalDate()
                val tasks = state.tasks.mapNotNull { t ->
                    val occ = t.occurrence
                    if (occ == null || occ.seriesId != series.id) return@mapNotNull t
                    if (command.removeOpenInstances && t.status == TaskStatus.TODO && !occ.date.isBefore(today)) null
                    else t.copy(occurrence = null)
                }
                Outcome.Applied(
                    state.copy(series = state.series.filter { it.id != series.id }, tasks = tasks),
                    "Deleted '${series.title}'",
                )
            }
            is Command.SetSeriesPaused -> {
                if (!AccessPolicy.has(actor, Permission.MANAGE_SERIES)) return reject("Only the owner can manage recurring work")
                val series = state.series(command.seriesId) ?: return reject("Recurring task not found")
                upsertSeries(state, Command.UpsertSeries(series.copy(paused = command.paused)), actor, now)
            }
            is Command.SetViewer -> {
                state.member(command.memberId) ?: return reject("Member not found")
                Outcome.Applied(state.copy(settings = state.settings.copy(viewerId = command.memberId)))
            }
            is Command.SetFocus -> Outcome.Applied(state.copy(settings = state.settings.copy(focusMode = command.focus)))
            is Command.SetTheme -> {
                if (state.allPalettes().none { it.id == command.selection.paletteId }) return reject("Unknown palette")
                Outcome.Applied(state.copy(settings = state.settings.copy(theme = command.selection)))
            }
            is Command.SavePalette -> {
                val p = command.palette
                if (p.kind != PaletteKind.CUSTOM) return reject("Built-in palettes cannot be overwritten")
                if (p.name.isBlank()) return reject("Give the palette a name")
                val exists = state.customPalettes.any { it.id == p.id }
                val palettes = if (exists) state.customPalettes.map { if (it.id == p.id) p else it } else state.customPalettes + p
                Outcome.Applied(
                    state.copy(customPalettes = palettes, settings = state.settings.copy(theme = state.settings.theme.copy(paletteId = p.id))),
                    "Palette '${p.name}' saved",
                )
            }
            is Command.DeletePalette -> {
                if (BuiltInPalettes.byId(command.paletteId) != null) return reject("Built-in palettes cannot be deleted")
                val theme = if (state.settings.theme.paletteId == command.paletteId) {
                    state.settings.theme.copy(paletteId = BuiltInPalettes.FOREST_ID)
                } else {
                    state.settings.theme
                }
                Outcome.Applied(
                    state.copy(
                        customPalettes = state.customPalettes.filter { it.id != command.paletteId },
                        settings = state.settings.copy(theme = theme),
                    ),
                )
            }
            is Command.UpdateGrid -> Outcome.Applied(state.copy(settings = state.settings.copy(grid = command.config)))
            is Command.RunAutomation -> {
                val result = automation.run(state, command.now)
                // Nothing to do: keep the same instance so callers can skip saving.
                if (!result.changed) return Outcome.Applied(state)
                val withStamp = result.state.copy(settings = result.state.settings.copy(lastAutomationRun = command.now))
                val headline = result.events.filter { it.kind != com.teamscheduler.engine.recurrence.AutomationKind.MATERIALIZED }
                Outcome.Applied(
                    withStamp,
                    when {
                        headline.isEmpty() -> null
                        headline.size == 1 -> "${headline[0].kind.label}: ${headline[0].taskTitle}"
                        else -> "Automation updated ${headline.size} tasks"
                    },
                )
            }
            is Command.MaterializeRange -> {
                val created = materializer.materialize(state, command.range, command.now)
                if (created.isEmpty()) Outcome.Applied(state) else Outcome.Applied(state.copy(tasks = state.tasks + created))
            }
            is Command.ReplaceState -> {
                if (!AccessPolicy.has(actor, Permission.MANAGE_MEMBERS)) return reject("Only the owner can replace the board")
                val (repaired, fixes) = IntegrityRepair.repair(command.state)
                Outcome.Applied(
                    repaired.copy(revision = state.revision),
                    command.reason + if (fixes.isNotEmpty()) " (${fixes.size} fix${if (fixes.size == 1) "" else "es"} applied)" else "",
                )
            }
        }
    }

    // ---- Tasks ----

    private fun validateDraft(state: BoardState, draft: TaskDraft, selfId: com.teamscheduler.engine.model.TaskId?): String? {
        if (draft.title.isBlank()) return "Give the task a title"
        if (draft.title.length > 200) return "Title is too long"
        val duration = Task.clampDuration(draft.durationMinutes)
        draft.start?.let { if (it.minute + duration > MINUTES_PER_DAY) return "The task would run past midnight" }
        if (draft.reviewerId != null && state.member(draft.reviewerId) == null) return "Reviewer not found"
        if (draft.reviewerId != null && draft.reviewerId == draft.assigneeId) return "Someone else should review the work"
        for (dep in draft.dependsOn) {
            if (state.task(dep) == null) return "A dependency no longer exists"
            if (selfId != null && dep == selfId) return "A task cannot depend on itself"
        }
        if (selfId != null) {
            val graph = DependencyGraph(state.tasks)
            for (dep in draft.dependsOn) {
                if (graph.wouldCreateCycle(selfId, dep)) return "That dependency would create a loop"
            }
        }
        return null
    }

    private fun validateAssignee(state: BoardState, assigneeId: com.teamscheduler.engine.model.MemberId?, task: Task?, actor: Member): String? {
        if (assigneeId == null) return null
        val m = state.member(assigneeId) ?: return "Assignee not found"
        if (!m.active) return "${m.name} is inactive"
        if (m.role == Role.OBSERVER) return "Observers cannot take tasks"
        if (task != null && !task.assigneeConstraint.allows(m.kind)) return "This task is for ${task.assigneeConstraint.label.lowercase()}"
        if (!AccessPolicy.has(actor, Permission.ASSIGN_ANY) && assigneeId != actor.id) return "You can only assign tasks to yourself"
        return null
    }

    private fun createTask(state: BoardState, draft: TaskDraft, actor: Member, now: LocalDateTime): Outcome {
        if (!AccessPolicy.has(actor, Permission.CREATE_TASK)) return reject("${actor.role.label}s cannot create tasks")
        validateDraft(state, draft, null)?.let { return reject(it) }
        val assignee = draft.assigneeId ?: if (actor.role == Role.COLLABORATOR) actor.id else null
        if (assignee != null) {
            val m = state.member(assignee) ?: return reject("Assignee not found")
            if (!draft.assigneeConstraint.allows(m.kind)) return reject("This task is for ${draft.assigneeConstraint.label.lowercase()}")
            validateAssignee(state, assignee, null, actor)?.let { return reject(it) }
        }
        val task = Task(
            id = ids.taskId(),
            title = draft.title.trim(),
            notes = draft.notes.trim(),
            priority = draft.priority,
            assigneeId = assignee,
            reviewerId = draft.reviewerId,
            durationMinutes = Task.clampDuration(draft.durationMinutes),
            start = draft.start,
            due = draft.due,
            dependsOn = draft.dependsOn,
            resources = cleanTags(draft.resources),
            requiredSkills = cleanSkills(draft.requiredSkills),
            assigneeConstraint = draft.assigneeConstraint,
            pinned = draft.pinned,
            visibility = draft.visibility,
            autoComplete = draft.autoComplete,
            createdAt = now,
        )
        return Outcome.Applied(state.copy(tasks = state.tasks + task), "Created '${task.title}'", task.id)
    }

    private fun updateTask(state: BoardState, cmd: Command.UpdateTask, actor: Member, now: LocalDateTime): Outcome {
        val old = state.task(cmd.taskId) ?: return reject("Task not found")
        if (!AccessPolicy.canEdit(actor, old)) return reject("${actor.role.label}s cannot edit this task")
        val draft = cmd.draft
        validateDraft(state, draft, old.id)?.let { return reject(it) }
        if (draft.assigneeId != old.assigneeId) {
            if (!AccessPolicy.canAssign(actor, old)) return reject("You cannot reassign this task")
            validateAssignee(state, draft.assigneeId, old.copy(assigneeConstraint = draft.assigneeConstraint), actor)?.let { return reject(it) }
        }
        if ((draft.start != old.start || draft.durationMinutes != old.durationMinutes) && !AccessPolicy.canSchedule(actor, old)) {
            return reject("You cannot reschedule this task")
        }
        val scheduleChanged = draft.start != old.start || draft.durationMinutes != old.durationMinutes || draft.assigneeId != old.assigneeId
        val updated = old.copy(
            title = draft.title.trim(),
            notes = draft.notes.trim(),
            priority = draft.priority,
            assigneeId = draft.assigneeId,
            reviewerId = draft.reviewerId,
            durationMinutes = Task.clampDuration(draft.durationMinutes),
            start = draft.start,
            due = draft.due,
            dependsOn = draft.dependsOn,
            resources = cleanTags(draft.resources),
            requiredSkills = cleanSkills(draft.requiredSkills),
            assigneeConstraint = draft.assigneeConstraint,
            pinned = draft.pinned,
            visibility = draft.visibility,
            autoComplete = draft.autoComplete,
            occurrence = old.occurrence?.let { if (scheduleChanged || draft.title.trim() != old.title) it.copy(detached = true) else it },
            updatedAt = now,
        )
        return Outcome.Applied(state.replaceTask(updated), "Saved '${updated.title}'", updated.id)
    }

    private fun deleteTask(state: BoardState, cmd: Command.DeleteTask, actor: Member): Outcome {
        val task = state.task(cmd.taskId) ?: return reject("Task not found")
        if (!AccessPolicy.canDelete(actor, task)) return reject("${actor.role.label}s cannot delete this task")
        val tasks = state.tasks.filter { it.id != task.id }.map { t ->
            if (task.id in t.dependsOn) t.copy(dependsOn = t.dependsOn - task.id) else t
        }
        // Remember deleted occurrences so they are not re-created.
        val series = task.occurrence?.let { occ ->
            state.series.map { s -> if (s.id == occ.seriesId) s.copy(skippedDates = s.skippedDates + occ.date) else s }
        } ?: state.series
        return Outcome.Applied(state.copy(tasks = tasks, series = series), "Deleted '${task.title}'")
    }

    private fun placeTask(state: BoardState, cmd: Command.PlaceTask, actor: Member, now: LocalDateTime): Outcome {
        val task = state.task(cmd.taskId) ?: return reject("Task not found")
        if (!AccessPolicy.canSchedule(actor, task)) return reject("${actor.role.label}s cannot move this task")
        if (task.status.isClosed) return reject("Reopen '${task.title}' before moving it")
        if (cmd.start.minute + task.durationMinutes > MINUTES_PER_DAY) return reject("'${task.title}' would run past midnight")
        var assignee = task.assigneeId
        if (cmd.assigneeId != null && cmd.assigneeId != task.assigneeId) {
            if (!AccessPolicy.canAssign(actor, task)) return reject("You cannot hand this task to someone else")
            validateAssignee(state, cmd.assigneeId, task, actor)?.let { return reject(it) }
            assignee = cmd.assigneeId
        }
        if (task.start == cmd.start && assignee == task.assigneeId) return Outcome.Applied(state)
        val moved = task.copy(
            start = cmd.start,
            assigneeId = assignee,
            occurrence = task.occurrence?.copy(detached = true),
            updatedAt = now,
        )
        val day = cmd.start.date.dayOfWeek.name.take(3).lowercase().replaceFirstChar(Char::uppercase)
        return Outcome.Applied(state.replaceTask(moved), "'${task.title}' → $day ${formatMinuteOfDay(cmd.start.minute)}", task.id)
    }

    private fun changeStatus(state: BoardState, cmd: Command.ChangeStatus, actor: Member, now: LocalDateTime): Outcome {
        val task = state.task(cmd.taskId) ?: return reject("Task not found")
        var target = cmd.status
        var reviewer = task.reviewerId
        var note = cmd.note

        // Finishing work that needs review routes it to the reviewer instead (unless the reviewer or owner closes it).
        if (target == TaskStatus.DONE && task.status != TaskStatus.IN_REVIEW) {
            val needed = automation.reviewerFor(task, state)
            val selfApproved = actor.role == Role.OWNER || actor.id == needed
            if (needed != null && !selfApproved) {
                target = TaskStatus.IN_REVIEW
                reviewer = needed
                if (note.isBlank()) note = "Submitted for review"
            }
        }
        if (target == TaskStatus.IN_REVIEW && reviewer == null) {
            reviewer = automation.reviewerFor(task, state) ?: state.owner?.id
        }
        if (!AccessPolicy.canChangeStatus(actor, task, target)) {
            return reject("${actor.role.label}s cannot move '${task.title}' from ${task.status.label.lowercase()} to ${target.label.lowercase()}")
        }
        if (task.status == TaskStatus.IN_REVIEW && target == TaskStatus.IN_PROGRESS && note.isBlank()) note = "Changes requested"
        val updated = task.copy(
            status = target,
            reviewerId = reviewer,
            completedAt = if (target == TaskStatus.DONE) now else if (target.isClosed) task.completedAt else null,
            updatedAt = now,
            statusNote = note,
        )
        var next = state.replaceTask(updated)
        // Completing a recurring instance makes sure its next occurrence exists.
        if (target == TaskStatus.DONE) {
            task.occurrence?.let { occ ->
                materializer.nextInstance(next, occ.seriesId, occ.date, now)?.let { next = next.copy(tasks = next.tasks + it) }
            }
        }
        val msg = when (target) {
            TaskStatus.IN_REVIEW -> "'${task.title}' sent to ${state.member(reviewer)?.name ?: "review"}"
            TaskStatus.DONE -> "'${task.title}' done"
            else -> "'${task.title}': ${target.label.lowercase()}"
        }
        return Outcome.Applied(next, msg, task.id)
    }

    private fun applyReshuffle(state: BoardState, cmd: Command.ApplyReshuffle, actor: Member, now: LocalDateTime): Outcome {
        val ownOnly = cmd.plan.moves.all { it.fromAssignee == actor.id && it.toAssignee == actor.id }
        if (!AccessPolicy.canReshuffle(actor, ownOnly)) return reject("${actor.role.label}s can only reshuffle their own work")
        var applied = 0
        var stale = 0
        val updated = cmd.plan.moves.mapNotNull { mv ->
            val t = state.task(mv.taskId)
            if (t == null || t.status != TaskStatus.TODO || t.start != mv.from || t.assigneeId != mv.fromAssignee) {
                stale++
                return@mapNotNull null
            }
            applied++
            t.copy(
                start = mv.to,
                assigneeId = mv.toAssignee,
                occurrence = t.occurrence?.copy(detached = true),
                updatedAt = now,
                statusNote = "Reshuffled: " + mv.reasons.joinToString(", ") { it.label.lowercase() },
            )
        }
        if (applied == 0) return reject(if (stale > 0) "The board changed since this plan was made — run reshuffle again" else "Nothing to move")
        val msg = "Reshuffled $applied task${if (applied == 1) "" else "s"}" + if (stale > 0) " ($stale skipped: changed meanwhile)" else ""
        return Outcome.Applied(state.replaceTasks(updated), msg)
    }

    // ---- Members ----

    private fun upsertMember(state: BoardState, member: Member, actor: Member): Outcome {
        if (!AccessPolicy.has(actor, Permission.MANAGE_MEMBERS)) return reject("Only the owner can manage members")
        if (member.name.isBlank()) return reject("Give the member a name")
        if (member.kind == MemberKind.AI_AGENT && member.role != Role.AGENT) return reject("AI agents use the agent role")
        if (member.kind == MemberKind.HUMAN && member.role == Role.AGENT) return reject("People cannot use the agent role")
        if (member.maxConcurrent < 1) return reject("Parallel limit must be at least 1")
        if (member.dailyCapacityMinutes < 15) return reject("Daily capacity is too small")
        member.agent?.supervisorId?.let { sid ->
            val sup = state.member(sid) ?: return reject("Supervisor not found")
            if (sup.kind != MemberKind.HUMAN) return reject("Supervisors must be people")
        }
        val cleaned = member.copy(
            name = member.name.trim(),
            skills = cleanSkills(member.skills),
            maxConcurrent = if (member.kind == MemberKind.HUMAN) 1 else member.maxConcurrent,
            availability = member.availability.normalized(),
        )
        val exists = state.members.any { it.id == member.id }
        val members = if (exists) state.members.map { if (it.id == member.id) cleaned else it } else state.members + cleaned
        if (members.none { it.role == Role.OWNER && it.active }) return reject("The studio needs at least one active owner")
        return Outcome.Applied(state.copy(members = members), "Saved ${cleaned.name}")
    }

    private fun removeMember(state: BoardState, cmd: Command.RemoveMember, actor: Member): Outcome {
        if (!AccessPolicy.has(actor, Permission.MANAGE_MEMBERS)) return reject("Only the owner can manage members")
        val m = state.member(cmd.memberId) ?: return reject("Member not found")
        if (m.role == Role.OWNER && state.members.count { it.role == Role.OWNER } <= 1) return reject("The last owner cannot be removed")
        val members = state.members.filter { it.id != m.id }.map { other ->
            val profile = other.agent
            if (profile?.supervisorId == m.id) other.copy(agent = profile.copy(supervisorId = null)) else other
        }
        val tasks = state.tasks.map { t ->
            t.copy(
                assigneeId = if (t.assigneeId == m.id) null else t.assigneeId,
                reviewerId = if (t.reviewerId == m.id) null else t.reviewerId,
            )
        }
        val series = state.series.map { s ->
            s.copy(
                assigneeId = if (s.assigneeId == m.id) null else s.assigneeId,
                reviewerId = if (s.reviewerId == m.id) null else s.reviewerId,
            )
        }
        val viewer = if (state.settings.viewerId == m.id) members.first { it.role == Role.OWNER }.id else state.settings.viewerId
        return Outcome.Applied(
            state.copy(members = members, tasks = tasks, series = series, settings = state.settings.copy(viewerId = viewer)),
            "Removed ${m.name}; their tasks are unassigned",
        )
    }

    // ---- Series ----

    private fun upsertSeries(state: BoardState, cmd: Command.UpsertSeries, actor: Member, now: LocalDateTime): Outcome {
        if (!AccessPolicy.has(actor, Permission.MANAGE_SERIES)) return reject("Only the owner can manage recurring work")
        val s = cmd.series
        if (s.title.isBlank()) return reject("Give the recurring task a title")
        if (s.startMinute + s.durationMinutes > MINUTES_PER_DAY) return reject("Occurrences would run past midnight")
        if (s.endDate != null && s.endDate.isBefore(s.startDate)) return reject("End date is before the start date")
        s.assigneeId?.let { a ->
            val m = state.member(a) ?: return reject("Assignee not found")
            if (!s.assigneeConstraint.allows(m.kind)) return reject("This series is for ${s.assigneeConstraint.label.lowercase()}")
        }
        val cleaned = s.copy(title = s.title.trim(), resources = cleanTags(s.resources), requiredSkills = cleanSkills(s.requiredSkills))
        val exists = state.series.any { it.id == s.id }
        val seriesList = if (exists) state.series.map { if (it.id == s.id) cleaned else it } else state.series + cleaned
        val today = now.toLocalDate()
        var next = state.copy(series = seriesList, tasks = materializer.resync(state.tasks, cleaned, today))
        val week = WeekWindow.containing(today, next.settings.grid.firstDayOfWeek)
        val created = materializer.materialize(next, DateRange(week.start, week.start.plusWeeks(2).minusDays(1)), now)
        next = next.copy(tasks = next.tasks + created)
        return Outcome.Applied(
            next,
            "Saved '${cleaned.title}' — ${cleaned.rule.describe().replaceFirstChar(Char::lowercase)}" +
                if (created.isNotEmpty()) " (${created.size} scheduled)" else "",
        )
    }

    private fun cleanTags(tags: Set<String>): Set<String> = tags.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSortedSet()

    /** Skill tags as [Skills.normalize] writes them, so the scheduler matches them by tag. */
    private fun cleanSkills(tags: Set<String>): Set<String> = Skills.normalize(tags).toSortedSet()
}
