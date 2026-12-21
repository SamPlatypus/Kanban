package com.teamscheduler.engine.conflict

import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.time.MinuteRange
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.formatDuration
import com.teamscheduler.engine.time.formatMinuteOfDay
import java.time.LocalDate
import java.time.LocalDateTime

/** A time interval held by one task, used by the sweep-line checks. */
internal data class HeldInterval(val taskId: TaskId, val start: Long, val end: Long)

/** A period during which more than the allowed number of intervals overlap. */
internal data class OverloadCluster(val range: MinuteRange, val taskIds: List<TaskId>, val peak: Int)

/**
 * Sweep-line: finds every maximal period in which more than [limit] intervals are active.
 * Intervals are half-open, so back-to-back tasks never overlap. O(n log n).
 */
internal fun findOverloads(intervals: List<HeldInterval>, limit: Int): List<OverloadCluster> {
    if (intervals.size <= limit) return emptyList()
    // Ends (type 0) sort before starts (type 1) at the same instant.
    val events = ArrayList<Triple<Long, Int, HeldInterval>>(intervals.size * 2)
    for (iv in intervals) {
        if (iv.end <= iv.start) continue
        events += Triple(iv.start, 1, iv)
        events += Triple(iv.end, 0, iv)
    }
    events.sortWith(compareBy<Triple<Long, Int, HeldInterval>>({ it.first }, { it.second }, { it.third.taskId }))

    val active = LinkedHashSet<TaskId>()
    val clusters = mutableListOf<OverloadCluster>()
    var openStart: Long? = null
    var involved = LinkedHashSet<TaskId>()
    var peak = 0

    for ((time, type, iv) in events) {
        if (type == 0) {
            active -= iv.taskId
            if (openStart != null && active.size <= limit) {
                val last = clusters.lastOrNull()
                if (last != null && last.range.end == openStart) {
                    // Touching periods form one conflict.
                    clusters[clusters.lastIndex] = OverloadCluster(
                        MinuteRange(last.range.start, time),
                        (last.taskIds + involved).distinct().sorted(),
                        maxOf(last.peak, peak),
                    )
                } else {
                    clusters += OverloadCluster(MinuteRange(openStart, time), involved.toList().sorted(), peak)
                }
                openStart = null
            }
        } else {
            active += iv.taskId
            if (active.size > limit) {
                if (openStart == null) {
                    openStart = time
                    involved = LinkedHashSet(active)
                    peak = active.size
                } else {
                    involved += iv.taskId
                    peak = maxOf(peak, active.size)
                }
            }
        }
    }
    return clusters
}

/**
 * Finds every scheduling problem on the board: double bookings, agents above their parallel
 * limit, exclusive resources claimed by an agent and a person at once, dependency hand-offs in
 * the wrong order, deadline misses, work outside hours, daily overload and staffing gaps.
 */
class ConflictDetector {

    fun detect(state: BoardState, now: LocalDateTime? = null): List<Conflict> =
        detect(state.tasks, state.memberMap(), now)

    fun detect(tasks: List<Task>, members: Map<MemberId, Member>, now: LocalDateTime? = null): List<Conflict> {
        val byId = tasks.associateBy { it.id }
        val nowAbs = now?.let { WallClock.absMinute(it) }
        val out = mutableListOf<Conflict>()

        val occupying = tasks.filter { it.occupiesCalendar && it.slot != null }

        detectAssigneeOverloads(occupying, members, out)
        detectResourceClashes(occupying, members, out)
        detectDependencyProblems(tasks, byId, members, out)
        detectDeadlines(tasks, nowAbs, members, out)
        detectAvailability(occupying, members, out)
        detectDailyOverload(occupying, members, out)
        detectSupervision(occupying, members, out)
        detectAssignmentProblems(tasks, members, out)

        return out.sortedWith(
            compareByDescending<Conflict> { it.severity.rank }
                .thenBy { it.range?.start ?: Long.MAX_VALUE }
                .thenBy { it.id },
        )
    }

