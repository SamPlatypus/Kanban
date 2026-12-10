// Browser (Kotlin/Wasm) version of the parts of java.time that Team Scheduler uses.
//
// The engine and the screens import java.time.*, exactly as in the Android app. On the JVM those
// imports resolve to the JDK; in the browser they resolve to these classes, which follow the JDK's
// rules (ISO-8601 proleptic Gregorian calendar, no time zones). The engine's own test suite runs
// against them in :app:wasmJsNodeTest, the same tests that run against the JDK in :engine:test.
package java.time

import java.time.format.TextStyle
import java.time.temporal.ChronoField
import java.time.temporal.IsoFields
import java.time.temporal.Temporal
import java.time.temporal.TemporalAdjuster
import java.time.temporal.TemporalField
import java.util.Locale

open class DateTimeException(message: String?, cause: Throwable? = null) : RuntimeException(message, cause)

internal fun floorDiv(a: Long, b: Long): Long {
    val q = a / b
    return if ((a % b != 0L) && ((a xor b) < 0)) q - 1 else q
}

internal fun floorMod(a: Long, b: Long): Long = a - floorDiv(a, b) * b

internal fun isLeap(year: Long): Boolean = (year and 3L) == 0L && (year % 100 != 0L || year % 400 == 0L)

internal fun check(field: String, value: Long, min: Long, max: Long) {
    if (value < min || value > max) throw DateTimeException("Invalid value for $field (valid values $min - $max): $value")
}

internal fun pad2(n: Int): String = if (n < 10) "0$n" else n.toString()

/** A date without a time or zone, e.g. 2026-12-10. */
class LocalDate private constructor(val year: Int, val monthValue: Int, val dayOfMonth: Int) : Temporal, Comparable<LocalDate> {

    val month: Month get() = Month.of(monthValue)

    val dayOfWeek: DayOfWeek get() = DayOfWeek.of(floorMod(toEpochDay() + 3, 7).toInt() + 1)

    val dayOfYear: Int get() = month.firstDayOfYear(isLeapYear()) + dayOfMonth - 1

    fun isLeapYear(): Boolean = isLeap(year.toLong())

    fun lengthOfMonth(): Int = month.length(isLeapYear())

    fun lengthOfYear(): Int = if (isLeapYear()) 366 else 365

    /** Days since 1970-01-01 (the JDK's algorithm). */
    fun toEpochDay(): Long {
        val y = year.toLong()
        val m = monthValue.toLong()
        var total = 365 * y
        total += if (y >= 0) (y + 3) / 4 - (y + 99) / 100 + (y + 399) / 400 else -(y / -4 - y / -100 + y / -400)
        total += (367 * m - 362) / 12
        total += dayOfMonth - 1
        if (m > 2) {
            total--
            if (!isLeapYear()) total--
        }
        return total - DAYS_0000_TO_1970
    }

    fun plusDays(days: Long): LocalDate = if (days == 0L) this else ofEpochDay(toEpochDay() + days)
    fun plusDays(days: Int): LocalDate = plusDays(days.toLong())
    fun minusDays(days: Long): LocalDate = plusDays(-days)
    fun minusDays(days: Int): LocalDate = plusDays(-days.toLong())
    fun plusWeeks(weeks: Long): LocalDate = plusDays(weeks * 7)
    fun plusWeeks(weeks: Int): LocalDate = plusWeeks(weeks.toLong())
    fun minusWeeks(weeks: Long): LocalDate = plusWeeks(-weeks)
    fun minusWeeks(weeks: Int): LocalDate = plusWeeks(-weeks.toLong())

    fun plusMonths(months: Long): LocalDate {
        if (months == 0L) return this
        val calc = year.toLong() * 12 + (monthValue - 1) + months
        val y = floorDiv(calc, 12)
        val m = floorMod(calc, 12).toInt() + 1
        return resolvePreviousValid(y.toInt(), m, dayOfMonth)
    }
    fun plusMonths(months: Int): LocalDate = plusMonths(months.toLong())
    fun minusMonths(months: Long): LocalDate = plusMonths(-months)
    fun minusMonths(months: Int): LocalDate = plusMonths(-months.toLong())
    fun plusYears(years: Long): LocalDate = if (years == 0L) this else resolvePreviousValid((year + years).toInt(), monthValue, dayOfMonth)
    fun plusYears(years: Int): LocalDate = plusYears(years.toLong())
    fun minusYears(years: Long): LocalDate = plusYears(-years)
    fun minusYears(years: Int): LocalDate = plusYears(-years.toLong())

