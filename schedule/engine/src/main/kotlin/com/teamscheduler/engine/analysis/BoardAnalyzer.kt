package com.teamscheduler.engine.analysis

import com.teamscheduler.engine.conflict.Conflict
import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.ConflictIndex
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.dispatch.Dispatcher
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.priority.PriorityScore
import com.teamscheduler.engine.priority.PriorityScorer
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDateTime

data class MemberLoad(
    val memberId: MemberId,
    val bookedMinutes: Int,
    val capacityMinutes: Int,
    val openTasks: Int,
    val inReview: Int,
    val errors: Int,
    val warnings: Int,
) {
    val ratio: Double get() = if (capacityMinutes <= 0) 0.0 else bookedMinutes.toDouble() / capacityMinutes
}

/** Everything derived from a board at one moment: urgency scores, conflicts and workload. */
data class BoardAnalysis(
    val scores: Map<TaskId, PriorityScore>,
    val conflicts: ConflictIndex,
    val loads: Map<MemberId, MemberLoad>,
    val week: WeekWindow,
    val generatedAt: LocalDateTime,
) {
    fun score(id: TaskId): PriorityScore? = scores[id]

    companion object {
        fun empty(week: WeekWindow, now: LocalDateTime) = BoardAnalysis(emptyMap(), ConflictIndex.EMPTY, emptyMap(), week, now)
    }
}

class BoardAnalyzer(
    private val detector: ConflictDetector = ConflictDetector(),
    private val scorer: PriorityScorer = PriorityScorer(),
    private val dispatcher: Dispatcher = Dispatcher(),
) {
    fun analyze(state: BoardState, now: LocalDateTime, week: WeekWindow): BoardAnalysis {
        val conflicts = ConflictIndex(detector.detect(state, now))
        val scores = scorer.scoreAll(state, now, conflicts.conflictedTaskIds)
        val loads = state.members.associate { m ->
            val mine = state.tasks.filter { it.assigneeId == m.id }
            val booked = mine.filter { it.occupiesCalendar }.sumOf { t -> t.slot?.takeIf { it.date in week }?.durationMinutes ?: 0 }
            val memberConflicts = conflicts.forMember(m.id)
            m.id to MemberLoad(
                memberId = m.id,
                bookedMinutes = booked,
                capacityMinutes = dispatcher.capacity(m, week),
                openTasks = mine.count { it.isOpen },
                inReview = mine.count { it.status == TaskStatus.IN_REVIEW },
                errors = memberConflicts.count { it.severity == Severity.ERROR },
                warnings = memberConflicts.count { it.severity == Severity.WARNING },
            )
        }
        return BoardAnalysis(scores, conflicts, loads, week, now)
    }
}

data class ProbeResult(val severity: Severity?, val conflicts: List<Conflict>) {
    val clear: Boolean get() = conflicts.none { it.severity != Severity.INFO }
}

/**
 * "What if I drop it here?" — checks a hypothetical placement against only the tasks it could
 * interact with (same assignee, shared resources, dependencies, supervisor), so it is cheap
 * enough to run while a card is being dragged across cells.
 */
class PlacementProbe(private val detector: ConflictDetector = ConflictDetector()) {

    fun probe(state: BoardState, taskId: TaskId, start: SlotStart, assigneeId: MemberId?, now: LocalDateTime): ProbeResult {
        val original = state.task(taskId) ?: return ProbeResult(null, emptyList())
        val moved = original.copy(
            start = start,
            assigneeId = assigneeId ?: original.assigneeId,
            status = if (original.status.isClosed) TaskStatus.TODO else original.status,
        )
        val resources = moved.resources.map(ConflictDetector::normalizeResource).toSet()
        val related = state.tasks.filter { t ->
            t.id != taskId && (
                (moved.assigneeId != null && t.assigneeId == moved.assigneeId) ||
                    t.resources.any { ConflictDetector.normalizeResource(it) in resources } ||
                    t.id in moved.dependsOn ||
                    taskId in t.dependsOn
                )
        }
        val found = detector.detect(related + moved, state.memberMap(), now).filter { taskId in it.taskIds }
        val severity = found.maxByOrNull { it.severity.rank }?.severity
        return ProbeResult(severity, found)
    }
}