    private fun detectAssigneeOverloads(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        val byMember = tasks.filter { it.assigneeId != null }.groupBy { it.assigneeId!! }
        for ((memberId, list) in byMember) {
            val member = members[memberId] ?: continue
            val limit = member.concurrencyLimit
            val intervals = list.map { HeldInterval(it.id, it.slot!!.startAbs, it.slot!!.endAbs) }
            for (cluster in findOverloads(intervals, limit)) {
                val titles = titles(cluster.taskIds, tasks)
                val window = describeRange(cluster.range)
                out += if (member.isAgent) {
                    Conflict(
                        type = ConflictType.AGENT_CAPACITY,
                        severity = Severity.ERROR,
                        taskIds = cluster.taskIds,
                        memberIds = listOf(memberId),
                        range = cluster.range,
                        title = "${member.name} runs ${cluster.peak} tasks at once (limit $limit)",
                        detail = "$window: $titles",
                    )
                } else {
                    Conflict(
                        type = ConflictType.ASSIGNEE_OVERLAP,
                        severity = Severity.ERROR,
                        taskIds = cluster.taskIds,
                        memberIds = listOf(memberId),
                        range = cluster.range,
                        title = "${member.name} is double-booked",
                        detail = "$window: $titles",
                    )
                }
            }
        }
    }

    private fun detectResourceClashes(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        val byResource = HashMap<String, MutableList<Task>>()
        for (t in tasks) for (r in t.resources) {
            val key = normalizeResource(r)
            if (key.isNotEmpty()) byResource.getOrPut(key) { mutableListOf() }.add(t)
        }
        for ((resource, list) in byResource.toSortedMap()) {
            val intervals = list.map { HeldInterval(it.id, it.slot!!.startAbs, it.slot!!.endAbs) }
            for (cluster in findOverloads(intervals, 1)) {
                val involved = cluster.taskIds.mapNotNull { id -> list.firstOrNull { it.id == id } }
                val memberIds = involved.mapNotNull { it.assigneeId }.distinct()
                val kinds = memberIds.mapNotNull { members[it]?.kind }.toSet()
                val holders = involved.joinToString(", ") { t ->
                    val who = members[t.assigneeId]?.name ?: "unassigned"
                    "$who (${t.title})"
                }
                out += Conflict(
                    type = ConflictType.RESOURCE_CLASH,
                    severity = Severity.ERROR,
                    taskIds = cluster.taskIds,
                    memberIds = memberIds,
                    range = cluster.range,
                    title = "'$resource' claimed twice" + if (kinds.size > 1) " by an agent and a person" else "",
                    detail = "${describeRange(cluster.range)}: $holders",
                    resource = resource,
                    crossKind = kinds.size > 1,
                )
            }
        }
    }

    private fun detectDependencyProblems(
        tasks: List<Task>,
        byId: Map<TaskId, Task>,
        members: Map<MemberId, Member>,
        out: MutableList<Conflict>,
    ) {
        val graph = DependencyGraph(tasks)
        for (cycle in graph.cycles()) {
            out += Conflict(
                type = ConflictType.DEPENDENCY_CYCLE,
                severity = Severity.ERROR,
                taskIds = cycle,
                memberIds = cycle.mapNotNull { byId[it]?.assigneeId }.distinct(),
                range = null,
                title = "Tasks wait on each other",
                detail = cycle.joinToString(" → ") { byId[it]?.title ?: it.value } + " → …",
            )
        }

        for (task in tasks) {
            if (!task.isOpen || task.status == TaskStatus.IN_REVIEW) continue
            val slot = task.slot ?: continue
            for (depId in task.dependsOn) {
                val dep = byId[depId] ?: continue
                // Work waiting in review is finished, so it no longer holds its dependents back.
                if (dep.status.isClosed || dep.status == TaskStatus.IN_REVIEW) continue
                val depSlot = dep.slot
                val taskOwner = members[task.assigneeId]
                val depOwner = members[dep.assigneeId]
                val handoff = taskOwner != null && depOwner != null && taskOwner.id != depOwner.id
                val crossKind = handoff && taskOwner!!.kind != depOwner!!.kind
                val memberIds = listOfNotNull(task.assigneeId, dep.assigneeId).distinct()
                if (depSlot == null) {
                    out += Conflict(
                        type = ConflictType.DEPENDENCY_ORDER,
                        severity = Severity.WARNING,
                        taskIds = listOf(task.id, dep.id),
                        memberIds = memberIds,
                        range = slot.range,
                        title = "'${task.title}' waits on unscheduled work",
                        detail = "Depends on '${dep.title}', which has no slot yet.",
                        crossKind = crossKind,
                    )
                } else if (depSlot.endAbs > slot.startAbs) {
                    val gap = depSlot.endAbs - slot.startAbs
                    val title = if (handoff) {
                        "Hand-off from ${depOwner!!.name} to ${taskOwner!!.name} is out of order"
                    } else {
                        "'${task.title}' starts before its dependency ends"
                    }
                    out += Conflict(
                        type = ConflictType.DEPENDENCY_ORDER,
                        severity = Severity.ERROR,
                        taskIds = listOf(task.id, dep.id),
                        memberIds = memberIds,
                        range = MinuteRange(slot.startAbs, maxOf(slot.startAbs, depSlot.endAbs)),
                        title = title,
                        detail = "'${task.title}' starts ${formatDuration(gap)} before '${dep.title}' ends.",
                        crossKind = crossKind,
                    )
                }
            }
        }
    }

