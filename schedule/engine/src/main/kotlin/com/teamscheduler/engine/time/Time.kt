package com.teamscheduler.engine.time

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.TemporalAdjusters

const val MINUTES_PER_DAY = 1440
const val MINUTES_PER_HOUR = 60

/**
 * The engine works in local wall-clock time with no zones: a solo studio plans in its own
 * local time, and every interval check reduces to integer "absolute minutes" since the epoch day.
 */
object WallClock {
    fun absMinute(date: LocalDate, minuteOfDay: Int): Long = date.toEpochDay() * MINUTES_PER_DAY + minuteOfDay

    fun absMinute(dateTime: LocalDateTime): Long =
        absMinute(dateTime.toLocalDate(), dateTime.hour * MINUTES_PER_HOUR + dateTime.minute)

    fun toDateTime(absMinute: Long): LocalDateTime {
        val day = Math.floorDiv(absMinute, MINUTES_PER_DAY.toLong())
        val minute = Math.floorMod(absMinute, MINUTES_PER_DAY.toLong()).toInt()
        return LocalDate.ofEpochDay(day).atTime(minute / MINUTES_PER_HOUR, minute % MINUTES_PER_HOUR)
    }

    fun dateOf(absMinute: Long): LocalDate = LocalDate.ofEpochDay(Math.floorDiv(absMinute, MINUTES_PER_DAY.toLong()))

    fun minuteOfDay(absMinute: Long): Int = Math.floorMod(absMinute, MINUTES_PER_DAY.toLong()).toInt()

    /** Rounds [absMinute] up to the next multiple of [step] minutes within the day grid. */
    fun ceilToStep(absMinute: Long, step: Int): Long {
        require(step > 0) { "step must be positive" }
        val rem = Math.floorMod(absMinute, step.toLong())
        return if (rem == 0L) absMinute else absMinute + (step - rem)
    }

    fun floorToStep(absMinute: Long, step: Int): Long {
        require(step > 0) { "step must be positive" }
        return absMinute - Math.floorMod(absMinute, step.toLong())
    }
}

/** Half-open interval [start, end) in absolute minutes. */
@Serializable
data class MinuteRange(val start: Long, val end: Long) {
    init {
        require(end >= start) { "range end ($end) before start ($start)" }
    }

    val length: Long get() = end - start
    val isEmpty: Boolean get() = end == start

    fun overlaps(other: MinuteRange): Boolean = start < other.end && other.start < end
    fun contains(minute: Long): Boolean = minute in start until end
    fun contains(other: MinuteRange): Boolean = other.start >= start && other.end <= end

    fun intersect(other: MinuteRange): MinuteRange? {
        val s = maxOf(start, other.start)
        val e = minOf(end, other.end)
        return if (s < e) MinuteRange(s, e) else null
    }

    fun union(other: MinuteRange): MinuteRange = MinuteRange(minOf(start, other.start), maxOf(end, other.end))

    val startDateTime: LocalDateTime get() = WallClock.toDateTime(start)
    val endDateTime: LocalDateTime get() = WallClock.toDateTime(end)
}

/** The start point of a scheduled task: a calendar date plus a minute of that day. */
@Serializable
data class SlotStart(
    @Serializable(with = LocalDateSerializer::class) val date: LocalDate,
    val minute: Int,
) : Comparable<SlotStart> {
    init {
        require(minute in 0 until MINUTES_PER_DAY) { "minute $minute outside 0..1439" }
    }

    val absMinute: Long get() = WallClock.absMinute(date, minute)

    override fun compareTo(other: SlotStart): Int = absMinute.compareTo(other.absMinute)

    companion object {
        fun of(absMinute: Long): SlotStart = SlotStart(WallClock.dateOf(absMinute), WallClock.minuteOfDay(absMinute))
        fun of(dateTime: LocalDateTime): SlotStart = of(WallClock.absMinute(dateTime))
    }
}

