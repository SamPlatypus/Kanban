package com.teamscheduler.engine.reshuffle

import com.teamscheduler.engine.conflict.Conflict
import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.ConflictType
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.dispatch.Dispatcher
import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.priority.PriorityScore
import com.teamscheduler.engine.priority.PriorityScorer
import com.teamscheduler.engine.schedule.Occupancy
import com.teamscheduler.engine.schedule.PlacementRules
import com.teamscheduler.engine.schedule.SlotFinder
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDateTime
import kotlin.math.abs

data class ReshuffleOptions(
    val window: WeekWindow,
    /** Also place unscheduled to-do tasks from the backlog. */
    val includeBacklog: Boolean = true,
    /** Allow moving work to other members (and dispatch unassigned backlog). */
    val allowReassign: Boolean = false,
    /** Re-slot to-do tasks whose slot passed without progress. */
    val rollForwardMissed: Boolean = true,
    /** Restrict the reshuffle to one member's tasks (collaborators and agents reshuffle their own). */
    val onlyMember: MemberId? = null,
    val respectAvailability: Boolean = true,
    /** Keep placements inside the visible grid hours. */
    val useGridHours: Boolean = true,
)

enum class MoveReason(val label: String) {
    RESOLVED_CONFLICT("Resolves a conflict"),
    DEPENDENCY("Keeps hand-offs in order"),
    DEADLINE("Meets its deadline"),
    PLACED_FROM_BACKLOG("Placed from backlog"),
    ROLLED_FORWARD("Rolled forward from a missed slot"),
    REASSIGNED("Reassigned to a better fit"),
    MAKE_ROOM("Moved to make room for urgent work"),
    OUT_OF_HOURS("Moved inside working hours"),
    REBALANCED("Rebalanced the day"),
}

data class TaskMove(
    val taskId: TaskId,
    val title: String,
    val from: SlotStart?,
    val to: SlotStart,
    val durationMinutes: Int,
    val fromAssignee: MemberId?,
    val toAssignee: MemberId?,
    val reasons: List<MoveReason>,
)

data class UnplacedTask(val taskId: TaskId, val title: String, val reason: String)

data class PlanMetrics(
    val errors: Int,
    val warnings: Int,
    val deadlineMisses: Int,
    val latenessMinutes: Long,
    val scheduledOpen: Int,
    val backlog: Int,
)

data class ReshufflePlan(
    val moves: List<TaskMove>,
    val unplaced: List<UnplacedTask>,
    val before: PlanMetrics,
    val after: PlanMetrics,
    val resultState: BoardState,
    val notes: List<String>,
) {
    val isNoop: Boolean get() = moves.isEmpty()
    val improved: Boolean
        get() = after.errors < before.errors || after.latenessMinutes < before.latenessMinutes ||
            after.backlog < before.backlog || (after.warnings < before.warnings && after.errors <= before.errors)
}

/**
 * Smart reshuffle: rebuilds the week's schedule around everything that cannot move (pinned,
 * running, in review, other people's work when scoped) and re-places the rest.
 *
 * 1. Movable to-do tasks are ordered topologically (dependencies first) and, among ready tasks,
 *    by urgency score, deadline and original start.
 * 2. Phase A keeps every slot that is still valid (stability). Phase B gives each remaining task
 *    the lowest-cost valid slot, where cost = lateness past due (heavy) + distance from the
 *    original slot + reassignment penalty. Hard constraints: parallel limits, exclusive resources,
 *    working hours, daily capacity, supervision, dependency order, the past.
 * 3. A repair pass gives late urgent tasks room by temporarily lifting less urgent work on the
 *    same assignee, re-placing everything and keeping the result only if total weighted
 *    lateness drops.
 */