    private fun detectDeadlines(tasks: List<Task>, nowAbs: Long?, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        for (task in tasks) {
            if (!task.isOpen) continue
            val dueAbs = task.dueAbs
            val slot = task.slot
            val members0 = listOfNotNull(task.assigneeId)
            if (dueAbs != null && slot != null && slot.endAbs > dueAbs && task.status != TaskStatus.IN_REVIEW) {
                out += Conflict(
                    type = ConflictType.DEADLINE_MISS,
                    severity = Severity.ERROR,
                    taskIds = listOf(task.id),
                    memberIds = members0,
                    range = slot.range,
                    title = "'${task.title}' is scheduled past its deadline",
                    detail = "Ends ${formatDuration(slot.endAbs - dueAbs)} after it is due (${describeMoment(dueAbs)}).",
                )
            } else if (dueAbs != null && nowAbs != null && dueAbs < nowAbs) {
                out += Conflict(
                    type = ConflictType.OVERDUE,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = members0,
                    range = null,
                    title = "'${task.title}' is overdue",
                    detail = "Was due ${formatDuration(nowAbs - dueAbs)} ago (${describeMoment(dueAbs)}).",
                )
            }
            if (nowAbs != null && slot != null && task.status == TaskStatus.TODO && slot.endAbs <= nowAbs) {
                val who = members[task.assigneeId]?.name ?: "Nobody"
                out += Conflict(
                    type = ConflictType.SLOT_PASSED,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = members0,
                    range = slot.range,
                    title = "'${task.title}' slot passed without progress",
                    detail = "$who had it ${describeRange(slot.range)}. Mark it done or reshuffle it forward.",
                )
            }
        }
    }

    private fun detectAvailability(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        for (task in tasks) {
            val member = members[task.assigneeId] ?: continue
            val slot = task.slot ?: continue
            if (!member.availability.covers(slot)) {
                val windows = member.availability.windowsOn(slot.date.dayOfWeek)
                val hours = if (windows.isEmpty()) "not working that day" else "works ${windows.joinToString(", ")}"
                out += Conflict(
                    type = ConflictType.OUTSIDE_AVAILABILITY,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = listOf(member.id),
                    range = slot.range,
                    title = "'${task.title}' falls outside ${member.name}'s hours",
                    detail = "${describeRange(slot.range)} — ${member.name} $hours.",
                )
            }
        }
    }

    private fun detectDailyOverload(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        val byMemberDay = tasks.filter { it.assigneeId != null }.groupBy { it.assigneeId!! to it.slot!!.date }
        for ((key, list) in byMemberDay.toList().sortedBy { it.first.second }) {
            val (memberId, date) = key
            val member = members[memberId] ?: continue
            val total = list.sumOf { it.slot!!.durationMinutes }
            if (total > member.dailyCapacityMinutes) {
                out += Conflict(
                    type = ConflictType.DAILY_OVERLOAD,
                    severity = Severity.WARNING,
                    taskIds = list.map { it.id }.sorted(),
                    memberIds = listOf(memberId),
                    range = MinuteRange(WallClock.absMinute(date, 0), WallClock.absMinute(date.plusDays(1), 0)),
                    title = "${member.name} is overloaded on ${describeDate(date)}",
                    detail = "${formatDuration(total.toLong())} planned against a ${formatDuration(member.dailyCapacityMinutes.toLong())} daily capacity.",
                )
            }
        }
    }

