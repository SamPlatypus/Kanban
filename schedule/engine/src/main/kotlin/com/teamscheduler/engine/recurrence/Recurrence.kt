package com.teamscheduler.engine.recurrence

import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.IdGenerator
import com.teamscheduler.engine.model.OccurrenceRef
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import java.time.LocalDate
import java.time.LocalDateTime

/** Expands a series' rule into concrete occurrence dates. */
object RecurrenceExpander {

    /**
     * Occurrence dates of [series] within [from]..[to] (inclusive), honouring the series start,
     * end date and occurrence cap. Skipped dates still count toward the cap (they happened, they
     * were just skipped) but are left out unless [includeSkipped].
     */
    fun occurrences(series: RecurringSeries, from: LocalDate, to: LocalDate, includeSkipped: Boolean = false): List<LocalDate> {
        if (to.isBefore(from)) return emptyList()
        val hardEnd = series.endDate?.let { if (it.isBefore(to)) it else to } ?: to
        if (hardEnd.isBefore(series.startDate)) return emptyList()
        val result = mutableListOf<LocalDate>()
        val cap = series.maxOccurrences
        var date = if (cap != null) series.startDate else maxOf(series.startDate, from)
        var count = 0
        while (!date.isAfter(hardEnd)) {
            if (series.rule.matches(date, series.startDate)) {
                count++
                if (!date.isBefore(from) && (includeSkipped || date !in series.skippedDates)) result += date
                if (cap != null && count >= cap) break
            }
            date = date.plusDays(1)
        }
        return result
    }

    /** First occurrence strictly after [after], searching up to ~10 years ahead. */
    fun nextOccurrence(series: RecurringSeries, after: LocalDate, includeSkipped: Boolean = false): LocalDate? {
        val searchEnd = after.plusYears(10)
        val end = series.endDate?.let { minOf(it, searchEnd) } ?: searchEnd
        if (series.maxOccurrences != null) {
            return occurrences(series, after.plusDays(1), end, includeSkipped).firstOrNull()
        }
        var date = maxOf(after.plusDays(1), series.startDate)
        while (!date.isAfter(end)) {
            if (series.rule.matches(date, series.startDate) && (includeSkipped || date !in series.skippedDates)) return date
            date = date.plusDays(1)
        }
        return null
    }
}

/** Turns series occurrences into real tasks, idempotently. */
class RecurrenceMaterializer(private val ids: IdGenerator) {

    fun instanceFor(series: RecurringSeries, date: LocalDate, now: LocalDateTime): Task {
        val duration = series.durationMinutes.coerceIn(Task.MIN_DURATION, MINUTES_PER_DAY - series.startMinute)
        val slot = TimeSlot(date, series.startMinute, duration)
        val due = series.dueOffsetMinutes?.let { WallClock.toDateTime(slot.endAbs + it) }
        return Task(
            id = ids.taskId(),
            title = series.title,
            notes = series.notes,
            priority = series.priority,
            status = TaskStatus.TODO,
            assigneeId = series.assigneeId,
            reviewerId = series.reviewerId,
            durationMinutes = duration,
            start = SlotStart(date, series.startMinute),
            due = due,
            resources = series.resources,
            requiredSkills = series.requiredSkills,
            assigneeConstraint = series.assigneeConstraint,
            visibility = series.visibility,
            occurrence = OccurrenceRef(series.id, date),
            autoComplete = series.autoComplete,
            createdAt = now,
        )
    }

    /** New instance tasks for every occurrence in [range] that does not exist yet. */
    fun materialize(state: BoardState, range: DateRange, now: LocalDateTime): List<Task> {
        val existing = existingOccurrences(state)
        val created = mutableListOf<Task>()
        for (series in state.series) {
            if (series.paused) continue
            val have = existing[series.id].orEmpty()
            for (date in RecurrenceExpander.occurrences(series, range.start, range.endInclusive)) {
                if (date !in have) created += instanceFor(series, date, now)
            }
        }
        return created
    }

