package com.teamscheduler.engine.conflict

import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.time.MinuteRange

enum class Severity(val rank: Int, val label: String) {
    INFO(1, "Info"),
    WARNING(2, "Warning"),
    ERROR(3, "Conflict");

    companion object {
        fun max(a: Severity?, b: Severity?): Severity? = when {
            a == null -> b
            b == null -> a
            a.rank >= b.rank -> a
            else -> b
        }
    }
}

enum class ConflictType(val label: String, val defaultSeverity: Severity) {
    ASSIGNEE_OVERLAP("Double-booked", Severity.ERROR),
    AGENT_CAPACITY("Agent over capacity", Severity.ERROR),
    RESOURCE_CLASH("Resource clash", Severity.ERROR),
    DEPENDENCY_ORDER("Dependency order", Severity.ERROR),
    DEPENDENCY_CYCLE("Dependency cycle", Severity.ERROR),
    DEADLINE_MISS("Misses deadline", Severity.ERROR),
    OVERDUE("Overdue", Severity.WARNING),
    SLOT_PASSED("Slot passed", Severity.WARNING),
    OUTSIDE_AVAILABILITY("Outside hours", Severity.WARNING),
    DAILY_OVERLOAD("Over daily capacity", Severity.WARNING),
    SUPERVISION_GAP("No supervisor on shift", Severity.WARNING),
    ASSIGNEE_MISMATCH("Wrong kind of assignee", Severity.WARNING),
    INACTIVE_ASSIGNEE("Inactive assignee", Severity.WARNING),
    SKILL_GAP("Missing skills", Severity.INFO),
    UNASSIGNED("Scheduled without assignee", Severity.INFO),
}

data class Conflict(
    val type: ConflictType,
    val severity: Severity,
    val taskIds: List<TaskId>,
    val memberIds: List<MemberId>,
    val range: MinuteRange?,
    val title: String,
    val detail: String,
    val resource: String? = null,
    /** True when the clash spans both AI agents and people. */
    val crossKind: Boolean = false,
) {
    /** Stable identity so the UI can keep selection and dismissals across recomputations. */
    val id: String = buildString {
        append(type.name)
        append(':')
        append(taskIds.sorted().joinToString(","))
        resource?.let { append(':').append(it) }
        range?.let { append('@').append(it.start) }
    }

    fun involves(taskId: TaskId): Boolean = taskId in taskIds
}

/** Fast lookups over a set of detected conflicts. */
class ConflictIndex(val conflicts: List<Conflict>) {
    val byTask: Map<TaskId, List<Conflict>> = buildMap<TaskId, MutableList<Conflict>> {
        for (c in conflicts) for (t in c.taskIds) getOrPut(t) { mutableListOf() }.add(c)
    }

    val byMember: Map<MemberId, List<Conflict>> = buildMap<MemberId, MutableList<Conflict>> {
        for (c in conflicts) for (m in c.memberIds) getOrPut(m) { mutableListOf() }.add(c)
    }

    fun forTask(id: TaskId): List<Conflict> = byTask[id].orEmpty()
    fun forMember(id: MemberId): List<Conflict> = byMember[id].orEmpty()

    fun severityOf(id: TaskId): Severity? = byTask[id]?.maxByOrNull { it.severity.rank }?.severity

    fun count(severity: Severity): Int = conflicts.count { it.severity == severity }

    val errorCount: Int get() = count(Severity.ERROR)
    val warningCount: Int get() = count(Severity.WARNING)
    val infoCount: Int get() = count(Severity.INFO)

    val conflictedTaskIds: Set<TaskId> get() = byTask.filterValues { list -> list.any { it.severity == Severity.ERROR } }.keys

    companion object {
        val EMPTY = ConflictIndex(emptyList())
    }
}
