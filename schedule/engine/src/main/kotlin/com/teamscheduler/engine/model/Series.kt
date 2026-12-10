package com.teamscheduler.engine.model

import com.teamscheduler.engine.time.LocalDateSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters

/**
 * Recurrence rules, all anchored on the series start date so that "every 2 weeks" means
 * every second week counted from the week the series began.
 */
@Serializable
sealed interface RecurrenceRule {
    val interval: Int

    /** True when [date] is an occurrence for a series anchored at [anchor] (ignores start/end bounds). */
    fun matches(date: LocalDate, anchor: LocalDate): Boolean

    fun describe(): String

    @Serializable
    @SerialName("daily")
    data class Daily(override val interval: Int = 1, val weekdaysOnly: Boolean = false) : RecurrenceRule {
        init {
            require(interval >= 1) { "interval must be >= 1" }
        }

        override fun matches(date: LocalDate, anchor: LocalDate): Boolean {
            val diff = ChronoUnit.DAYS.between(anchor, date)
            if (diff < 0 || diff % interval != 0L) return false
            return !weekdaysOnly || date.dayOfWeek.value <= 5
        }

        override fun describe(): String = buildString {
            append(if (interval == 1) "Every day" else "Every $interval days")
            if (weekdaysOnly) append(", weekdays only")
        }
    }

    @Serializable
    @SerialName("weekly")
    data class Weekly(override val interval: Int = 1, val days: Set<Int>) : RecurrenceRule {
        init {
            require(interval >= 1) { "interval must be >= 1" }
            require(days.isNotEmpty() && days.all { it in 1..7 }) { "weekly rule needs ISO days 1..7" }
        }

        override fun matches(date: LocalDate, anchor: LocalDate): Boolean {
            if (date.isBefore(anchor) || date.dayOfWeek.value !in days) return false
            val anchorWeek = anchor.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            val dateWeek = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            val weeks = ChronoUnit.WEEKS.between(anchorWeek, dateWeek)
            return weeks % interval == 0L
        }

        override fun describe(): String {
            val names = days.sorted().joinToString(", ") { DayOfWeek.of(it).name.take(3).lowercase().replaceFirstChar(Char::uppercase) }
            return (if (interval == 1) "Weekly on " else "Every $interval weeks on ") + names
        }
    }

    @Serializable
    @SerialName("monthly_day")
    data class MonthlyByDay(override val interval: Int = 1, val dayOfMonth: Int) : RecurrenceRule {
        init {
            require(interval >= 1) { "interval must be >= 1" }
            require(dayOfMonth in 1..31) { "dayOfMonth must be 1..31" }
        }

        override fun matches(date: LocalDate, anchor: LocalDate): Boolean {
            if (date.isBefore(anchor)) return false
            val months = monthIndex(date) - monthIndex(anchor)
            if (months % interval != 0) return false
            return date.dayOfMonth == minOf(dayOfMonth, date.lengthOfMonth())
        }

        override fun describe(): String =
            (if (interval == 1) "Monthly" else "Every $interval months") + " on day $dayOfMonth"
    }

    /** E.g. "second Tuesday" (ordinal 2) or "last Friday" (ordinal -1). */
    @Serializable
    @SerialName("monthly_weekday")
    data class MonthlyByWeekday(override val interval: Int = 1, val ordinal: Int, val dayOfWeek: Int) : RecurrenceRule {
        init {
            require(interval >= 1) { "interval must be >= 1" }
            require(ordinal in 1..4 || ordinal == -1) { "ordinal must be 1..4 or -1 (last)" }
            require(dayOfWeek in 1..7) { "dayOfWeek must be ISO 1..7" }
        }

        override fun matches(date: LocalDate, anchor: LocalDate): Boolean {
            if (date.isBefore(anchor) || date.dayOfWeek.value != dayOfWeek) return false
            val months = monthIndex(date) - monthIndex(anchor)
            if (months % interval != 0) return false
            val target = if (ordinal == -1) {
                date.with(TemporalAdjusters.lastInMonth(DayOfWeek.of(dayOfWeek)))
            } else {
                date.with(TemporalAdjusters.dayOfWeekInMonth(ordinal, DayOfWeek.of(dayOfWeek)))
            }
            return target == date
        }

        override fun describe(): String {
            val ord = when (ordinal) {
                1 -> "first"; 2 -> "second"; 3 -> "third"; 4 -> "fourth"; else -> "last"
            }
            val day = DayOfWeek.of(dayOfWeek).name.lowercase().replaceFirstChar(Char::uppercase)
            return (if (interval == 1) "Monthly" else "Every $interval months") + " on the $ord $day"
        }
    }
}

private fun monthIndex(date: LocalDate): Int = date.year * 12 + date.monthValue - 1

@Serializable
data class RecurringSeries(
    val id: SeriesId,
    val title: String,
    val notes: String = "",
    val priority: Priority = Priority.P2,
    val assigneeId: MemberId? = null,
    val reviewerId: MemberId? = null,
    val durationMinutes: Int = 30,
    /** Minute of day each occurrence starts at. */
    val startMinute: Int = 9 * 60,
    val rule: RecurrenceRule,
    @Serializable(with = LocalDateSerializer::class) val startDate: LocalDate,
    @Serializable(with = LocalDateSerializer::class) val endDate: LocalDate? = null,
    val maxOccurrences: Int? = null,
    val autoComplete: AutoCompletePolicy = AutoCompletePolicy.MANUAL,
    val resources: Set<String> = emptySet(),
    val requiredSkills: Set<String> = emptySet(),
    val assigneeConstraint: AssigneeConstraint = AssigneeConstraint.ANY,
    val visibility: Visibility = Visibility.TEAM,
    /** Occurrence dates that were deleted or skipped and must not be re-created. */
    val skippedDates: Set<@Serializable(with = LocalDateSerializer::class) LocalDate> = emptySet(),
    val paused: Boolean = false,
    /** When set, each instance is due this many minutes after its slot ends. */
    val dueOffsetMinutes: Int? = null,
) {
    init {
        require(startMinute in 0 until 1440) { "startMinute outside day" }
        require(durationMinutes > 0) { "duration must be positive" }
        require(maxOccurrences == null || maxOccurrences > 0) { "maxOccurrences must be positive" }
    }
}