    private fun detectSupervision(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        for (task in tasks) {
            val agent = members[task.assigneeId] ?: continue
            val profile = agent.agent ?: continue
            if (!agent.isAgent || !profile.requiresSupervision) continue
            val slot = task.slot ?: continue
            val supervisor = members[profile.supervisorId]
            val ok = supervisor != null && supervisor.active && supervisor.availability.covers(slot)
            if (!ok) {
                val reason = when {
                    supervisor == null -> "${agent.name} has no supervisor assigned"
                    !supervisor.active -> "${supervisor.name} is inactive"
                    else -> "${supervisor.name} is off shift"
                }
                out += Conflict(
                    type = ConflictType.SUPERVISION_GAP,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = listOfNotNull(agent.id, supervisor?.id),
                    range = slot.range,
                    title = "${agent.name} would run unsupervised",
                    detail = "'${task.title}' at ${describeRange(slot.range)}: $reason.",
                    crossKind = supervisor != null,
                )
            }
        }
    }

    private fun detectAssignmentProblems(tasks: List<Task>, members: Map<MemberId, Member>, out: MutableList<Conflict>) {
        for (task in tasks) {
            if (!task.isOpen) continue
            val assigneeId = task.assigneeId
            if (assigneeId == null) {
                if (task.slot != null && task.occupiesCalendar) {
                    out += Conflict(
                        type = ConflictType.UNASSIGNED,
                        severity = Severity.INFO,
                        taskIds = listOf(task.id),
                        memberIds = emptyList(),
                        range = task.slot!!.range,
                        title = "'${task.title}' has a slot but no assignee",
                        detail = "Dispatch it to a person or agent so the slot is honoured.",
                    )
                }
                continue
            }
            val member = members[assigneeId] ?: continue
            if (!member.active) {
                out += Conflict(
                    type = ConflictType.INACTIVE_ASSIGNEE,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = listOf(member.id),
                    range = task.slot?.range,
                    title = "'${task.title}' is assigned to inactive ${member.name}",
                    detail = "Reassign it or reactivate ${member.name}.",
                )
            }
            if (!task.assigneeConstraint.allows(member.kind)) {
                out += Conflict(
                    type = ConflictType.ASSIGNEE_MISMATCH,
                    severity = Severity.WARNING,
                    taskIds = listOf(task.id),
                    memberIds = listOf(member.id),
                    range = task.slot?.range,
                    title = "'${task.title}' is for ${task.assigneeConstraint.label.lowercase()}",
                    detail = "${member.name} is ${if (member.kind == MemberKind.AI_AGENT) "an AI agent" else "a person"}.",
                )
            }
            if (task.requiredSkills.isNotEmpty() && !member.hasSkills(task.requiredSkills)) {
                val missing = Skills.missing(task.requiredSkills, member.skills)
                out += Conflict(
                    type = ConflictType.SKILL_GAP,
                    severity = Severity.INFO,
                    taskIds = listOf(task.id),
                    memberIds = listOf(member.id),
                    range = task.slot?.range,
                    title = "${member.name} lacks skills for '${task.title}'",
                    detail = "Missing: ${missing.joinToString(", ") { Skills.label(it) }}.",
                )
            }
        }
    }

    private fun titles(ids: List<TaskId>, tasks: List<Task>): String =
        ids.joinToString(", ") { id -> tasks.firstOrNull { it.id == id }?.title?.let { "'$it'" } ?: id.value }

    companion object {
        fun normalizeResource(r: String): String = r.trim().lowercase()

        fun describeDate(date: LocalDate): String =
            date.dayOfWeek.name.take(3).lowercase().replaceFirstChar(Char::uppercase) + " " + date.dayOfMonth

        fun describeMoment(abs: Long): String {
            val s = SlotStart.of(abs)
            return describeDate(s.date) + " " + formatMinuteOfDay(s.minute)
        }

        fun describeRange(range: MinuteRange): String {
            val s = SlotStart.of(range.start)
            val endDate = WallClock.dateOf(range.end - 1)
            val endMinute = if (range.end - WallClock.absMinute(endDate, 0) == 1440L) 1440 else WallClock.minuteOfDay(range.end)
            return if (endDate == s.date) {
                "${describeDate(s.date)} ${formatMinuteOfDay(s.minute)}–${formatMinuteOfDay(endMinute)}"
            } else {
                "${describeDate(s.date)} ${formatMinuteOfDay(s.minute)} – ${describeDate(endDate)} ${formatMinuteOfDay(endMinute)}"
            }
        }
    }
}
