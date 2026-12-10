package com.teamscheduler.engine.priority

import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.formatDuration
import java.time.LocalDateTime
import kotlin.math.exp

/** Urgency bands, each mapped to one stop of the active palette's urgency ramp. */
enum class UrgencyBand(val minScore: Double, val label: String, val rampIndex: Int) {
    CRITICAL(80.0, "Critical", 4),
    HIGH(60.0, "High", 3),
    ELEVATED(40.0, "Elevated", 2),
    NORMAL(20.0, "Normal", 1),
    LOW(0.0, "Low", 0),
    CLOSED(-1.0, "Closed", 0);

    companion object {
        fun of(score: Double): UrgencyBand = entries.first { it != CLOSED && score >= it.minScore }
    }
}

data class ScoreWeights(
    val priority: Double = 0.34,
    val deadline: Double = 0.30,
    val blocking: Double = 0.14,
    val risk: Double = 0.14,
    val age: Double = 0.08,
) {
    val total: Double get() = priority + deadline + blocking + risk + age
}

/** Each factor normalised to 0..1 before weighting, kept so the UI can explain the score. */
data class ScoreComponents(
    val priority: Double,
    val deadline: Double,
    val blocking: Double,
    val risk: Double,
    val age: Double,
)

data class PriorityScore(
    val taskId: TaskId,
    /** 0..100, higher is more urgent. */
    val value: Double,
    val band: UrgencyBand,
    val components: ScoreComponents,
    val reasons: List<String>,
) {
    /** 0..1 position on the urgency ramp, for continuous colouring. */
    val rampPosition: Double get() = (value / 100.0).coerceIn(0.0, 1.0)
}

/**
 * Scores open tasks by urgency. The score blends the declared priority, deadline pressure
 * (slack between now + remaining work and the due time), how much downstream work the task
 * blocks, schedule risk (slot after deadline, slot passed, conflicts) and staleness.
 */
class PriorityScorer(private val weights: ScoreWeights = ScoreWeights()) {

    fun scoreAll(
        state: BoardState,
        now: LocalDateTime,
        conflicted: Set<TaskId> = emptySet(),
    ): Map<TaskId, PriorityScore> {
        val graph = DependencyGraph(state.tasks)
        val byId = state.taskMap()
        return state.tasks.associate { it.id to score(it, now, graph, byId, conflicted) }
    }

    fun score(
        task: Task,
        now: LocalDateTime,
        graph: DependencyGraph,
        byId: Map<TaskId, Task>,
        conflicted: Set<TaskId> = emptySet(),
    ): PriorityScore {
        if (task.status.isClosed) {
            return PriorityScore(task.id, 0.0, UrgencyBand.CLOSED, ScoreComponents(0.0, 0.0, 0.0, 0.0, 0.0), listOf(task.status.label))
        }
        val nowAbs = WallClock.absMinute(now)
        val reasons = mutableListOf<Pair<Double, String>>()

        // 1. Declared priority.
        val priority = task.priority.weight
        if (task.priority == Priority.P0) reasons += 1.0 to "Critical priority"
        else if (task.priority == Priority.P1) reasons += 0.5 to "High priority"

        // 2. Deadline pressure from slack = time left − work left.
        val dueAbs = task.dueAbs
        val remainingWork = when (task.status) {
            TaskStatus.IN_PROGRESS -> task.durationMinutes / 2
            TaskStatus.IN_REVIEW -> 0
            else -> task.durationMinutes
        }
        val deadline: Double
        val overdue = dueAbs != null && dueAbs < nowAbs
        if (dueAbs == null) {
            deadline = 0.0
        } else {
            val slackMinutes = (dueAbs - nowAbs) - remainingWork
            deadline = if (slackMinutes <= 0) 1.0 else exp(-slackMinutes / (24.0 * 60.0))
            when {
                overdue -> reasons += 3.0 to "Overdue by ${formatDuration(nowAbs - dueAbs)}"
                slackMinutes <= 0 -> reasons += 2.5 to "Not enough time left before deadline"
                deadline > 0.3 -> reasons += deadline * 2 to "Due in ${formatDuration(dueAbs - nowAbs)}"
            }
        }

        // 3. Downstream impact: open tasks transitively waiting on this one.
        val waiting = graph.transitiveDependents(task.id).count { byId[it]?.isOpen == true }
        val blocking = 1.0 - 1.0 / (1.0 + waiting)
        if (waiting > 0) reasons += blocking * 1.5 to "Blocks $waiting task${if (waiting == 1) "" else "s"}"

        // 4. Schedule risk.
        val slot = task.slot
        var risk = 0.0
        if (dueAbs != null && slot != null && slot.endAbs > dueAbs) {
            risk = maxOf(risk, 1.0)
            reasons += 2.0 to "Scheduled after its deadline"
        }
        if (slot != null && task.status == TaskStatus.TODO && slot.endAbs <= nowAbs) {
            risk = maxOf(risk, 0.8)
            reasons += 1.6 to "Slot passed without progress"
        }
        if (dueAbs != null && slot == null) {
            val hoursLeft = (dueAbs - nowAbs) / 60.0
            if (hoursLeft < 72) {
                val r = (0.7 * (1.0 - hoursLeft.coerceAtLeast(0.0) / 72.0)).coerceIn(0.0, 0.7)
                risk = maxOf(risk, r)
                if (r > 0.2) reasons += r * 2 to "Due soon but not scheduled"
            }
        }
        val openDeps = task.dependsOn.mapNotNull { byId[it] }.filter { it.isOpen && it.status != TaskStatus.IN_REVIEW }
        if (task.status == TaskStatus.BLOCKED || openDeps.isNotEmpty() && slot != null &&
            openDeps.any { d -> d.slot == null || d.slot!!.endAbs > slot.startAbs }
        ) {
            risk = maxOf(risk, 0.6)
            reasons += 1.2 to if (task.status == TaskStatus.BLOCKED) "Blocked" else "Waiting on unfinished dependencies"
        }
        if (task.id in conflicted) {
            risk = maxOf(risk, 0.5)
            reasons += 1.0 to "Involved in a scheduling conflict"
        }

        // 5. Staleness.
        val ageDays = (nowAbs - WallClock.absMinute(task.createdAt)).coerceAtLeast(0) / MINUTES_PER_DAY.toDouble()
        val age = (ageDays / 14.0).coerceIn(0.0, 1.0)
        if (ageDays >= 7) reasons += age to "Open for ${ageDays.toInt()} days"

        val components = ScoreComponents(priority, deadline, blocking, risk, age)
        var value = 100.0 * (
            weights.priority * priority +
                weights.deadline * deadline +
                weights.blocking * blocking +
                weights.risk * risk +
                weights.age * age
            ) / weights.total

        // Floors so that hard facts are never averaged away.
        if (overdue) value = maxOf(value, 90.0)
        if (task.priority == Priority.P0) value = maxOf(value, 65.0)
        if (dueAbs != null && slot != null && slot.endAbs > dueAbs) value = maxOf(value, 75.0)
        value = value.coerceIn(0.0, 100.0)

        return PriorityScore(
            taskId = task.id,
            value = value,
            band = UrgencyBand.of(value),
            components = components,
            reasons = reasons.sortedByDescending { it.first }.map { it.second }.distinct(),
        )
    }
}
