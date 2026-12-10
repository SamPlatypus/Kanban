package java.time.temporal

import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime

/** A date or date-time the engine computes with (LocalDate, LocalDateTime). */
interface Temporal

/** Adjusts a date, e.g. "the Monday on or before". */
fun interface TemporalAdjuster {
    fun adjustInto(temporal: Temporal): Temporal
}

/** A field that can be read from a date: ChronoField or IsoFields. */
interface TemporalField

enum class ChronoField : TemporalField {
    DAY_OF_WEEK, DAY_OF_MONTH, DAY_OF_YEAR, MONTH_OF_YEAR, YEAR, EPOCH_DAY,
    HOUR_OF_DAY, MINUTE_OF_HOUR, SECOND_OF_MINUTE, MINUTE_OF_DAY,
}

/** ISO-8601 week numbering, by the JDK's rules: weeks start on Monday and week 1 holds the year's first Thursday. */
object IsoFields {
    val WEEK_OF_WEEK_BASED_YEAR: TemporalField = object : TemporalField {
        override fun toString(): String = "WeekOfWeekBasedYear"
    }
    val WEEK_BASED_YEAR: TemporalField = object : TemporalField {
        override fun toString(): String = "WeekBasedYear"
    }

    internal fun weekOfWeekBasedYear(date: LocalDate): Int {
        val dow0 = date.dayOfWeek.ordinal
        val doy0 = date.dayOfYear - 1
        val doyThu0 = doy0 + (3 - dow0)
        val alignedWeek = doyThu0 / 7
        val firstThuDoy0 = doyThu0 - alignedWeek * 7
        var firstMonDoy0 = firstThuDoy0 - 3
        if (firstMonDoy0 < -3) firstMonDoy0 += 7
        if (doy0 < firstMonDoy0) return weeksIn(weekBasedYear(date.withDayOfYear(1).minusDays(1)))
        var week = (doy0 - firstMonDoy0) / 7 + 1
        if (week == 53 && !(firstMonDoy0 == -3 || (firstMonDoy0 == -2 && date.isLeapYear()))) week = 1
        return week
    }

    internal fun weekBasedYear(date: LocalDate): Int {
        var year = date.year
        var doy = date.dayOfYear
        if (doy <= 3) {
            val dow = date.dayOfWeek.ordinal
            if (doy - dow < -2) year--
        } else if (doy >= 363) {
            val dow = date.dayOfWeek.ordinal
            doy = doy - 363 - (if (date.isLeapYear()) 1 else 0)
            if (doy - dow >= 0) year++
        }
        return year
    }

    private fun weeksIn(weekBasedYear: Int): Int {
        val jan1 = LocalDate.of(weekBasedYear, 1, 1)
        return if (jan1.dayOfWeek == DayOfWeek.THURSDAY || (jan1.dayOfWeek == DayOfWeek.WEDNESDAY && jan1.isLeapYear())) 53 else 52
    }
}

enum class ChronoUnit(private val nanos: Long, val isDateBased: Boolean) {
    NANOS(1, false),
    MICROS(1_000, false),
    MILLIS(1_000_000, false),
    SECONDS(1_000_000_000, false),
    MINUTES(60_000_000_000, false),
    HOURS(3_600_000_000_000, false),
    HALF_DAYS(43_200_000_000_000, false),
    DAYS(0, true),
    WEEKS(0, true),
    MONTHS(0, true),
    YEARS(0, true);

    val isTimeBased: Boolean get() = !isDateBased

    /** Whole units from [temporal1Inclusive] to [temporal2Exclusive], negative when the second is earlier. */
    fun between(temporal1Inclusive: Temporal, temporal2Exclusive: Temporal): Long = when {
        temporal1Inclusive is LocalDate && temporal2Exclusive is LocalDate -> dateUntil(temporal1Inclusive, temporal2Exclusive)
        temporal1Inclusive is LocalDateTime && temporal2Exclusive is LocalDateTime -> dateTimeUntil(temporal1Inclusive, temporal2Exclusive)
        temporal1Inclusive is LocalDateTime && temporal2Exclusive is LocalDate -> dateUntil(temporal1Inclusive.toLocalDate(), temporal2Exclusive)
        temporal1Inclusive is LocalDate && temporal2Exclusive is LocalDateTime -> dateUntil(temporal1Inclusive, temporal2Exclusive.toLocalDate())
        else -> throw DateTimeException("Unable to obtain the amount between $temporal1Inclusive and $temporal2Exclusive")
    }

    private fun dateUntil(start: LocalDate, end: LocalDate): Long {
        if (!isDateBased) throw DateTimeException("Unsupported unit: $this")
        return when (this) {
            DAYS -> end.toEpochDay() - start.toEpochDay()
            WEEKS -> (end.toEpochDay() - start.toEpochDay()) / 7
            MONTHS -> monthsUntil(start, end)
            else -> monthsUntil(start, end) / 12
        }
    }