    /** The next instance after [after] if it is not materialized yet (used when one is completed). */
    fun nextInstance(state: BoardState, seriesId: SeriesId, after: LocalDate, now: LocalDateTime): Task? {
        val series = state.series(seriesId) ?: return null
        if (series.paused) return null
        val next = RecurrenceExpander.nextOccurrence(series, after) ?: return null
        val have = existingOccurrences(state)[seriesId].orEmpty()
        return if (next in have) null else instanceFor(series, next, now)
    }

    /**
     * Re-syncs open, untouched future instances after a series edit: instances whose date no
     * longer fits the rule are dropped, the rest pick up the new title, time, assignee, etc.
     * Instances already started, finished or moved by hand ("detached") are left alone.
     */
    fun resync(tasks: List<Task>, series: RecurringSeries, today: LocalDate): List<Task> {
        val own = tasks.filter { it.occurrence?.seriesId == series.id }
        if (own.isEmpty()) return tasks
        val horizon = own.maxOf { it.occurrence!!.date }
        val valid = if (series.paused) emptySet() else RecurrenceExpander.occurrences(series, today, horizon).toSet()
        return tasks.mapNotNull { t ->
            val occ = t.occurrence
            if (occ == null || occ.seriesId != series.id || occ.detached || t.status != TaskStatus.TODO || occ.date.isBefore(today)) {
                return@mapNotNull t
            }
            if (occ.date !in valid) return@mapNotNull null
            val duration = series.durationMinutes.coerceIn(Task.MIN_DURATION, MINUTES_PER_DAY - series.startMinute)
            val slotEnd = WallClock.absMinute(occ.date, series.startMinute) + duration
            t.copy(
                title = series.title,
                notes = series.notes,
                priority = series.priority,
                assigneeId = series.assigneeId,
                reviewerId = series.reviewerId,
                durationMinutes = duration,
                start = SlotStart(occ.date, series.startMinute),
                due = series.dueOffsetMinutes?.let { WallClock.toDateTime(slotEnd + it) },
                resources = series.resources,
                requiredSkills = series.requiredSkills,
                assigneeConstraint = series.assigneeConstraint,
                visibility = series.visibility,
                autoComplete = series.autoComplete,
            )
        }
    }

    private fun existingOccurrences(state: BoardState): Map<SeriesId, Set<LocalDate>> =
        state.tasks.mapNotNull { it.occurrence }.groupBy({ it.seriesId }, { it.date }).mapValues { it.value.toSet() }
}

data class SeriesStats(
    val total: Int,
    val done: Int,
    val skipped: Int,
    val open: Int,
    /** Consecutive completed past occurrences, counting back from the latest one. */
    val streak: Int,
    /** Share of past occurrences that were completed (0..1), or null if none are past yet. */
    val completionRate: Double?,
    val nextDate: LocalDate?,
)

object SeriesAnalytics {
    fun stats(state: BoardState, series: RecurringSeries, today: LocalDate): SeriesStats {
        val instances = state.tasks.filter { it.occurrence?.seriesId == series.id }.sortedBy { it.occurrence!!.date }
        val past = instances.filter { !it.occurrence!!.date.isAfter(today) }
        val done = instances.count { it.status == TaskStatus.DONE }
        val skipped = instances.count { it.status == TaskStatus.SKIPPED || it.status == TaskStatus.CANCELLED }
        val open = instances.count { it.isOpen }
        var streak = 0
        for (t in past.asReversed()) {
            when {
                t.status == TaskStatus.DONE -> streak++
                // Today's still-open instance does not break the streak yet.
                t.isOpen && t.occurrence!!.date == today -> continue
                else -> break
            }
        }
        val closedPast = past.count { it.status.isClosed }
        val rate = if (closedPast == 0) null else past.count { it.status == TaskStatus.DONE }.toDouble() / closedPast
        val next = instances.firstOrNull { it.isOpen && !it.occurrence!!.date.isBefore(today) }?.occurrence?.date
            ?: RecurrenceExpander.nextOccurrence(series, today.minusDays(1))
        return SeriesStats(instances.size, done, skipped, open, streak, rate, next)
    }
}