    fun withDayOfMonth(day: Int): LocalDate = if (day == dayOfMonth) this else of(year, monthValue, day)
    fun withMonth(month: Int): LocalDate = if (month == monthValue) this else resolvePreviousValid(year, month.also { check("MonthOfYear", it.toLong(), 1, 12) }, dayOfMonth)
    fun withYear(year: Int): LocalDate = if (year == this.year) this else resolvePreviousValid(year, monthValue, dayOfMonth)
    fun withDayOfYear(dayOfYear: Int): LocalDate = ofYearDay(year, dayOfYear)

    fun with(adjuster: TemporalAdjuster): LocalDate = adjuster.adjustInto(this) as LocalDate

    fun get(field: TemporalField): Int = getLong(field).toInt()

    fun getLong(field: TemporalField): Long = when (field) {
        ChronoField.DAY_OF_WEEK -> dayOfWeek.value.toLong()
        ChronoField.DAY_OF_MONTH -> dayOfMonth.toLong()
        ChronoField.DAY_OF_YEAR -> dayOfYear.toLong()
        ChronoField.MONTH_OF_YEAR -> monthValue.toLong()
        ChronoField.YEAR -> year.toLong()
        ChronoField.EPOCH_DAY -> toEpochDay()
        IsoFields.WEEK_OF_WEEK_BASED_YEAR -> IsoFields.weekOfWeekBasedYear(this).toLong()
        IsoFields.WEEK_BASED_YEAR -> IsoFields.weekBasedYear(this).toLong()
        else -> throw DateTimeException("Unsupported field: $field")
    }

    fun atTime(hour: Int, minute: Int): LocalDateTime = LocalDateTime.of(this, LocalTime.of(hour, minute))
    fun atTime(hour: Int, minute: Int, second: Int): LocalDateTime = LocalDateTime.of(this, LocalTime.of(hour, minute, second))
    fun atTime(time: LocalTime): LocalDateTime = LocalDateTime.of(this, time)
    fun atStartOfDay(): LocalDateTime = LocalDateTime.of(this, LocalTime.MIDNIGHT)

    fun isBefore(other: LocalDate): Boolean = compareTo(other) < 0
    fun isAfter(other: LocalDate): Boolean = compareTo(other) > 0
    fun isEqual(other: LocalDate): Boolean = compareTo(other) == 0

    override fun compareTo(other: LocalDate): Int {
        var cmp = year - other.year
        if (cmp == 0) {
            cmp = monthValue - other.monthValue
            if (cmp == 0) cmp = dayOfMonth - other.dayOfMonth
        }
        return cmp
    }

    override fun equals(other: Any?): Boolean =
        this === other || (other is LocalDate && year == other.year && monthValue == other.monthValue && dayOfMonth == other.dayOfMonth)

    override fun hashCode(): Int = (year and -0x800) xor ((year shl 11) + (monthValue shl 6) + dayOfMonth)

    override fun toString(): String {
        val absYear = kotlin.math.abs(year)
        val y = when {
            absYear < 1000 -> (if (year < 0) "-" else "") + absYear.toString().padStart(4, '0')
            year > 9999 -> "+$year"
            else -> year.toString()
        }
        return "$y-${pad2(monthValue)}-${pad2(dayOfMonth)}"
    }