    private fun monthsUntil(start: LocalDate, end: LocalDate): Long {
        val packed1 = (start.year * 12L + start.monthValue - 1) * 32L + start.dayOfMonth
        val packed2 = (end.year * 12L + end.monthValue - 1) * 32L + end.dayOfMonth
        return (packed2 - packed1) / 32
    }

    private fun dateTimeUntil(start: LocalDateTime, end: LocalDateTime): Long {
        if (isTimeBased) {
            var days = end.toLocalDate().toEpochDay() - start.toLocalDate().toEpochDay()
            var timePart = end.toLocalTime().toNanoOfDay() - start.toLocalTime().toNanoOfDay()
            if (days > 0) {
                days--
                timePart += NANOS_PER_DAY
            } else if (days < 0) {
                days++
                timePart -= NANOS_PER_DAY
            }
            return days * (NANOS_PER_DAY / nanos) + timePart / nanos
        }
        var endDate = end.toLocalDate()
        val startDate = start.toLocalDate()
        if (endDate.isAfter(startDate) && end.toLocalTime().isBefore(start.toLocalTime())) endDate = endDate.minusDays(1)
        else if (endDate.isBefore(startDate) && end.toLocalTime().isAfter(start.toLocalTime())) endDate = endDate.plusDays(1)
        return dateUntil(startDate, endDate)
    }

    private companion object {
        const val NANOS_PER_DAY = 86_400_000_000_000L
    }
}

/** The JDK's common date adjusters. */
object TemporalAdjusters {
    private fun adjuster(fn: (LocalDate) -> LocalDate) = TemporalAdjuster { t ->
        when (t) {
            is LocalDate -> fn(t)
            is LocalDateTime -> LocalDateTime.of(fn(t.toLocalDate()), t.toLocalTime())
            else -> throw DateTimeException("Unsupported temporal: $t")
        }
    }

    fun previousOrSame(dayOfWeek: DayOfWeek): TemporalAdjuster = adjuster { d ->
        val cal = d.dayOfWeek.value
        if (cal == dayOfWeek.value) d else {
            val diff = dayOfWeek.value - cal
            d.minusDays((if (diff >= 0) 7 - diff else -diff).toLong())
        }
    }

    fun previous(dayOfWeek: DayOfWeek): TemporalAdjuster = adjuster { d ->
        val diff = dayOfWeek.value - d.dayOfWeek.value
        d.minusDays((if (diff >= 0) 7 - diff else -diff).toLong())
    }

    fun nextOrSame(dayOfWeek: DayOfWeek): TemporalAdjuster = adjuster { d ->
        val cal = d.dayOfWeek.value
        if (cal == dayOfWeek.value) d else {
            val diff = cal - dayOfWeek.value
            d.plusDays((if (diff >= 0) 7 - diff else -diff).toLong())
        }
    }

    fun next(dayOfWeek: DayOfWeek): TemporalAdjuster = adjuster { d ->
        val diff = d.dayOfWeek.value - dayOfWeek.value
        d.plusDays((if (diff >= 0) 7 - diff else -diff).toLong())
    }

    fun dayOfWeekInMonth(ordinal: Int, dayOfWeek: DayOfWeek): TemporalAdjuster = adjuster { d ->
        val dow = dayOfWeek.value
        if (ordinal >= 0) {
            val first = d.withDayOfMonth(1)
            var diff = ((dow - first.dayOfWeek.value + 7) % 7).toLong()
            diff += (ordinal - 1L) * 7L
            first.plusDays(diff)
        } else {
            val last = d.withDayOfMonth(d.lengthOfMonth())
            var diff = (dow - last.dayOfWeek.value).toLong()
            diff = if (diff == 0L) 0 else if (diff > 0) diff - 7 else diff
            diff -= (-ordinal - 1L) * 7L
            last.plusDays(diff)
        }
    }

    fun firstInMonth(dayOfWeek: DayOfWeek): TemporalAdjuster = dayOfWeekInMonth(1, dayOfWeek)
    fun lastInMonth(dayOfWeek: DayOfWeek): TemporalAdjuster = dayOfWeekInMonth(-1, dayOfWeek)
    fun firstDayOfMonth(): TemporalAdjuster = adjuster { it.withDayOfMonth(1) }
    fun lastDayOfMonth(): TemporalAdjuster = adjuster { it.withDayOfMonth(it.lengthOfMonth()) }
    fun firstDayOfNextMonth(): TemporalAdjuster = adjuster { it.withDayOfMonth(1).plusMonths(1) }
    fun firstDayOfYear(): TemporalAdjuster = adjuster { LocalDate.of(it.year, 1, 1) }
    fun lastDayOfYear(): TemporalAdjuster = adjuster { LocalDate.of(it.year, 12, 31) }
    fun firstDayOfNextYear(): TemporalAdjuster = adjuster { LocalDate.of(it.year + 1, 1, 1) }
}

