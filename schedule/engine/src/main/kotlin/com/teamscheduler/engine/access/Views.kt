package com.teamscheduler.engine.access

import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.priority.PriorityScore
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.formatDuration
import java.time.LocalDateTime

/** A task as seen through a viewer's lens. */
data class TaskView(
    val task: Task,
    /** Details hidden: shown only as a "busy" block so overlaps still make sense. */
    val redacted: Boolean,
    /** Not the viewer's work; shown dimmed for context (dependencies, shared resources). */
    val context: Boolean,
    val canEdit: Boolean,
    val canSchedule: Boolean,
    val canDelete: Boolean,
) {
    val id: TaskId get() = task.id
    val displayTitle: String get() = if (redacted) "Busy" else task.title
}

/** Describes what a lens shows, for headers and pickers. */
data class LensInfo(val viewer: Member, val focus: Boolean) {
    val title: String
        get() = when {
            viewer.role == Role.AGENT -> "${viewer.name}'s queue"
            viewer.role == Role.REVIEWER && focus -> "${viewer.name}'s review inbox"
            viewer.role == Role.OWNER && !focus -> "Studio overview"
            focus -> "${viewer.name}'s week"
            else -> "Team view as ${viewer.name}"
        }

    val subtitle: String get() = viewer.role.description
}

object ViewProjection {

    fun project(state: BoardState, viewer: Member, focus: Boolean): List<TaskView> {
        val tasks = state.tasks
        val byId = state.taskMap()
        val agentLens = viewer.role == Role.AGENT
        val focused = focus || agentLens

        if (!focused) {
            return tasks.map { t -> view(viewer, t, redacted = !AccessPolicy.canSeeDetails(viewer, t), context = false) }
        }

        val own = tasks.filter { it.assigneeId == viewer.id || (it.reviewerId == viewer.id && it.status == TaskStatus.IN_REVIEW) }
        val ownIds = own.mapTo(HashSet()) { it.id }

        // Context: direct dependencies and dependents of the viewer's own tasks.
        val linked = HashSet<TaskId>()
        for (t in own) linked += t.dependsOn.filter { it in byId }
        for (t in tasks) if (t.dependsOn.any { it in ownIds }) linked += t.id
        linked -= ownIds

        // Context: anything holding the same exclusive resource as the viewer's open work.
        val ownResources = own.filter { it.isOpen }.flatMap { t -> t.resources.map(ConflictDetector::normalizeResource) }.toSet()
        val sharing = tasks.filter { t ->
            t.id !in ownIds && t.id !in linked && t.isOpen &&
                t.resources.any { ConflictDetector.normalizeResource(it) in ownResources }
        }

        val result = ArrayList<TaskView>()
        own.forEach { result += view(viewer, it, redacted = false, context = false) }
        linked.mapNotNull { byId[it] }.sortedBy { it.id }.forEach {
            result += view(viewer, it, redacted = !AccessPolicy.canSeeDetails(viewer, it) && !agentLens, context = true)
        }
        sharing.forEach { result += view(viewer, it, redacted = true, context = true) }
        return result
    }

    private fun view(viewer: Member, task: Task, redacted: Boolean, context: Boolean) = TaskView(
        task = task,
        redacted = redacted,
        context = context,
        canEdit = !redacted && AccessPolicy.canEdit(viewer, task),
        canSchedule = !redacted && AccessPolicy.canSchedule(viewer, task),
        canDelete = !redacted && AccessPolicy.canDelete(viewer, task),
    )
}

enum class QueueState(val label: String) {
    RUNNING("Running"),
    READY("Ready"),
    WAITING("Waiting"),
    IN_REVIEW("In review"),
}

data class QueueEntry(
    val task: Task,
    val state: QueueState,
    /** Open tasks this one is waiting on. */
    val blockers: List<Task>,
    val score: Double,
)

/** The dispatch queue an agent (or person) works through, in execution order. */
object AgentQueue {

    fun build(state: BoardState, memberId: MemberId, scores: Map<TaskId, PriorityScore>): List<QueueEntry> {
        val byId = state.taskMap()
        val mine = state.tasks.filter { it.assigneeId == memberId && it.isOpen }
        val entries = mine.map { t ->
            val blockers = t.dependsOn.mapNotNull { byId[it] }.filter { it.isOpen && it.status != TaskStatus.IN_REVIEW }
            val qs = when {
                t.status == TaskStatus.IN_PROGRESS -> QueueState.RUNNING
                t.status == TaskStatus.IN_REVIEW -> QueueState.IN_REVIEW
                t.status == TaskStatus.BLOCKED || blockers.isNotEmpty() -> QueueState.WAITING
                else -> QueueState.READY
            }
            QueueEntry(t, qs, blockers, scores[t.id]?.value ?: 0.0)
        }
        return entries.sortedWith(
            compareBy<QueueEntry> { it.state.ordinal }
                .thenBy { it.task.slot?.startAbs ?: Long.MAX_VALUE }
                .thenByDescending { it.score }
                .thenBy { it.task.id },
        )
    }

    /** Tasks waiting for [reviewerId]'s decision, oldest slot first. */
    fun reviewInbox(state: BoardState, reviewerId: MemberId): List<Task> =
        state.tasks.filter { it.status == TaskStatus.IN_REVIEW && it.reviewerId == reviewerId }
            .sortedWith(compareBy({ it.slot?.startAbs ?: Long.MAX_VALUE }, { it.id }))

    /** Plain-text hand-off brief for an agent, suitable for pasting into its prompt or a ticket. */
    fun brief(state: BoardState, memberId: MemberId, scores: Map<TaskId, PriorityScore>, now: LocalDateTime): String {
        val member = state.member(memberId) ?: return ""
        val queue = build(state, memberId, scores)
        val nowAbs = WallClock.absMinute(now)
        return buildString {
            appendLine("# ${member.name} — dispatch queue")
            appendLine("Generated ${ConflictDetector.describeMoment(nowAbs)}. ${queue.size} open task(s).")
            if (member.skills.isNotEmpty()) appendLine("Skills: ${member.skills.sorted().joinToString(", ")}")
            for (qs in QueueState.entries) {
                val group = queue.filter { it.state == qs }
                if (group.isEmpty()) continue
                appendLine()
                appendLine("## ${qs.label}")
                group.forEachIndexed { i, e ->
                    val t = e.task
                    val slot = t.slot?.let { ConflictDetector.describeRange(it.range) } ?: "unscheduled"
                    append("${i + 1}. [${t.priority.short}] ${t.title} — $slot, ${formatDuration(t.durationMinutes.toLong())}")
                    t.dueAbs?.let { append(", due ${ConflictDetector.describeMoment(it)}") }
                    appendLine(" (urgency ${e.score.toInt()})")
                    if (t.notes.isNotBlank()) appendLine("   ${t.notes.trim().replace("\n", "\n   ")}")
                    if (t.resources.isNotEmpty()) appendLine("   Holds: ${t.resources.sorted().joinToString(", ")}")
                    if (e.blockers.isNotEmpty()) {
                        appendLine("   Waiting on: " + e.blockers.joinToString("; ") { b ->
                            "${b.title} (${state.member(b.assigneeId)?.name ?: "unassigned"}, ${b.status.label.lowercase()})"
                        })
                    }
                    t.reviewerId?.let { appendLine("   Reviewer: ${state.member(it)?.name ?: it.value}") }
                }
            }
        }.trimEnd()
    }
}
