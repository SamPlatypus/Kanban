package java.time

import java.time.temporal.ChronoField
import java.time.temporal.Temporal
import java.time.temporal.TemporalAdjuster
import java.time.temporal.TemporalField

/** A time of day without a date or zone, e.g. 09:30. */
class LocalTime private constructor(val hour: Int, val minute: Int, val second: Int, val nano: Int) : Comparable<LocalTime> {

    fun toSecondOfDay(): Int = hour * 3600 + minute * 60 + second
    fun toNanoOfDay(): Long = toSecondOfDay() * NANOS_PER_SECOND + nano

    fun withHour(hour: Int): LocalTime = of(hour, minute, second, nano)
    fun withMinute(minute: Int): LocalTime = of(hour, minute, second, nano)
    fun withSecond(second: Int): LocalTime = of(hour, minute, second, nano)
    fun withNano(nano: Int): LocalTime = of(hour, minute, second, nano)

    fun isBefore(other: LocalTime): Boolean = compareTo(other) < 0
    fun isAfter(other: LocalTime): Boolean = compareTo(other) > 0

    override fun compareTo(other: LocalTime): Int = toNanoOfDay().compareTo(other.toNanoOfDay())

    override fun equals(other: Any?): Boolean = this === other || (other is LocalTime && toNanoOfDay() == other.toNanoOfDay())

    override fun hashCode(): Int {
        val nod = toNanoOfDay()
        return (nod xor (nod ushr 32)).toInt()
    }

    /** HH:mm, HH:mm:ss, or with a fraction of 3, 6 or 9 digits, as the JDK prints it. */
    override fun toString(): String = buildString {
        append(pad2(hour)).append(':').append(pad2(minute))
        if (second > 0 || nano > 0) {
            append(':').append(pad2(second))
            if (nano > 0) {
                when {
                    nano % 1_000_000 == 0 -> append('.').append((nano / 1_000_000 + 1000).toString().substring(1))
                    nano % 1000 == 0 -> append('.').append((nano / 1000 + 1_000_000).toString().substring(1))
                    else -> append('.').append((nano + 1_000_000_000).toString().substring(1))
                }
            }
        }
    }

    companion object {
        internal const val NANOS_PER_SECOND = 1_000_000_000L
        internal const val SECONDS_PER_DAY = 86_400L

        val MIDNIGHT: LocalTime = LocalTime(0, 0, 0, 0)
        val MIN: LocalTime = MIDNIGHT
        val NOON: LocalTime = LocalTime(12, 0, 0, 0)
        val MAX: LocalTime = LocalTime(23, 59, 59, 999_999_999)

        fun of(hour: Int, minute: Int): LocalTime = of(hour, minute, 0, 0)
        fun of(hour: Int, minute: Int, second: Int): LocalTime = of(hour, minute, second, 0)
        fun of(hour: Int, minute: Int, second: Int, nanoOfSecond: Int): LocalTime {
            check("HourOfDay", hour.toLong(), 0, 23)
            check("MinuteOfHour", minute.toLong(), 0, 59)
            check("SecondOfMinute", second.toLong(), 0, 59)
            check("NanoOfSecond", nanoOfSecond.toLong(), 0, 999_999_999)
            return LocalTime(hour, minute, second, nanoOfSecond)
        }

        fun ofSecondOfDay(secondOfDay: Long): LocalTime {
            check("SecondOfDay", secondOfDay, 0, SECONDS_PER_DAY - 1)
            return LocalTime((secondOfDay / 3600).toInt(), ((secondOfDay / 60) % 60).toInt(), (secondOfDay % 60).toInt(), 0)
        }

        fun ofNanoOfDay(nanoOfDay: Long): LocalTime {
            check("NanoOfDay", nanoOfDay, 0, SECONDS_PER_DAY * NANOS_PER_SECOND - 1)
            val sod = nanoOfDay / NANOS_PER_SECOND
            return LocalTime((sod / 3600).toInt(), ((sod / 60) % 60).toInt(), (sod % 60).toInt(), (nanoOfDay % NANOS_PER_SECOND).toInt())
        }

        fun now(): LocalTime = LocalDateTime.now().toLocalTime()

        fun parse(text: CharSequence): LocalTime {
            val s = text.toString()
            val m = ISO_TIME.matchEntire(s) ?: throw java.time.format.DateTimeParseException("Text '$s' could not be parsed at index 0", s, 0)
            return try {
                parseParts(m.groupValues[1], m.groupValues[2], m.groupValues[3], m.groupValues[4])
            } catch (e: DateTimeException) {
                throw java.time.format.DateTimeParseException("Text '$s' could not be parsed: ${e.message}", s, 0, e)
            }
        }

        internal fun parseParts(h: String, m: String, s: String, fraction: String): LocalTime {
            val nanos = if (fraction.isEmpty()) 0 else fraction.padEnd(9, '0').toInt()
            return of(h.toInt(), m.toInt(), if (s.isEmpty()) 0 else s.toInt(), nanos)
        }

        internal const val TIME_PATTERN = """(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?"""
        private val ISO_TIME = Regex(TIME_PATTERN)
    }
}

