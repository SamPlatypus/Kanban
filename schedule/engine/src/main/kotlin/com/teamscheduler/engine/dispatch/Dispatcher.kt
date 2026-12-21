package com.teamscheduler.engine.dispatch

import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.priority.PriorityScorer
import com.teamscheduler.engine.schedule.Occupancy
import com.teamscheduler.engine.schedule.PlacementRules
import com.teamscheduler.engine.schedule.SlotFinder
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDateTime

/** How well a member suits a task. */
data class AssigneeFit(
    val member: Member,
    val eligible: Boolean,
    /** 0..1 overall fit; 0 when not eligible. */
    val score: Double,
    val skillCoverage: Double,
    /** Booked minutes ÷ capacity over the window (can exceed 1). */
    val loadRatio: Double,
    val earliestSlot: TimeSlot?,
    val reasons: List<String>,
)

data class Assignment(val taskId: TaskId, val memberId: MemberId, val fit: Double, val reason: String)

data class DispatchPlan(val assignments: List<Assignment>, val unassignable: List<Pair<TaskId, String>>)

/**
 * Matches tasks to people and agents by skill coverage, remaining capacity in the week, how
 * soon they could start, and continuity (already owning linked work).
 */
class Dispatcher {

    fun eligibility(task: Task, member: Member): String? = when {
        !member.active -> "inactive"
        member.role == Role.OBSERVER -> "observers do not take work"
        !task.assigneeConstraint.allows(member.kind) -> "task is for ${task.assigneeConstraint.label.lowercase()}"
        task.reviewerId == member.id -> "is the reviewer"
        task.requiredSkills.isNotEmpty() && skillCoverage(task, member) == 0.0 -> "has none of the required skills"
        else -> null
    }

    /** Share of the task's skill tags the member has (1 when the task names none). */
    fun skillCoverage(task: Task, member: Member): Double = Skills.coverage(task.requiredSkills, member.skills)

    /** Weekly capacity in minutes: per day, the smaller of daily capacity and working-window minutes × parallelism. */
    fun capacity(member: Member, window: WeekWindow): Int = window.days.sumOf { d ->
        minOf(member.dailyCapacityMinutes, member.availability.minutesOn(d.dayOfWeek) * member.concurrencyLimit)
    }

    fun rank(
        task: Task,
        state: BoardState,
        window: WeekWindow,
        now: LocalDateTime,
        occupancy: Occupancy = Occupancy.of(state.tasks, state.memberMap(), except = setOf(task.id)),
        extraLoad: Map<MemberId, Int> = emptyMap(),
    ): List<AssigneeFit> {
        val grid = state.settings.grid
        val finder = SlotFinder(grid.slotMinutes)
        val rules = PlacementRules.forGrid(grid)
        val nowAbs = WallClock.absMinute(now)
        val from = WallClock.ceilToStep(maxOf(nowAbs, window.minuteRange.start), grid.slotMinutes)
        val until = window.minuteRange.end
        val linkedOwners: Set<MemberId> = buildSet {
            for (d in task.dependsOn) state.task(d)?.assigneeId?.let(::add)
            for (t in state.tasks) if (task.id in t.dependsOn) t.assigneeId?.let(::add)
        }

        return state.members.map { m ->
            val why = eligibility(task, m)
            val coverage = skillCoverage(task, m)
            val cap = capacity(m, window).coerceAtLeast(1)
            val booked = occupancy.minutesBooked(m.id, window.start, window.end) + (extraLoad[m.id] ?: 0)
            val load = booked.toDouble() / cap
            if (why != null) {
                AssigneeFit(m, false, 0.0, coverage, load, null, listOf(why))
            } else {
                val earliest = finder.findEarliest(task, m, occupancy, from, until, rules)
                val soonness = earliest?.let { 1.0 / (1.0 + (it.startAbs - from) / (24.0 * 60.0)) } ?: 0.0
                val continuity = if (m.id in linkedOwners) 1.0 else 0.0
                val headroom = (1.0 - load).coerceIn(0.0, 1.0)
                val score = 0.45 * coverage + 0.25 * headroom + 0.20 * soonness + 0.10 * continuity
                val reasons = buildList {
                    if (task.requiredSkills.isNotEmpty()) add(if (coverage >= 1.0) "has every required skill" else "lacks ${Skills.missing(task.requiredSkills, m.skills).joinToString(", ") { Skills.label(it) }}")
                    add("${(load * 100).toInt()}% booked this week")
                    add(earliest?.let { "free from ${com.teamscheduler.engine.conflict.ConflictDetector.describeMoment(it.startAbs)}" } ?: "no free slot this week")
                    if (continuity > 0) add("already owns linked work")
                }
                AssigneeFit(m, true, score, coverage, load, earliest, reasons)
            }
        }.sortedWith(compareByDescending<AssigneeFit> { it.score }.thenBy { it.member.name })
    }

    /**
     * Assigns every unassigned open task in [taskIds] to its best-fitting member, most urgent
     * first, accounting for the load each assignment adds so work spreads across the team.
     */
    fun autoDispatch(state: BoardState, taskIds: Collection<TaskId>, window: WeekWindow, now: LocalDateTime): DispatchPlan {
        val scores = PriorityScorer().scoreAll(state, now)
        val tasks = taskIds.mapNotNull { state.task(it) }
            .filter { it.isOpen && it.assigneeId == null }
            .sortedWith(compareByDescending<Task> { scores[it.id]?.value ?: 0.0 }.thenBy { it.id })
        val occupancy = Occupancy.of(state.tasks, state.memberMap())
        val extra = HashMap<MemberId, Int>()
        val assignments = mutableListOf<Assignment>()
        val failures = mutableListOf<Pair<TaskId, String>>()
        for (t in tasks) {
            val best = rank(t, state, window, now, occupancy, extra).firstOrNull { it.eligible }
            if (best == null) {
                failures += t.id to "No eligible person or agent"
            } else {
                assignments += Assignment(t.id, best.member.id, best.score, best.reasons.joinToString(", "))
                extra[best.member.id] = (extra[best.member.id] ?: 0) + t.durationMinutes
            }
        }
        return DispatchPlan(assignments, failures)
    }
}
