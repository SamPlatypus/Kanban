package com.teamscheduler.engine.access

import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility

enum class Permission {
    VIEW_TEAM,
    CREATE_TASK,
    EDIT_ANY_TASK,
    EDIT_OWN_TASK,
    DELETE_ANY_TASK,
    DELETE_OWN_TASK,
    SCHEDULE_ANY,
    SCHEDULE_OWN,
    ASSIGN_ANY,
    STATUS_ANY,
    STATUS_OWN,
    REVIEW,
    RESHUFFLE_ALL,
    RESHUFFLE_OWN,
    MANAGE_MEMBERS,
    MANAGE_SERIES,
    MANAGE_THEME,
}

/** Role → permission table plus task-level checks. */
object AccessPolicy {
    private val table: Map<Role, Set<Permission>> = mapOf(
        Role.OWNER to Permission.entries.toSet(),
        Role.COLLABORATOR to setOf(
            Permission.VIEW_TEAM, Permission.CREATE_TASK, Permission.EDIT_OWN_TASK, Permission.DELETE_OWN_TASK,
            Permission.SCHEDULE_OWN, Permission.STATUS_OWN, Permission.RESHUFFLE_OWN, Permission.MANAGE_THEME,
        ),
        Role.REVIEWER to setOf(
            Permission.VIEW_TEAM, Permission.STATUS_OWN, Permission.REVIEW, Permission.SCHEDULE_OWN,
            Permission.EDIT_OWN_TASK, Permission.MANAGE_THEME,
        ),
        Role.AGENT to setOf(Permission.STATUS_OWN, Permission.SCHEDULE_OWN, Permission.RESHUFFLE_OWN),
        Role.OBSERVER to setOf(Permission.VIEW_TEAM, Permission.MANAGE_THEME),
    )

    fun permissions(role: Role): Set<Permission> = table[role].orEmpty()

    fun has(member: Member, permission: Permission): Boolean = permission in permissions(member.role)

    private fun owns(member: Member, task: Task): Boolean = task.assigneeId == member.id

    /** Whether [viewer] may see the task's details (not just a "busy" block). */
    fun canSeeDetails(viewer: Member, task: Task): Boolean = when {
        viewer.role == Role.OWNER -> true
        owns(viewer, task) || task.reviewerId == viewer.id -> true
        task.visibility == Visibility.PRIVATE -> false
        else -> has(viewer, Permission.VIEW_TEAM)
    }

    fun canEdit(viewer: Member, task: Task): Boolean =
        has(viewer, Permission.EDIT_ANY_TASK) ||
            (has(viewer, Permission.EDIT_OWN_TASK) && (owns(viewer, task) || (task.assigneeId == null && viewer.role == Role.COLLABORATOR)))

    fun canDelete(viewer: Member, task: Task): Boolean =
        has(viewer, Permission.DELETE_ANY_TASK) || (has(viewer, Permission.DELETE_OWN_TASK) && owns(viewer, task))

    /** Manual scheduling (drag-and-drop). Pinning only shields a task from automation, not from people. */
    fun canSchedule(viewer: Member, task: Task): Boolean =
        has(viewer, Permission.SCHEDULE_ANY) || (has(viewer, Permission.SCHEDULE_OWN) && owns(viewer, task))

    fun canAssign(viewer: Member, task: Task): Boolean =
        has(viewer, Permission.ASSIGN_ANY) ||
            (viewer.role == Role.COLLABORATOR && (task.assigneeId == null || owns(viewer, task)))

    fun canChangeStatus(viewer: Member, task: Task, to: TaskStatus): Boolean {
        if (!StatusMachine.allowed(task.status, to)) return false
        if (has(viewer, Permission.STATUS_ANY)) return true
        val reviewing = task.status == TaskStatus.IN_REVIEW
        if (reviewing && has(viewer, Permission.REVIEW) && task.reviewerId == viewer.id) {
            return to == TaskStatus.DONE || to == TaskStatus.IN_PROGRESS
        }
        if (!has(viewer, Permission.STATUS_OWN) || !owns(viewer, task)) return false
        // Assignees may not approve their own work while it waits for someone else's review.
        if (reviewing) return false
        // Reopening closed work is reserved for those with STATUS_ANY.
        return !task.status.isClosed
    }

    fun canReshuffle(viewer: Member, onlyOwn: Boolean): Boolean =
        has(viewer, Permission.RESHUFFLE_ALL) || (onlyOwn && has(viewer, Permission.RESHUFFLE_OWN))
}

/** Allowed task status transitions. */
object StatusMachine {
    private val transitions: Map<TaskStatus, Set<TaskStatus>> = mapOf(
        TaskStatus.TODO to setOf(TaskStatus.IN_PROGRESS, TaskStatus.BLOCKED, TaskStatus.DONE, TaskStatus.IN_REVIEW, TaskStatus.SKIPPED, TaskStatus.CANCELLED),
        TaskStatus.IN_PROGRESS to setOf(TaskStatus.TODO, TaskStatus.IN_REVIEW, TaskStatus.DONE, TaskStatus.BLOCKED, TaskStatus.CANCELLED),
        TaskStatus.IN_REVIEW to setOf(TaskStatus.DONE, TaskStatus.IN_PROGRESS),
        TaskStatus.BLOCKED to setOf(TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED),
        TaskStatus.DONE to setOf(TaskStatus.TODO),
        TaskStatus.SKIPPED to setOf(TaskStatus.TODO),
        TaskStatus.CANCELLED to setOf(TaskStatus.TODO),
    )

    fun allowed(from: TaskStatus, to: TaskStatus): Boolean = from != to && to in transitions[from].orEmpty()

    fun next(from: TaskStatus): Set<TaskStatus> = transitions[from].orEmpty()

    /** The natural "advance" action for a card on the dispatch board. */
    fun primaryAdvance(task: Task, needsReview: Boolean): TaskStatus? = when (task.status) {
        TaskStatus.TODO -> TaskStatus.IN_PROGRESS
        TaskStatus.IN_PROGRESS -> if (needsReview) TaskStatus.IN_REVIEW else TaskStatus.DONE
        TaskStatus.IN_REVIEW -> TaskStatus.DONE
        TaskStatus.BLOCKED -> TaskStatus.TODO
        else -> null
    }
}
