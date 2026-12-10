package com.teamscheduler.engine.schedule

import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import java.time.LocalDate

/** Hard constraints a placement must satisfy. Deadlines are soft and handled by callers. */
data class PlacementRules(
    val respectAvailability: Boolean = true,
    /** When set, placements must sit inside these minutes of the day (the visible grid hours). */
    val dayStartMinute: Int? = null,
    val dayEndMinute: Int? = null,
    val enforceDailyCapacity: Boolean = true,
    val enforceSupervision: Boolean = true,
) {
    companion object {
        fun forGrid(config: GridConfig) = PlacementRules(dayStartMinute = config.dayStartMinute, dayEndMinute = config.dayEndMinute)
    }
}

data class PlacementVerdict(val ok: Boolean, val reasons: List<String>) {
    companion object {
        val OK = PlacementVerdict(true, emptyList())
    }
}

/**
 * Mutable index of who is busy when, which exclusive resources are held, and how many minutes
 * each member has booked per day. Used by the slot finder, carry-over and the reshuffler.
 */
class Occupancy(private val members: Map<MemberId, Member>) {

    private data class Hold(val taskId: TaskId, val start: Long, val end: Long)
    private data class Placement(val assignee: MemberId?, val slot: TimeSlot, val resources: Set<String>)

    private val byMember = HashMap<MemberId, MutableList<Hold>>()
    private val byResource = HashMap<String, MutableList<Hold>>()
    private val dayLoad = HashMap<Pair<MemberId, LocalDate>, Int>()
    private val placements = HashMap<TaskId, Placement>()

    val placedTaskIds: Set<TaskId> get() = placements.keys

    fun slotOf(taskId: TaskId): TimeSlot? = placements[taskId]?.slot
    fun assigneeOf(taskId: TaskId): MemberId? = placements[taskId]?.assignee

    fun place(task: Task, assignee: MemberId?, slot: TimeSlot) {
        remove(task.id)
        val hold = Hold(task.id, slot.startAbs, slot.endAbs)
        val resources = task.resources.map(ConflictDetector::normalizeResource).filter { it.isNotEmpty() }.toSet()
        if (assignee != null) {
            byMember.getOrPut(assignee) { mutableListOf() }.add(hold)
            val key = assignee to slot.date
            dayLoad[key] = (dayLoad[key] ?: 0) + slot.durationMinutes
        }
        for (r in resources) byResource.getOrPut(r) { mutableListOf() }.add(hold)
        placements[task.id] = Placement(assignee, slot, resources)
    }

    fun remove(taskId: TaskId) {
        val p = placements.remove(taskId) ?: return
        if (p.assignee != null) {
            byMember[p.assignee]?.removeAll { it.taskId == taskId }
            val key = p.assignee to p.slot.date
            dayLoad[key] = ((dayLoad[key] ?: 0) - p.slot.durationMinutes).coerceAtLeast(0)
        }
        for (r in p.resources) byResource[r]?.removeAll { it.taskId == taskId }
    }

    fun minutesBooked(member: MemberId, date: LocalDate): Int = dayLoad[member to date] ?: 0

    fun minutesBooked(member: MemberId, from: LocalDate, toInclusive: LocalDate): Int =
        dayLoad.entries.filter { it.key.first == member && !it.key.second.isBefore(from) && !it.key.second.isAfter(toInclusive) }
            .sumOf { it.value }

    /** Peak number of [member]'s holds overlapping [start, end), ignoring [except]. */
    fun peakConcurrency(member: MemberId, start: Long, end: Long, except: TaskId? = null): Int {
        val holds = byMember[member]?.filter { it.taskId != except && it.start < end && start < it.end } ?: return 0
        if (holds.isEmpty()) return 0
        val events = ArrayList<Pair<Long, Int>>(holds.size * 2)
        for (h in holds) {
            events += maxOf(h.start, start) to 1
            events += minOf(h.end, end) to -1
        }
        events.sortWith(compareBy({ it.first }, { it.second }))
        var current = 0
        var peak = 0
        for ((_, delta) in events) {
            current += delta
            peak = maxOf(peak, current)
        }
        return peak
    }

    fun resourceHolders(resource: String, start: Long, end: Long, except: TaskId? = null): List<TaskId> =
        byResource[ConflictDetector.normalizeResource(resource)]
            ?.filter { it.taskId != except && it.start < end && start < it.end }
            ?.map { it.taskId }
            .orEmpty()

