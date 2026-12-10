package com.teamscheduler.app.ui.components

import com.teamscheduler.engine.time.MinuteRange
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import com.teamscheduler.engine.time.formatMinuteOfDay
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/** Display formatting shared by every screen (locale-aware day and month names, 24h times). */
object Fmt {
    private val locale: Locale get() = Locale.getDefault()

    fun weekday(date: LocalDate): String = date.dayOfWeek.getDisplayName(TextStyle.SHORT, locale)

    fun month(date: LocalDate): String = date.month.getDisplayName(TextStyle.SHORT, locale)

    /** "Mon 7" */
    fun dayShort(date: LocalDate): String = "${weekday(date)} ${date.dayOfMonth}"

    /** "Mon, Dec 7" */
    fun date(date: LocalDate): String = "${weekday(date)}, ${month(date)} ${date.dayOfMonth}"

    /** "Dec 7 – 13, 2026" or "Dec 28 – Jan 3, 2027" */
    fun week(week: WeekWindow): String {
        val s = week.start
        val e = week.end
        return when {
            s.month == e.month -> "${month(s)} ${s.dayOfMonth} – ${e.dayOfMonth}, ${e.year}"
            s.year == e.year -> "${month(s)} ${s.dayOfMonth} – ${month(e)} ${e.dayOfMonth}, ${e.year}"
            else -> "${month(s)} ${s.dayOfMonth}, ${s.year} – ${month(e)} ${e.dayOfMonth}, ${e.year}"
        }
    }

    fun time(minuteOfDay: Int): String = formatMinuteOfDay(minuteOfDay)

    fun start(start: SlotStart): String = "${dayShort(start.date)} · ${time(start.minute)}"

    fun slot(slot: TimeSlot): String = "${dayShort(slot.date)} · ${time(slot.startMinute)}–${time(slot.endMinute)}"

    fun range(range: MinuteRange): String {
        val startDate = WallClock.dateOf(range.start)
        val startText = "${dayShort(startDate)} · ${time(WallClock.minuteOfDay(range.start))}"
        // The end is exclusive: a range ending at midnight still belongs to its start day ("–24:00").
        val lastDate = WallClock.dateOf(maxOf(range.start, range.end - 1))
        return if (lastDate == startDate) {
            "$startText–${time((range.end - WallClock.absMinute(startDate, 0)).toInt())}"
        } else {
            "$startText – ${dayShort(WallClock.dateOf(range.end))} ${time(WallClock.minuteOfDay(range.end))}"
        }
    }

    fun dateTime(dt: LocalDateTime): String = "${date(dt.toLocalDate())} ${time(dt.hour * 60 + dt.minute)}"

    private val isoDate: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE

    fun iso(date: LocalDate): String = isoDate.format(date)

    /** "today", "tomorrow", "in 3 days", "2 days ago" relative to [today]. */
    fun relativeDay(date: LocalDate, today: LocalDate): String {
        val diff = date.toEpochDay() - today.toEpochDay()
        return when {
            diff == 0L -> "today"
            diff == 1L -> "tomorrow"
            diff == -1L -> "yesterday"
            diff > 1 -> "in $diff days"
            else -> "${-diff} days ago"
        }
    }

    fun percent(value: Double): String = "${(value * 100).toInt()}%"

    fun hours(minutes: Int): String {
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h == 0 -> "${m}m"
            m == 0 -> "${h}h"
            else -> "${h}h ${m}m"
        }
    }

    fun csv(values: Collection<String>): String = values.sorted().joinToString(", ")

    fun parseCsv(text: String): Set<String> =
        text.split(',', ';').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
}