class SmartReshuffler(
    private val detector: ConflictDetector = ConflictDetector(),
    private val scorer: PriorityScorer = PriorityScorer(),
    private val dispatcher: Dispatcher = Dispatcher(),
) {
    private data class Placed(val slot: TimeSlot, val assignee: MemberId?)

    private class Ctx(
        val state: BoardState,
        val members: Map<MemberId, Member>,
        val byId: Map<TaskId, Task>,
        val graph: DependencyGraph,
        val scores: Map<TaskId, PriorityScore>,
        val occupancy: Occupancy,
        val finder: SlotFinder,
        val rules: PlacementRules,
        val earliestAllowed: Long,
        val windowEnd: Long,
        val movable: Set<TaskId>,
        val placed: HashMap<TaskId, Placed>,
        val options: ReshuffleOptions,
        val now: LocalDateTime,
    )

    fun plan(state: BoardState, now: LocalDateTime, options: ReshuffleOptions): ReshufflePlan {
        val members = state.memberMap()
        val byId = state.taskMap()
        val grid = state.settings.grid
        val nowAbs = WallClock.absMinute(now)
        val windowStart = options.window.minuteRange.start
        val windowEnd = options.window.minuteRange.end
        val earliestAllowed = WallClock.ceilToStep(maxOf(nowAbs, windowStart), grid.slotMinutes)
        val rules = PlacementRules(
            respectAvailability = options.respectAvailability,
            dayStartMinute = if (options.useGridHours) grid.dayStartMinute else null,
            dayEndMinute = if (options.useGridHours) grid.dayEndMinute else null,
        )

        val beforeConflicts = detector.detect(state, now)
        val problemTasks = beforeConflicts.filter { it.severity == Severity.ERROR || it.type in SOFT_PROBLEMS }
            .flatMap { it.taskIds }.toSet()
        val scores = scorer.scoreAll(state, now, beforeConflicts.filter { it.severity == Severity.ERROR }.flatMap { it.taskIds }.toSet())

        // --- Classify ---
        val notes = mutableListOf<String>()
        val movable = LinkedHashSet<TaskId>()
        var skippedUnassigned = 0
        for (t in state.tasks) {
            if (t.status != TaskStatus.TODO || t.pinned) continue
            if (options.onlyMember != null && t.assigneeId != options.onlyMember) continue
            val slot = t.slot
            if (slot == null) {
                if (!options.includeBacklog) continue
                if (t.assigneeId == null && !options.allowReassign) {
                    skippedUnassigned++
                    continue
                }
                movable += t.id
                continue
            }
            val running = slot.startAbs < nowAbs && slot.endAbs > nowAbs
            if (running) continue
            val missed = slot.endAbs <= nowAbs
            if (missed) {
                if (options.rollForwardMissed) movable += t.id
                continue
            }
            if (slot.date in options.window) movable += t.id
        }
        if (skippedUnassigned > 0) {
            notes += "$skippedUnassigned unassigned backlog task${if (skippedUnassigned == 1) "" else "s"} left alone — allow reassignment to dispatch them."
        }

        val occupancy = Occupancy.of(state.tasks, members, except = movable)
        val ctx = Ctx(
            state = state,
            members = members,
            byId = byId,
            graph = DependencyGraph(state.tasks),
            scores = scores,
            occupancy = occupancy,
            finder = SlotFinder(grid.slotMinutes),
            rules = rules,
            earliestAllowed = earliestAllowed,
            windowEnd = windowEnd,
            movable = movable,
            placed = HashMap(),
            options = options,
            now = now,
        )

        val order = ctx.graph.topologicalOrder(movable, tieBreak(ctx))

        // --- Phase A: stability. Every placement that is still valid stays put, so new or
        // displaced work is fitted around the existing plan instead of churning it. A task is only
        // kept when all of its movable dependencies were kept too (order is topological).
        for (id in order) {
            val task = byId.getValue(id)
            val depsKept = task.dependsOn.all { dep -> dep !in movable || dep in ctx.placed || byId[dep]?.status?.isOpen != true }
            if (depsKept) keepIfValid(ctx, task)
        }

        // --- Phase B: place everything else, most urgent first within dependency order.
        val unplaced = LinkedHashMap<TaskId, String>()
        for (id in order) {
            if (id in ctx.placed) continue
            val task = byId.getValue(id)
            val result = bestPlacement(ctx, task, originalSlot = task.slot)
            if (result != null) {
                occupancy.place(task, result.assignee, result.slot)
                ctx.placed[id] = result
            } else {
                unplaced[id] = explainUnplaced(ctx, task)
            }
        }

        // --- Repair pass: make room for late urgent work ---
        val bumped = HashSet<TaskId>()
        val lateFirst = order.filter { id ->
            val t = byId.getValue(id)
            val due = t.dueAbs ?: return@filter false
            val p = ctx.placed[id]
            p == null && id in unplaced || p != null && p.slot.endAbs > due
        }.sortedByDescending { scores[it]?.value ?: 0.0 }
        for (id in lateFirst) {
            val moved = tryMakeRoom(ctx, byId.getValue(id))
            if (moved != null) {
                bumped += moved
                unplaced.remove(id)
                moved.forEach { unplaced.remove(it) }
            }
        }

        // --- Build result ---
        val moves = mutableListOf<TaskMove>()
        val updated = mutableListOf<Task>()
        for (id in order) {
            val t = byId.getValue(id)
            val p = ctx.placed[id] ?: continue
            val sameSlot = t.start == p.slot.start && t.durationMinutes == p.slot.durationMinutes
            val sameAssignee = t.assigneeId == p.assignee
            if (sameSlot && sameAssignee) continue
            val reasons = reasonsFor(t, p, id in problemTasks, id in bumped, beforeConflicts, nowAbs)
            moves += TaskMove(id, t.title, t.start, p.slot.start, t.durationMinutes, t.assigneeId, p.assignee, reasons)
            updated += t.copy(
                start = p.slot.start,
                assigneeId = p.assignee,
                occurrence = t.occurrence?.copy(detached = true),
                updatedAt = now,
                statusNote = "Reshuffled: " + reasons.joinToString(", ") { it.label.lowercase() },
            )
        }
        val result = state.replaceTasks(updated)
        val afterConflicts = detector.detect(result, now)
        moves.sortWith(compareBy({ it.to.absMinute }, { it.taskId }))

        return ReshufflePlan(
            moves = moves,
            unplaced = unplaced.map { (id, why) -> UnplacedTask(id, byId.getValue(id).title, why) },
            before = metrics(state, beforeConflicts, options.window),
            after = metrics(result, afterConflicts, options.window),
            resultState = result,
            notes = notes,
        )
    }

    private fun tieBreak(ctx: Ctx): Comparator<TaskId> = compareByDescending<TaskId> { ctx.scores[it]?.value ?: 0.0 }
        .thenBy { ctx.byId[it]?.dueAbs ?: Long.MAX_VALUE }
        .thenBy { ctx.byId[it]?.slot?.startAbs ?: Long.MAX_VALUE }
        .thenBy { it }

    /** Earliest start allowed by the past and by dependencies' current placements. */
    private fun earliestFor(ctx: Ctx, task: Task): Long {
        var earliest = ctx.earliestAllowed
        for (depId in task.dependsOn) {
            val dep = ctx.byId[depId] ?: continue
            if (dep.status.isClosed || dep.status == TaskStatus.IN_REVIEW) continue
            val end = ctx.placed[depId]?.slot?.endAbs ?: if (depId !in ctx.movable) dep.slot?.endAbs else null
            if (end != null) earliest = maxOf(earliest, end)
        }
        return WallClock.ceilToStep(earliest, ctx.state.settings.grid.slotMinutes)
    }

    /** Latest end allowed by dependents that are already fixed or placed. */
    private fun latestEndFor(ctx: Ctx, task: Task): Long {
        var latest = ctx.windowEnd
        for (depId in ctx.graph.dependentsOf(task.id)) {
            val dependent = ctx.byId[depId] ?: continue
            if (!dependent.isOpen) continue
            val start = ctx.placed[depId]?.slot?.startAbs
                ?: if (depId !in ctx.movable && dependent.occupiesCalendar) dependent.slot?.startAbs else null
            if (start != null) latest = minOf(latest, start)
        }
        return latest
    }

    private fun keepIfValid(ctx: Ctx, task: Task): Boolean {
        val slot = task.slot ?: return false
        val assignee: Member? = if (task.assigneeId == null) {
            // Unassigned work keeps its slot unless we are allowed to dispatch it.
            if (ctx.options.allowReassign) return false
            null
        } else {
            val m = ctx.members[task.assigneeId] ?: return false
            if (!m.active || !task.assigneeConstraint.allows(m.kind)) return false
            m
        }
        if (slot.date !in ctx.options.window) return false
        if (slot.startAbs < earliestFor(ctx, task) || slot.endAbs > latestEndFor(ctx, task)) return false
        val due = task.dueAbs
        if (due != null && slot.endAbs > due) return false
        if (!ctx.occupancy.check(task, assignee, slot, ctx.rules).ok) return false
        ctx.occupancy.place(task, assignee?.id, slot)
        ctx.placed[task.id] = Placed(slot, assignee?.id)
        return true
    }

    private fun weight(ctx: Ctx, id: TaskId): Double = 1.0 + (ctx.scores[id]?.value ?: 0.0) / 25.0

    private fun slotCost(ctx: Ctx, task: Task, slot: TimeSlot, originalSlot: TimeSlot?, earliest: Long, reassigned: Boolean): Double {
        val due = task.dueAbs
        val lateness = if (due != null) (slot.endAbs - due).coerceAtLeast(0) else 0
        val anchor = originalSlot?.startAbs?.takeIf { it >= ctx.earliestAllowed } ?: earliest
        val displacement = abs(slot.startAbs - anchor)
        val urgency = (ctx.scores[task.id]?.value ?: 0.0) / 100.0
        return lateness * 40.0 * weight(ctx, task.id) +
            displacement * 1.0 +
            (slot.startAbs - earliest) * 0.25 * urgency +
            if (reassigned) 600.0 else 0.0
    }

    private fun candidatesFor(ctx: Ctx, task: Task, includeOthers: Boolean): List<Member> {
        val current = ctx.members[task.assigneeId]?.takeIf {
            it.active && task.assigneeConstraint.allows(it.kind)
        }
        val list = mutableListOf<Member>()
        if (current != null) list += current
        if (includeOthers && (ctx.options.allowReassign)) {
            val ranked = dispatcher.rank(task, ctx.state, ctx.options.window, ctx.now, ctx.occupancy)
                .filter { it.eligible && it.member.id != current?.id }
                .filter { ctx.options.onlyMember == null || it.member.id == ctx.options.onlyMember }
                .take(4)
            list += ranked.map { it.member }
        }
        return list
    }

    private fun bestPlacement(ctx: Ctx, task: Task, originalSlot: TimeSlot?): Placed? {
        val earliest = earliestFor(ctx, task)
        val latestEnd = latestEndFor(ctx, task)
        if (latestEnd - earliest < task.durationMinutes) return null

        fun searchFor(member: Member?, reassigned: Boolean): Pair<Placed, Double>? =
            ctx.finder.findBest(task, member, ctx.occupancy, earliest, latestEnd, ctx.rules) { slot ->
                slotCost(ctx, task, slot, originalSlot, earliest, reassigned)
            }?.let { (slot, cost) -> Placed(slot, member?.id) to cost }

        val current = ctx.members[task.assigneeId]?.takeIf { it.active && task.assigneeConstraint.allows(it.kind) }
        var best: Pair<Placed, Double>? = when {
            current != null -> searchFor(current, reassigned = false)
            // Unassigned and not allowed to dispatch: place it without an owner.
            task.assigneeId == null && !ctx.options.allowReassign -> searchFor(null, reassigned = false)
            else -> null
        }
        val due = task.dueAbs
        val currentIsLate = best == null || (due != null && best.first.slot.endAbs > due)
        if (ctx.options.allowReassign && currentIsLate) {
            for (m in candidatesFor(ctx, task, includeOthers = true)) {
                if (m.id == current?.id) continue
                val option = searchFor(m, reassigned = task.assigneeId != null) ?: continue
                if (best == null || option.second < best.second) best = option
            }
        }
        return best?.first
    }

    private fun explainUnplaced(ctx: Ctx, task: Task): String {
        val earliest = earliestFor(ctx, task)
        val latestEnd = latestEndFor(ctx, task)
        val assignee = ctx.members[task.assigneeId]
        return when {
            task.assigneeId != null && assignee == null -> "Assignee no longer exists"
            assignee != null && !assignee.active -> "${assignee.name} is inactive"
            latestEnd - earliest < task.durationMinutes ->
                "No room between its dependencies and the work that depends on it"
            else -> "No free slot left this week" + (assignee?.let { " for ${it.name}" } ?: "")
        }
    }

    /**
     * Lifts less urgent movable work on the same assignee that sits before [task]'s deadline,
     * places [task] first, then re-places the lifted tasks. Keeps the change only if total
     * weighted lateness (plus small displacement) improves. Returns the moved victims or null.
     */
    private fun tryMakeRoom(ctx: Ctx, task: Task): Set<TaskId>? {
        val due = task.dueAbs ?: return null
        val score = ctx.scores[task.id]?.value ?: 0.0
        val assigneeId = ctx.placed[task.id]?.assignee ?: task.assigneeId ?: return null
        val related = ctx.graph.transitiveDependencies(task.id) + ctx.graph.transitiveDependents(task.id)
        val victims = ctx.placed.entries
            .filter { (id, p) ->
                id != task.id && id in ctx.movable && id !in related && p.assignee == assigneeId &&
                    p.slot.startAbs < due && (ctx.scores[id]?.value ?: 0.0) < score - 5.0
            }
            .sortedBy { it.value.slot.startAbs }
            .take(12)
            .map { it.key }
        if (victims.isEmpty()) return null

        val affected = listOf(task.id) + victims
        val snapshot = affected.associateWith { ctx.placed[it] }

        fun objective(): Double = affected.sumOf { id ->
            val t = ctx.byId.getValue(id)
            val p = ctx.placed[id] ?: return@sumOf 1e9 * weight(ctx, id)
            val late = t.dueAbs?.let { (p.slot.endAbs - it).coerceAtLeast(0) } ?: 0
            val origin = t.slot?.startAbs ?: p.slot.startAbs
            late * weight(ctx, id) + abs(p.slot.startAbs - origin) * 0.02
        }

        val before = objective()
        for (id in affected) {
            ctx.occupancy.remove(id)
            ctx.placed.remove(id)
        }
        var ok = true
        val newTask = bestPlacement(ctx, task.copy(assigneeId = assigneeId), task.slot)
        if (newTask != null) {
            ctx.occupancy.place(task, newTask.assignee, newTask.slot)
            ctx.placed[task.id] = newTask
        } else {
            ok = false
        }
        if (ok) {
            val victimOrder = ctx.graph.topologicalOrder(victims, compareByDescending<TaskId> { ctx.scores[it]?.value ?: 0.0 }.thenBy { it })
            for (vid in victimOrder) {
                val v = ctx.byId.getValue(vid)
                val p = bestPlacement(ctx, v.copy(assigneeId = snapshot[vid]?.assignee ?: v.assigneeId), v.slot)
                if (p == null) {
                    ok = false
                    break
                }
                ctx.occupancy.place(v, p.assignee, p.slot)
                ctx.placed[vid] = p
            }
        }
        if (ok && objective() < before - 1e-6) {
            return victims.filter { ctx.placed[it] != snapshot[it] }.toSet()
        }
        // Revert.
        for (id in affected) {
            ctx.occupancy.remove(id)
            ctx.placed.remove(id)
        }
        for ((id, p) in snapshot) {
            if (p != null) {
                ctx.occupancy.place(ctx.byId.getValue(id), p.assignee, p.slot)
                ctx.placed[id] = p
            }
        }
        return null
    }

    private fun reasonsFor(
        task: Task,
        placed: Placed,
        wasProblem: Boolean,
        bumped: Boolean,
        conflicts: List<Conflict>,
        nowAbs: Long,
    ): List<MoveReason> {
        val reasons = LinkedHashSet<MoveReason>()
        val old = task.slot
        val mine = conflicts.filter { task.id in it.taskIds }
        if (old == null) reasons += MoveReason.PLACED_FROM_BACKLOG
        if (old != null && old.endAbs <= nowAbs) reasons += MoveReason.ROLLED_FORWARD
        if (mine.any { it.type == ConflictType.DEPENDENCY_ORDER }) reasons += MoveReason.DEPENDENCY
        if (mine.any { it.type == ConflictType.OUTSIDE_AVAILABILITY }) reasons += MoveReason.OUT_OF_HOURS
        if (wasProblem && old != null && old.endAbs > nowAbs) reasons += MoveReason.RESOLVED_CONFLICT
        val due = task.dueAbs
        if (due != null && old != null && old.endAbs > due && placed.slot.endAbs <= due) reasons += MoveReason.DEADLINE
        if (due != null && old == null && placed.slot.endAbs <= due) reasons += MoveReason.DEADLINE
        if (task.assigneeId != placed.assignee) reasons += MoveReason.REASSIGNED
        if (bumped) reasons += MoveReason.MAKE_ROOM
        if (reasons.isEmpty()) reasons += MoveReason.REBALANCED
        return reasons.toList()
    }

    fun metrics(state: BoardState, conflicts: List<Conflict>, window: WeekWindow): PlanMetrics {
        var lateness = 0L
        for (t in state.tasks) {
            if (!t.occupiesCalendar) continue
            val slot = t.slot ?: continue
            val due = t.dueAbs ?: continue
            if (slot.endAbs > due) lateness += slot.endAbs - due
        }
        return PlanMetrics(
            errors = conflicts.count { it.severity == Severity.ERROR },
            warnings = conflicts.count { it.severity == Severity.WARNING },
            deadlineMisses = conflicts.count { it.type == ConflictType.DEADLINE_MISS },
            latenessMinutes = lateness,
            scheduledOpen = state.tasks.count { it.occupiesCalendar && it.slot?.date?.let { d -> d in window } == true },
            backlog = state.tasks.count { it.status == TaskStatus.TODO && it.slot == null },
        )
    }

    companion object {
        /** Warning types a reshuffle should try to fix too. */
        val SOFT_PROBLEMS = setOf(
            ConflictType.OUTSIDE_AVAILABILITY,
            ConflictType.DAILY_OVERLOAD,
            ConflictType.SUPERVISION_GAP,
            ConflictType.SLOT_PASSED,
            ConflictType.DEPENDENCY_ORDER,
        )
    }
}