    companion object {
        private const val DAYS_0000_TO_1970 = 146097L * 5L - (30L * 365L + 7L)
        private const val DAYS_PER_CYCLE = 146097L

        val MIN: LocalDate = LocalDate(-999_999_999, 1, 1)
        val MAX: LocalDate = LocalDate(999_999_999, 12, 31)
        val EPOCH: LocalDate = LocalDate(1970, 1, 1)

        fun of(year: Int, month: Int, dayOfMonth: Int): LocalDate {
            check("Year", year.toLong(), -999_999_999, 999_999_999)
            check("MonthOfYear", month.toLong(), 1, 12)
            check("DayOfMonth", dayOfMonth.toLong(), 1, 31)
            if (dayOfMonth > 28) {
                val max = Month.of(month).length(isLeap(year.toLong()))
                if (dayOfMonth > max) {
                    throw DateTimeException(
                        if (dayOfMonth == 29) "Invalid date 'February 29' as '$year' is not a leap year"
                        else "Invalid date '${Month.of(month).name} $dayOfMonth'",
                    )
                }
            }
            return LocalDate(year, month, dayOfMonth)
        }

        fun of(year: Int, month: Month, dayOfMonth: Int): LocalDate = of(year, month.value, dayOfMonth)

        fun ofYearDay(year: Int, dayOfYear: Int): LocalDate {
            check("DayOfYear", dayOfYear.toLong(), 1, 366)
            val leap = isLeap(year.toLong())
            if (dayOfYear == 366 && !leap) throw DateTimeException("Invalid date 'DayOfYear 366' as '$year' is not a leap year")
            var moy = Month.of((dayOfYear - 1) / 31 + 1)
            val monthEnd = moy.firstDayOfYear(leap) + moy.length(leap) - 1
            if (dayOfYear > monthEnd) moy = moy.plus(1)
            val dom = dayOfYear - moy.firstDayOfYear(leap) + 1
            return LocalDate(year, moy.value, dom)
        }

        /** The JDK's epoch-day to date conversion. */
        fun ofEpochDay(epochDay: Long): LocalDate {
            var zeroDay = epochDay + DAYS_0000_TO_1970
            zeroDay -= 60
            var adjust = 0L
            if (zeroDay < 0) {
                val adjustCycles = (zeroDay + 1) / DAYS_PER_CYCLE - 1
                adjust = adjustCycles * 400
                zeroDay += -adjustCycles * DAYS_PER_CYCLE
            }
            var yearEst = (400 * zeroDay + 591) / DAYS_PER_CYCLE
            var doyEst = zeroDay - (365 * yearEst + yearEst / 4 - yearEst / 100 + yearEst / 400)
            if (doyEst < 0) {
                yearEst--
                doyEst = zeroDay - (365 * yearEst + yearEst / 4 - yearEst / 100 + yearEst / 400)
            }
            yearEst += adjust
            val marchDoy0 = doyEst.toInt()
            val marchMonth0 = (marchDoy0 * 5 + 2) / 153
            val month = (marchMonth0 + 2) % 12 + 1
            val dom = marchDoy0 - (marchMonth0 * 306 + 5) / 10 + 1
            yearEst += (marchMonth0 / 10).toLong()
            return LocalDate(yearEst.toInt(), month, dom)
        }

        fun now(): LocalDate = LocalDateTime.now().toLocalDate()

        /** ISO-8601 yyyy-MM-dd. */
        fun parse(text: CharSequence): LocalDate {
            val s = text.toString()
            val m = ISO_DATE.matchEntire(s) ?: throw java.time.format.DateTimeParseException("Text '$s' could not be parsed at index 0", s, 0)
            return try {
                of(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
            } catch (e: DateTimeException) {
                throw java.time.format.DateTimeParseException("Text '$s' could not be parsed: ${e.message}", s, 0, e)
            }
        }

        private fun resolvePreviousValid(year: Int, month: Int, day: Int): LocalDate {
            val max = Month.of(month).length(isLeap(year.toLong()))
            return of(year, month, minOf(day, max))
        }

        internal val ISO_DATE = Regex("""([+-]?\d{4,10})-(\d{2})-(\d{2})""")
    }
}

/** The days of the week, Monday (1) to Sunday (7), as in the JDK. */
enum class DayOfWeek {
    MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY;

    val value: Int get() = ordinal + 1

    fun plus(days: Long): DayOfWeek = entries[floorMod(ordinal + days, 7).toInt()]
    fun minus(days: Long): DayOfWeek = plus(-(days % 7))

    fun getDisplayName(style: TextStyle, locale: Locale): String = Names.weekday(value, style, locale)

    companion object {
        fun of(dayOfWeek: Int): DayOfWeek {
            if (dayOfWeek < 1 || dayOfWeek > 7) throw DateTimeException("Invalid value for DayOfWeek: $dayOfWeek")
            return entries[dayOfWeek - 1]
        }
    }
}

/** The months of the year, January (1) to December (12), as in the JDK. */
enum class Month {
    JANUARY, FEBRUARY, MARCH, APRIL, MAY, JUNE, JULY, AUGUST, SEPTEMBER, OCTOBER, NOVEMBER, DECEMBER;

    val value: Int get() = ordinal + 1

    fun plus(months: Long): Month = entries[floorMod(ordinal + months, 12).toInt()]
    fun minus(months: Long): Month = plus(-(months % 12))

    fun length(leapYear: Boolean): Int = when (this) {
        FEBRUARY -> if (leapYear) 29 else 28
        APRIL, JUNE, SEPTEMBER, NOVEMBER -> 30
        else -> 31
    }

    fun minLength(): Int = length(false)
    fun maxLength(): Int = length(true)

    fun firstDayOfYear(leapYear: Boolean): Int {
        val leap = if (leapYear) 1 else 0
        return when (this) {
            JANUARY -> 1
            FEBRUARY -> 32
            MARCH -> 60 + leap
            APRIL -> 91 + leap
            MAY -> 121 + leap
            JUNE -> 152 + leap
            JULY -> 182 + leap
            AUGUST -> 213 + leap
            SEPTEMBER -> 244 + leap
            OCTOBER -> 274 + leap
            NOVEMBER -> 305 + leap
            DECEMBER -> 335 + leap
        }
    }

    fun getDisplayName(style: TextStyle, locale: Locale): String = Names.month(value, style, locale)

    companion object {
        fun of(month: Int): Month {
            if (month < 1 || month > 12) throw DateTimeException("Invalid value for MonthOfYear: $month")
            return entries[month - 1]
        }
    }
}
