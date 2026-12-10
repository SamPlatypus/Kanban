package com.teamscheduler.engine.recurrence

import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.IdGenerator
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.schedule.Occupancy
import com.teamscheduler.engine.schedule.PlacementRules
import com.teamscheduler.engine.schedule.SlotFinder
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDateTime

enum class AutomationKind(val label: String) {
    COMPLETED("Auto-completed"),
    SENT_TO_REVIEW("Sent to review"),
    SKIPPED("Skipped"),
    CARRIED_OVER("Carried over"),
    MATERIALIZED("Scheduled"),
}

data class AutomationEvent(val kind: AutomationKind, val taskTitle: String, val detail: String)

data class AutomationResult(val state: BoardState, val events: List<AutomationEvent>) {
    val changed: Boolean get() = events.isNotEmpty()
}

/**
 * The background "auto-complete" pass for recurring and automated work. It materializes
 * upcoming occurrences, then applies each overdue task's [AutoCompletePolicy]:
 * complete (or route to review), skip, or carry over to the next free slot.
 */
class AutomationProcessor(private val ids: IdGenerator) {

    private val materializer = RecurrenceMaterializer(ids)

    /** Who reviews [task] when it finishes, or null if it can go straight to done. */
    fun reviewerFor(task: Task, state: BoardState): MemberId? {
        task.reviewerId?.let { return it }
        val assignee = state.member(task.assigneeId) ?: return null
        val profile = assignee.agent ?: return null
        if (!assignee.isAgent || !profile.requiresReview) return null
        return profile.supervisorId ?: state.owner?.id
    }

    fun run(state: BoardState, now: LocalDateTime, horizonWeeks: Int = 2): AutomationResult {
        val events = mutableListOf<AutomationEvent>()
        val firstDay = state.settings.grid.firstDayOfWeek
        val week = WeekWindow.containing(now.toLocalDate(), firstDay)
        val horizon = DateRange(week.start, week.start.plusWeeks(horizonWeeks.toLong()).minusDays(1))

        // 1. Materialize occurrences for this week and the next.
        val created = materializer.materialize(state, horizon, now)
        var current = if (created.isEmpty()) state else state.copy(tasks = state.tasks + created)
        if (created.isNotEmpty()) {
            events += AutomationEvent(
                AutomationKind.MATERIALIZED,
                "${created.size} recurring task${if (created.size == 1) "" else "s"}",
                "Added occurrences through ${horizon.endInclusive}.",
            )
        }

        // 2. Apply policies to tasks whose slot has ended.
        val nowAbs = WallClock.absMinute(now)
        val due = current.tasks.filter { t ->
            t.autoComplete != AutoCompletePolicy.MANUAL &&
                (t.status == TaskStatus.TODO || t.status == TaskStatus.IN_PROGRESS) &&
                t.slot?.let { it.endAbs <= nowAbs } == true
        }.sortedWith(compareBy({ it.slot!!.endAbs }, { it.id }))
        if (due.isEmpty()) return AutomationResult(current, events)

        val members = current.memberMap()
        val occupancy = Occupancy.of(current.tasks, members)
        val grid = current.settings.grid
        val finder = SlotFinder(grid.slotMinutes)
        val rules = PlacementRules.forGrid(grid)
        val updates = LinkedHashMap<com.teamscheduler.engine.model.TaskId, Task>()
        val followUps = mutableListOf<Task>()

        for (task in due) {
            val slot = task.slot!!
            val slotEnd = WallClock.toDateTime(slot.endAbs)
            when (task.autoComplete) {
                AutoCompletePolicy.COMPLETE_AT_END -> {
                    val reviewer = reviewerFor(task, current)
                    if (reviewer != null) {
                        updates[task.id] = task.copy(
                            status = TaskStatus.IN_REVIEW,
                            reviewerId = reviewer,
                            updatedAt = now,
                            statusNote = "Auto-submitted for review when its slot ended",
                        )
                        events += AutomationEvent(AutomationKind.SENT_TO_REVIEW, task.title, "Waiting for ${current.member(reviewer)?.name ?: "review"}.")
                    } else {
                        updates[task.id] = task.copy(
                            status = TaskStatus.DONE,
                            completedAt = slotEnd,
                            updatedAt = now,
                            statusNote = "Auto-completed when its slot ended",
                        )
                        events += AutomationEvent(AutomationKind.COMPLETED, task.title, "Closed at ${ConflictDetector.describeMoment(slot.endAbs)}.")
                    }
                    occupancy.remove(task.id)
                    task.occurrence?.let { occ ->
                        val withUpdates = current.replaceTasks(updates.values)
                        materializer.nextInstance(withUpdates.copy(tasks = withUpdates.tasks + followUps), occ.seriesId, occ.date, now)
                            ?.let { followUps += it }
                    }
                }
                AutoCompletePolicy.SKIP_IF_MISSED -> {
                    if (task.status != TaskStatus.TODO) continue
                    updates[task.id] = task.copy(
                        status = TaskStatus.SKIPPED,
                        updatedAt = now,
                        statusNote = "Skipped automatically: slot ${ConflictDetector.describeRange(slot.range)} was missed",
                    )
                    occupancy.remove(task.id)
                    events += AutomationEvent(AutomationKind.SKIPPED, task.title, "Missed ${ConflictDetector.describeRange(slot.range)}.")
                }
                AutoCompletePolicy.CARRY_OVER -> {
                    if (task.status != TaskStatus.TODO || task.pinned) continue
                    val limitAbs = carryLimit(task, current)
                    occupancy.remove(task.id)
                    val assignee = members[task.assigneeId]
                    val from = WallClock.ceilToStep(nowAbs, grid.slotMinutes)
                    val target = finder.findEarliest(task, assignee, occupancy, from, limitAbs, rules)
                    if (target != null) {
                        occupancy.place(task, task.assigneeId, target)
                        updates[task.id] = task.copy(
                            start = target.start,
                            occurrence = task.occurrence?.copy(detached = true),
                            updatedAt = now,
                            statusNote = "Carried over from ${ConflictDetector.describeRange(slot.range)}",
                        )
                        events += AutomationEvent(AutomationKind.CARRIED_OVER, task.title, "Moved to ${ConflictDetector.describeRange(target.range)}.")
                    } else {
                        updates[task.id] = task.copy(
                            status = TaskStatus.SKIPPED,
                            updatedAt = now,
                            statusNote = "Skipped: no free slot to carry it over into",
                        )
                        events += AutomationEvent(AutomationKind.SKIPPED, task.title, "No free slot before its next occurrence.")
                    }
                }
                AutoCompletePolicy.MANUAL -> Unit
            }
        }
        current = current.replaceTasks(updates.values)
        if (followUps.isNotEmpty()) current = current.copy(tasks = current.tasks + followUps)
        return AutomationResult(current, events)
    }

    /** Carry-over must land before the series' next occurrence, or within a week for one-off tasks. */
    private fun carryLimit(task: Task, state: BoardState): Long {
        val slot = task.slot!!
        val occ = task.occurrence
        val series = occ?.let { state.series(it.seriesId) }
        if (series != null) {
            val next = RecurrenceExpander.nextOccurrence(series, occ.date)
            if (next != null) return WallClock.absMinute(next, series.startMinute)
        }
        return slot.endAbs + 7L * 24 * 60
    }
}
