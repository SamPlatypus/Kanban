package com.teamscheduler.engine.model

import com.teamscheduler.engine.time.LocalDateSerializer
import com.teamscheduler.engine.time.LocalDateTimeSerializer
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.LocalDateTime

@Serializable
enum class Priority(val weight: Double, val label: String, val short: String) {
    P0(1.0, "Critical", "P0"),
    P1(0.7, "High", "P1"),
    P2(0.4, "Medium", "P2"),
    P3(0.15, "Low", "P3"),
}

@Serializable
enum class TaskStatus(val label: String) {
    TODO("To do"),
    IN_PROGRESS("In progress"),
    IN_REVIEW("In review"),
    BLOCKED("Blocked"),
    DONE("Done"),
    SKIPPED("Skipped"),
    CANCELLED("Cancelled");

    val isClosed: Boolean get() = this == DONE || this == SKIPPED || this == CANCELLED
    val isOpen: Boolean get() = !isClosed
}

@Serializable
enum class AssigneeConstraint(val label: String) {
    ANY("Anyone"),
    HUMAN_ONLY("People only"),
    AGENT_ONLY("Agents only");

    fun allows(kind: MemberKind): Boolean = when (this) {
        ANY -> true
        HUMAN_ONLY -> kind == MemberKind.HUMAN
        AGENT_ONLY -> kind == MemberKind.AI_AGENT
    }
}

@Serializable
enum class Visibility(val label: String) {
    TEAM("Team"),
    PRIVATE("Private"),
}

/** What happens to a task automatically once its slot has ended without it being closed. */
@Serializable
enum class AutoCompletePolicy(val label: String, val description: String) {
    MANUAL("Manual", "Stays open until someone closes it."),
    COMPLETE_AT_END("Auto-complete", "Marked done when its slot ends (sent to review if it has a reviewer)."),
    SKIP_IF_MISSED("Skip if missed", "Marked skipped when its slot ends unfinished."),
    CARRY_OVER("Carry over", "Moved to the assignee's next free slot before the next occurrence."),
}

/** Links a materialized task back to the recurring series occurrence it came from. */
@Serializable
data class OccurrenceRef(
    val seriesId: SeriesId,
    @Serializable(with = LocalDateSerializer::class) val date: LocalDate,
    /** Set once the instance was edited or moved by hand; series edits then leave it alone. */
    val detached: Boolean = false,
)

@Serializable
data class Task(
    val id: TaskId,
    val title: String,
    val notes: String = "",
    val priority: Priority = Priority.P2,
    val status: TaskStatus = TaskStatus.TODO,
    val assigneeId: MemberId? = null,
    val reviewerId: MemberId? = null,
    val durationMinutes: Int = 60,
    val start: SlotStart? = null,
    @Serializable(with = LocalDateTimeSerializer::class) val due: LocalDateTime? = null,
    val dependsOn: Set<TaskId> = emptySet(),
    /** Exclusive resources (e.g. "staging-db", "gpu") — two tasks may not hold one at the same time. */
    val resources: Set<String> = emptySet(),
    val requiredSkills: Set<String> = emptySet(),
    val assigneeConstraint: AssigneeConstraint = AssigneeConstraint.ANY,
    /** Pinned tasks are never moved by reshuffle or carry-over. */
    val pinned: Boolean = false,
    val visibility: Visibility = Visibility.TEAM,
    val occurrence: OccurrenceRef? = null,
    val autoComplete: AutoCompletePolicy = AutoCompletePolicy.MANUAL,
    @Serializable(with = LocalDateTimeSerializer::class) val createdAt: LocalDateTime,
    @Serializable(with = LocalDateTimeSerializer::class) val updatedAt: LocalDateTime = createdAt,
    @Serializable(with = LocalDateTimeSerializer::class) val completedAt: LocalDateTime? = null,
    /** Last automatic or workflow note, e.g. "Auto-completed at slot end". */
    val statusNote: String = "",
) {
    val isScheduled: Boolean get() = start != null
    val isOpen: Boolean get() = status.isOpen
    val isRecurringInstance: Boolean get() = occurrence != null

    /**
     * Whether the task still claims its slot on the assignee's calendar. Tasks waiting in review
     * have finished their work, so their slot no longer blocks anyone.
     */
    val occupiesCalendar: Boolean
        get() = status == TaskStatus.TODO || status == TaskStatus.IN_PROGRESS || status == TaskStatus.BLOCKED

    /** The concrete calendar slot, trimmed so it never crosses midnight. */
    val slot: TimeSlot? get() = start?.let { TimeSlot.clamped(it, durationMinutes) }

    val dueAbs: Long? get() = due?.let { WallClock.absMinute(it) }

    fun scheduledAt(newStart: SlotStart?): Task = copy(start = newStart)

    companion object {
        const val MIN_DURATION = 5
        const val MAX_DURATION = MINUTES_PER_DAY

        fun clampDuration(minutes: Int): Int = minutes.coerceIn(MIN_DURATION, MAX_DURATION)
    }
}