/** A concrete placement on the calendar. Never crosses midnight: the grid is a per-day grid. */
data class TimeSlot(
    val date: LocalDate,
    val startMinute: Int,
    val durationMinutes: Int,
) {
    init {
        require(startMinute in 0 until MINUTES_PER_DAY) { "startMinute $startMinute outside day" }
        require(durationMinutes > 0) { "duration must be positive" }
        require(startMinute + durationMinutes <= MINUTES_PER_DAY) { "slot crosses midnight" }
    }

    val endMinute: Int get() = startMinute + durationMinutes
    val startAbs: Long get() = WallClock.absMinute(date, startMinute)
    val endAbs: Long get() = startAbs + durationMinutes
    val range: MinuteRange get() = MinuteRange(startAbs, endAbs)
    val start: SlotStart get() = SlotStart(date, startMinute)

    fun overlaps(other: TimeSlot): Boolean = startAbs < other.endAbs && other.startAbs < endAbs

    companion object {
        /** Builds a slot, trimming the duration so it ends at midnight at the latest. */
        fun clamped(start: SlotStart, durationMinutes: Int): TimeSlot =
            TimeSlot(start.date, start.minute, durationMinutes.coerceIn(1, MINUTES_PER_DAY - start.minute))
    }
}

/** An inclusive range of calendar dates. */
data class DateRange(val start: LocalDate, val endInclusive: LocalDate) : Iterable<LocalDate> {
    init {
        require(!endInclusive.isBefore(start)) { "DateRange end before start" }
    }

    val days: Int get() = (endInclusive.toEpochDay() - start.toEpochDay() + 1).toInt()
    val minuteRange: MinuteRange
        get() = MinuteRange(WallClock.absMinute(start, 0), WallClock.absMinute(endInclusive.plusDays(1), 0))

    operator fun contains(date: LocalDate): Boolean = !date.isBefore(start) && !date.isAfter(endInclusive)

    override fun iterator(): Iterator<LocalDate> = object : Iterator<LocalDate> {
        private var next = start
        override fun hasNext(): Boolean = !next.isAfter(endInclusive)
        override fun next(): LocalDate {
            if (!hasNext()) throw NoSuchElementException()
            val current = next
            next = next.plusDays(1)
            return current
        }
    }
}

/** One calendar week, starting on the configured first day of week. */
data class WeekWindow(val start: LocalDate) {
    val days: List<LocalDate> = (0L until 7L).map { start.plusDays(it) }
    val end: LocalDate get() = start.plusDays(6)
    val dateRange: DateRange get() = DateRange(start, end)
    val minuteRange: MinuteRange get() = dateRange.minuteRange

    operator fun contains(date: LocalDate): Boolean = date in dateRange
    fun next(): WeekWindow = WeekWindow(start.plusWeeks(1))
    fun previous(): WeekWindow = WeekWindow(start.minusWeeks(1))
    fun indexOf(date: LocalDate): Int = (date.toEpochDay() - start.toEpochDay()).toInt().takeIf { it in 0..6 } ?: -1

    companion object {
        fun containing(date: LocalDate, firstDay: DayOfWeek = DayOfWeek.MONDAY): WeekWindow =
            WeekWindow(date.with(TemporalAdjusters.previousOrSame(firstDay)))
    }
}

fun formatMinuteOfDay(minute: Int): String {
    val m = minute.coerceIn(0, MINUTES_PER_DAY)
    return "%02d:%02d".format(m / 60, m % 60)
}

fun formatDuration(minutes: Long): String {
    val abs = kotlin.math.abs(minutes)
    val d = abs / MINUTES_PER_DAY
    val h = (abs % MINUTES_PER_DAY) / 60
    val m = abs % 60
    return buildString {
        if (d > 0) append("${d}d ")
        if (h > 0) append("${h}h ")
        if (m > 0 || (d == 0L && h == 0L)) append("${m}m")
    }.trim()
}

fun DayOfWeek.shortLabel(): String = name.take(3).lowercase().replaceFirstChar { it.uppercase() }

object LocalDateSerializer : KSerializer<LocalDate> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("LocalDate", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: LocalDate) = encoder.encodeString(value.toString())
    override fun deserialize(decoder: Decoder): LocalDate = LocalDate.parse(decoder.decodeString())
}

object LocalDateTimeSerializer : KSerializer<LocalDateTime> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("LocalDateTime", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: LocalDateTime) = encoder.encodeString(value.withSecond(0).withNano(0).toString())
    override fun deserialize(decoder: Decoder): LocalDateTime = LocalDateTime.parse(decoder.decodeString())
}