    /** Checks every hard constraint for putting [task] at [slot] with [assignee]. */
    fun check(task: Task, assignee: Member?, slot: TimeSlot, rules: PlacementRules): PlacementVerdict {
        val reasons = mutableListOf<String>()
        if (rules.dayStartMinute != null && slot.startMinute < rules.dayStartMinute) reasons += "starts before visible hours"
        if (rules.dayEndMinute != null && slot.endMinute > rules.dayEndMinute) reasons += "ends after visible hours"
        if (slot.endMinute > MINUTES_PER_DAY) reasons += "crosses midnight"

        if (assignee != null) {
            val peak = peakConcurrency(assignee.id, slot.startAbs, slot.endAbs, except = task.id)
            if (peak + 1 > assignee.concurrencyLimit) {
                reasons += if (assignee.isAgent) "${assignee.name} is at its parallel limit" else "${assignee.name} is busy"
            }
            if (rules.respectAvailability && !assignee.availability.covers(slot)) reasons += "outside ${assignee.name}'s hours"
            if (rules.enforceDailyCapacity) {
                val existing = minutesBooked(assignee.id, slot.date) -
                    (placements[task.id]?.takeIf { it.assignee == assignee.id && it.slot.date == slot.date }?.slot?.durationMinutes ?: 0)
                if (existing + slot.durationMinutes > assignee.dailyCapacityMinutes) reasons += "${assignee.name} is full that day"
            }
            val profile = assignee.agent
            if (rules.enforceSupervision && assignee.isAgent && profile != null && profile.requiresSupervision) {
                val sup = members[profile.supervisorId]
                if (sup == null || !sup.active || !sup.availability.covers(slot)) reasons += "no supervisor on shift"
            }
        }
        for (r in task.resources) {
            if (resourceHolders(r, slot.startAbs, slot.endAbs, except = task.id).isNotEmpty()) reasons += "'${r.trim()}' is taken"
        }
        return if (reasons.isEmpty()) PlacementVerdict.OK else PlacementVerdict(false, reasons)
    }

    companion object {
        /** Occupancy pre-filled with every task that currently holds calendar time. */
        fun of(tasks: Collection<Task>, members: Map<MemberId, Member>, except: Set<TaskId> = emptySet()): Occupancy {
            val occ = Occupancy(members)
            for (t in tasks) {
                if (t.id in except || !t.occupiesCalendar) continue
                val slot = t.slot ?: continue
                occ.place(t, t.assigneeId, slot)
            }
            return occ
        }
    }
}

/** Enumerates and ranks candidate slots for a task. */
class SlotFinder(private val stepMinutes: Int) {

    init {
        require(stepMinutes > 0) { "step must be positive" }
    }

    /**
     * Every aligned candidate slot for a task of [duration] starting no earlier than [fromAbs]
     * and ending no later than [untilAbs], inside the assignee's working windows (or the grid
     * hours) when the rules ask for it.
     */
    fun candidates(duration: Int, assignee: Member?, fromAbs: Long, untilAbs: Long, rules: PlacementRules): Sequence<TimeSlot> = sequence {
        if (untilAbs - fromAbs < duration) return@sequence
        var date = WallClock.dateOf(fromAbs)
        val lastDate = WallClock.dateOf(untilAbs - 1)
        while (!date.isAfter(lastDate)) {
            val gridStart = rules.dayStartMinute ?: 0
            val gridEnd = rules.dayEndMinute ?: MINUTES_PER_DAY
            val windows: List<Pair<Int, Int>> = if (rules.respectAvailability && assignee != null) {
                assignee.availability.windowsOn(date.dayOfWeek).mapNotNull { w ->
                    val s = maxOf(w.startMinute, gridStart)
                    val e = minOf(w.endMinute, gridEnd)
                    if (e - s >= duration) s to e else null
                }
            } else {
                listOf(gridStart to gridEnd)
            }
            for ((ws, we) in windows) {
                val dayAbs = WallClock.absMinute(date, 0)
                var start = WallClock.ceilToStep(maxOf(dayAbs + ws, fromAbs), stepMinutes)
                while (start + duration <= minOf(dayAbs + we, untilAbs)) {
                    val minute = (start - dayAbs).toInt()
                    if (minute + duration <= MINUTES_PER_DAY) yield(TimeSlot(date, minute, duration))
                    start += stepMinutes
                }
            }
            date = date.plusDays(1)
        }
    }

    fun findEarliest(
        task: Task,
        assignee: Member?,
        occupancy: Occupancy,
        fromAbs: Long,
        untilAbs: Long,
        rules: PlacementRules,
    ): TimeSlot? = candidates(task.durationMinutes, assignee, fromAbs, untilAbs, rules)
        .firstOrNull { occupancy.check(task, assignee, it, rules).ok }

    /** Lowest-cost feasible slot; ties keep the earliest candidate. */
    fun findBest(
        task: Task,
        assignee: Member?,
        occupancy: Occupancy,
        fromAbs: Long,
        untilAbs: Long,
        rules: PlacementRules,
        cost: (TimeSlot) -> Double,
    ): Pair<TimeSlot, Double>? {
        var best: Pair<TimeSlot, Double>? = null
        for (slot in candidates(task.durationMinutes, assignee, fromAbs, untilAbs, rules)) {
            if (!occupancy.check(task, assignee, slot, rules).ok) continue
            val c = cost(slot)
            if (best == null || c < best.second - 1e-9) best = slot to c
        }
        return best
    }
}