/** A date and time without a zone, e.g. 2026-12-10T09:30. */
class LocalDateTime private constructor(private val date: LocalDate, private val time: LocalTime) : Temporal, Comparable<LocalDateTime> {

    val year: Int get() = date.year
    val monthValue: Int get() = date.monthValue
    val month: Month get() = date.month
    val dayOfMonth: Int get() = date.dayOfMonth
    val dayOfYear: Int get() = date.dayOfYear
    val dayOfWeek: DayOfWeek get() = date.dayOfWeek
    val hour: Int get() = time.hour
    val minute: Int get() = time.minute
    val second: Int get() = time.second
    val nano: Int get() = time.nano

    fun toLocalDate(): LocalDate = date
    fun toLocalTime(): LocalTime = time

    fun plusDays(days: Long): LocalDateTime = with(date.plusDays(days), time)
    fun plusDays(days: Int): LocalDateTime = plusDays(days.toLong())
    fun minusDays(days: Long): LocalDateTime = plusDays(-days)
    fun minusDays(days: Int): LocalDateTime = plusDays(-days.toLong())
    fun plusWeeks(weeks: Long): LocalDateTime = with(date.plusWeeks(weeks), time)
    fun plusWeeks(weeks: Int): LocalDateTime = plusWeeks(weeks.toLong())
    fun minusWeeks(weeks: Long): LocalDateTime = plusWeeks(-weeks)
    fun minusWeeks(weeks: Int): LocalDateTime = plusWeeks(-weeks.toLong())
    fun plusMonths(months: Long): LocalDateTime = with(date.plusMonths(months), time)
    fun plusMonths(months: Int): LocalDateTime = plusMonths(months.toLong())
    fun minusMonths(months: Long): LocalDateTime = plusMonths(-months)
    fun minusMonths(months: Int): LocalDateTime = plusMonths(-months.toLong())
    fun plusYears(years: Long): LocalDateTime = with(date.plusYears(years), time)
    fun plusYears(years: Int): LocalDateTime = plusYears(years.toLong())
    fun minusYears(years: Long): LocalDateTime = plusYears(-years)
    fun minusYears(years: Int): LocalDateTime = plusYears(-years.toLong())

    fun plusHours(hours: Long): LocalDateTime = plusSeconds(hours * 3600)
    fun plusHours(hours: Int): LocalDateTime = plusHours(hours.toLong())
    fun minusHours(hours: Long): LocalDateTime = plusHours(-hours)
    fun minusHours(hours: Int): LocalDateTime = plusHours(-hours.toLong())
    fun plusMinutes(minutes: Long): LocalDateTime = plusSeconds(minutes * 60)
    fun plusMinutes(minutes: Int): LocalDateTime = plusMinutes(minutes.toLong())
    fun minusMinutes(minutes: Long): LocalDateTime = plusMinutes(-minutes)
    fun minusMinutes(minutes: Int): LocalDateTime = plusMinutes(-minutes.toLong())

    fun plusSeconds(seconds: Long): LocalDateTime {
        if (seconds == 0L) return this
        val total = time.toSecondOfDay() + seconds
        val days = floorDiv(total, LocalTime.SECONDS_PER_DAY)
        val sod = floorMod(total, LocalTime.SECONDS_PER_DAY)
        return with(date.plusDays(days), LocalTime.of((sod / 3600).toInt(), ((sod / 60) % 60).toInt(), (sod % 60).toInt(), time.nano))
    }
    fun plusSeconds(seconds: Int): LocalDateTime = plusSeconds(seconds.toLong())
    fun minusSeconds(seconds: Long): LocalDateTime = plusSeconds(-seconds)
    fun minusSeconds(seconds: Int): LocalDateTime = plusSeconds(-seconds.toLong())

    fun withHour(hour: Int): LocalDateTime = with(date, time.withHour(hour))
    fun withMinute(minute: Int): LocalDateTime = with(date, time.withMinute(minute))
    fun withSecond(second: Int): LocalDateTime = with(date, time.withSecond(second))
    fun withNano(nano: Int): LocalDateTime = with(date, time.withNano(nano))
    fun withDayOfMonth(day: Int): LocalDateTime = with(date.withDayOfMonth(day), time)

    fun with(adjuster: TemporalAdjuster): LocalDateTime = with(adjuster.adjustInto(date) as LocalDate, time)

    fun get(field: TemporalField): Int = getLong(field).toInt()

