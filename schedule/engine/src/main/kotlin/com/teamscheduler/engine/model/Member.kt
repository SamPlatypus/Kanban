package com.teamscheduler.engine.model

import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.formatMinuteOfDay
import kotlinx.serialization.Serializable
import java.time.DayOfWeek

@Serializable
enum class MemberKind(val label: String) {
    HUMAN("Person"),
    AI_AGENT("AI agent"),
}

/**
 * Roles drive both what a member can do and what they see. The device owner can "view as" any
 * member, which turns the app into that member's lens: an agent's queue, a reviewer's inbox, etc.
 */
@Serializable
enum class Role(val label: String, val description: String) {
    OWNER("Owner", "Runs the studio: sees and edits everything."),
    COLLABORATOR("Collaborator", "Sees team work, edits and schedules their own tasks."),
    REVIEWER("Reviewer", "Sees team work, approves or returns tasks in review."),
    AGENT("AI agent", "Sees its own queue plus linked tasks; reports progress."),
    OBSERVER("Observer", "Read-only view of team work."),
}

/** A working window inside one day, [startMinute, endMinute). */
@Serializable
data class WorkWindow(val startMinute: Int, val endMinute: Int) {
    init {
        require(startMinute in 0 until MINUTES_PER_DAY) { "window start outside day" }
        require(endMinute in (startMinute + 1)..MINUTES_PER_DAY) { "window end must follow start" }
    }

    val minutes: Int get() = endMinute - startMinute
    fun covers(start: Int, end: Int): Boolean = start >= startMinute && end <= endMinute
    override fun toString(): String = "${formatMinuteOfDay(startMinute)}–${formatMinuteOfDay(endMinute)}"
}

/**
 * Weekly availability keyed by ISO day-of-week number (1 = Monday .. 7 = Sunday).
 * Windows on a day are kept sorted and non-overlapping.
 */
@Serializable
data class Availability(val days: Map<Int, List<WorkWindow>> = emptyMap()) {

    fun windowsOn(day: DayOfWeek): List<WorkWindow> = days[day.value].orEmpty()

    fun covers(slot: TimeSlot): Boolean =
        windowsOn(slot.date.dayOfWeek).any { it.covers(slot.startMinute, slot.endMinute) }

    fun minutesOn(day: DayOfWeek): Int = windowsOn(day).sumOf { it.minutes }

    fun weeklyMinutes(): Int = DayOfWeek.entries.sumOf { minutesOn(it) }

    fun with(day: DayOfWeek, windows: List<WorkWindow>): Availability =
        copy(days = days + (day.value to normalize(windows)))

    fun normalized(): Availability = Availability(days.mapValues { normalize(it.value) }.filterValues { it.isNotEmpty() })

    companion object {
        fun every(days: Collection<DayOfWeek>, startMinute: Int, endMinute: Int): Availability =
            Availability(days.associate { it.value to listOf(WorkWindow(startMinute, endMinute)) })

        fun weekdays(startMinute: Int, endMinute: Int): Availability =
            every(DayOfWeek.entries.filter { it.value <= 5 }, startMinute, endMinute)

        fun allWeek(startMinute: Int, endMinute: Int): Availability = every(DayOfWeek.entries, startMinute, endMinute)

        /** Merges overlapping or touching windows and sorts them. */
        fun normalize(windows: List<WorkWindow>): List<WorkWindow> {
            if (windows.isEmpty()) return emptyList()
            val sorted = windows.sortedBy { it.startMinute }
            val merged = ArrayList<WorkWindow>()
            var current = sorted.first()
            for (w in sorted.drop(1)) {
                current = if (w.startMinute <= current.endMinute) {
                    WorkWindow(current.startMinute, maxOf(current.endMinute, w.endMinute))
                } else {
                    merged += current
                    w
                }
            }
            merged += current
            return merged
        }
    }
}

@Serializable
data class AgentProfile(
    /** Free-text description of the agent's engine or toolchain. */
    val engine: String = "",
    /** The human who babysits this agent and receives its work for review by default. */
    val supervisorId: MemberId? = null,
    /** When true a supervisor must be on shift for every slot this agent runs. */
    val requiresSupervision: Boolean = false,
    /** When true, finishing a task routes it to review instead of straight to done. */
    val requiresReview: Boolean = true,
)

@Serializable
data class Member(
    val id: MemberId,
    val name: String,
    val kind: MemberKind,
    val role: Role,
    val skills: Set<String> = emptySet(),
    val availability: Availability = Availability.weekdays(9 * 60, 17 * 60),
    /** How many tasks this member can run at once. People are always 1; agents may run in parallel. */
    val maxConcurrent: Int = 1,
    /** Upper bound on scheduled work per day, in minutes (summed across parallel tasks for agents). */
    val dailyCapacityMinutes: Int = 8 * 60,
    val colorIndex: Int = 0,
    val active: Boolean = true,
    val agent: AgentProfile? = null,
) {
    val isAgent: Boolean get() = kind == MemberKind.AI_AGENT
    val concurrencyLimit: Int get() = if (isAgent) maxConcurrent.coerceAtLeast(1) else 1

    val initials: String
        get() {
            val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            return when {
                parts.isEmpty() -> "?"
                parts.size == 1 -> parts[0].take(2).uppercase()
                else -> (parts[0].take(1) + parts[1].take(1)).uppercase()
            }
        }

    fun hasSkills(required: Set<String>): Boolean = normalizedSkills().containsAll(required.map { it.lowercase().trim() })

    fun normalizedSkills(): Set<String> = skills.map { it.lowercase().trim() }.toSet()
}