    fun getLong(field: TemporalField): Long = when (field) {
        ChronoField.HOUR_OF_DAY -> hour.toLong()
        ChronoField.MINUTE_OF_HOUR -> minute.toLong()
        ChronoField.SECOND_OF_MINUTE -> second.toLong()
        ChronoField.MINUTE_OF_DAY -> (hour * 60 + minute).toLong()
        else -> date.getLong(field)
    }

    fun isBefore(other: LocalDateTime): Boolean = compareTo(other) < 0
    fun isAfter(other: LocalDateTime): Boolean = compareTo(other) > 0
    fun isEqual(other: LocalDateTime): Boolean = compareTo(other) == 0

    override fun compareTo(other: LocalDateTime): Int {
        val cmp = date.compareTo(other.date)
        return if (cmp != 0) cmp else time.compareTo(other.time)
    }

    override fun equals(other: Any?): Boolean = this === other || (other is LocalDateTime && date == other.date && time == other.time)

    override fun hashCode(): Int = date.hashCode() xor time.hashCode()

    override fun toString(): String = "${date}T$time"

    private fun with(newDate: LocalDate, newTime: LocalTime): LocalDateTime =
        if (newDate == date && newTime == time) this else LocalDateTime(newDate, newTime)

    companion object {
        val MIN: LocalDateTime = LocalDateTime(LocalDate.MIN, LocalTime.MIN)
        val MAX: LocalDateTime = LocalDateTime(LocalDate.MAX, LocalTime.MAX)

        fun of(date: LocalDate, time: LocalTime): LocalDateTime = LocalDateTime(date, time)
        fun of(year: Int, month: Int, dayOfMonth: Int, hour: Int, minute: Int): LocalDateTime =
            LocalDateTime(LocalDate.of(year, month, dayOfMonth), LocalTime.of(hour, minute))
        fun of(year: Int, month: Int, dayOfMonth: Int, hour: Int, minute: Int, second: Int): LocalDateTime =
            LocalDateTime(LocalDate.of(year, month, dayOfMonth), LocalTime.of(hour, minute, second))
        fun of(year: Int, month: Int, dayOfMonth: Int, hour: Int, minute: Int, second: Int, nanoOfSecond: Int): LocalDateTime =
            LocalDateTime(LocalDate.of(year, month, dayOfMonth), LocalTime.of(hour, minute, second, nanoOfSecond))
        fun of(year: Int, month: Month, dayOfMonth: Int, hour: Int, minute: Int): LocalDateTime = of(year, month.value, dayOfMonth, hour, minute)

        fun ofEpochSecond(epochSecond: Long, nanoOfSecond: Int, offsetSeconds: Int): LocalDateTime {
            val local = epochSecond + offsetSeconds
            val day = floorDiv(local, LocalTime.SECONDS_PER_DAY)
            val sod = floorMod(local, LocalTime.SECONDS_PER_DAY)
            return LocalDateTime(LocalDate.ofEpochDay(day), LocalTime.ofNanoOfDay(sod * LocalTime.NANOS_PER_SECOND + nanoOfSecond))
        }

        /** The browser's clock, in the browser's time zone (what the JDK's system default zone gives on a phone). */
        fun now(): LocalDateTime {
            val millis = Clock.currentMillis()
            val offsetMinutes = Clock.zoneOffsetMinutes(millis)
            val ms = millis.toLong()
            return ofEpochSecond(floorDiv(ms, 1000), (floorMod(ms, 1000) * 1_000_000).toInt(), offsetMinutes * 60)
        }

        /** ISO-8601 yyyy-MM-ddTHH:mm[:ss[.fraction]]. */
        fun parse(text: CharSequence): LocalDateTime {
            val s = text.toString()
            val m = ISO_DATE_TIME.matchEntire(s) ?: throw java.time.format.DateTimeParseException("Text '$s' could not be parsed at index 0", s, 0)
            return try {
                val g = m.groupValues
                LocalDateTime(LocalDate.of(g[1].toInt(), g[2].toInt(), g[3].toInt()), LocalTime.parseParts(g[4], g[5], g[6], g[7]))
            } catch (e: DateTimeException) {
                throw java.time.format.DateTimeParseException("Text '$s' could not be parsed: ${e.message}", s, 0, e)
            }
        }

        private val ISO_DATE_TIME = Regex("""([+-]?\d{4,10})-(\d{2})-(\d{2})T${LocalTime.TIME_PATTERN}""")
    }
}

/** The JavaScript clock behind now(). */
internal object Clock {
    fun currentMillis(): Double = jsNow()

    /** Minutes to add to UTC for local time at [millis] (JavaScript's getTimezoneOffset, negated). */
    fun zoneOffsetMinutes(millis: Double): Int = -jsTimezoneOffset(millis)
}

private fun jsNow(): Double = js("Date.now()")

private fun jsTimezoneOffset(millis: Double): Int = js("new Date(millis).getTimezoneOffset()")
