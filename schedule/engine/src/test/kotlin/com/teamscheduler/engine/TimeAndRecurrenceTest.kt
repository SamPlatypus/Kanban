package com.teamscheduler.engine

import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.recurrence.RecurrenceExpander
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.MinuteRange
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import com.teamscheduler.engine.time.formatDuration
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TimeTest {
    @Test
    fun `absolute minutes round trip`() {
        val dt = LocalDateTime.of(2026, 12, 10, 13, 45)
        val abs = WallClock.absMinute(dt)
        assertEquals(dt, WallClock.toDateTime(abs))
        assertEquals(13 * 60 + 45, WallClock.minuteOfDay(abs))
        assertEquals(dt.toLocalDate(), WallClock.dateOf(abs))
    }

    @Test
    fun `ceil and floor to step`() {
        val base = WallClock.absMinute(LocalDate.of(2026, 1, 1), 0)
        assertEquals(base + 30, WallClock.ceilToStep(base + 7, 30))
        assertEquals(base + 30, WallClock.ceilToStep(base + 30, 30))
        assertEquals(base, WallClock.floorToStep(base + 29, 30))
    }

    @Test
    fun `ranges are half open`() {
        val a = MinuteRange(0, 60)
        val b = MinuteRange(60, 120)
        assertFalse(a.overlaps(b))
        assertTrue(a.overlaps(MinuteRange(59, 61)))
        assertEquals(MinuteRange(30, 60), a.intersect(MinuteRange(30, 90)))
        assertNull(a.intersect(b))
        assertEquals(MinuteRange(0, 120), a.union(b))
    }

    @Test
    fun `slots never cross midnight`() {
        assertThrows<IllegalArgumentException> { TimeSlot(Fx.MONDAY, 23 * 60, 90) }
        val clamped = TimeSlot.clamped(SlotStart(Fx.MONDAY, 23 * 60), 90)
        assertEquals(60, clamped.durationMinutes)
    }

    @Test
    fun `week window anchors to first day`() {
        val thursday = LocalDate.of(2026, 12, 10)
        assertEquals(Fx.MONDAY, WeekWindow.containing(thursday).start)
        assertEquals(LocalDate.of(2026, 12, 6), WeekWindow.containing(thursday, DayOfWeek.SUNDAY).start)
        assertEquals(3, WeekWindow(Fx.MONDAY).indexOf(thursday))
        assertEquals(-1, WeekWindow(Fx.MONDAY).indexOf(thursday.plusDays(7)))
        assertEquals(7, DateRange(Fx.MONDAY, Fx.MONDAY.plusDays(6)).toList().size)
    }

    @Test
    fun `durations format compactly`() {
        assertEquals("1h 30m", formatDuration(90))
        assertEquals("0m", formatDuration(0))
        assertEquals("1d 2h", formatDuration(26 * 60))
    }
}

class RecurrenceTest {
    private fun series(rule: RecurrenceRule, start: LocalDate = Fx.MONDAY, max: Int? = null, end: LocalDate? = null, skipped: Set<LocalDate> = emptySet()) =
        RecurringSeries(SeriesId("s"), "S", rule = rule, startDate = start, maxOccurrences = max, endDate = end, skippedDates = skipped)

    @Test
    fun `daily weekdays only skips weekends`() {
        val s = series(RecurrenceRule.Daily(weekdaysOnly = true))
        val dates = RecurrenceExpander.occurrences(s, Fx.MONDAY, Fx.MONDAY.plusDays(13))
        assertEquals(10, dates.size)
        assertTrue(dates.none { it.dayOfWeek.value > 5 })
    }

    @Test
    fun `every third day anchored on the start date`() {
        val s = series(RecurrenceRule.Daily(interval = 3))
        val dates = RecurrenceExpander.occurrences(s, Fx.MONDAY.plusDays(1), Fx.MONDAY.plusDays(10))
        assertEquals(listOf(3L, 6L, 9L).map { Fx.MONDAY.plusDays(it) }, dates)
    }

    @Test
    fun `biweekly on two days`() {
        val s = series(RecurrenceRule.Weekly(interval = 2, days = setOf(2, 4)), start = Fx.MONDAY.plusDays(2))
        val dates = RecurrenceExpander.occurrences(s, Fx.MONDAY, Fx.MONDAY.plusDays(27))
        // Week 0: Thu only (Tue is before the start). Week 1: none. Week 2: Tue + Thu. Week 3: none.
        assertEquals(listOf(3L, 15L, 17L).map { Fx.MONDAY.plusDays(it) }, dates)
    }

    @Test
    fun `monthly day 31 clamps to short months`() {
        val s = series(RecurrenceRule.MonthlyByDay(dayOfMonth = 31), start = LocalDate.of(2027, 1, 1))
        val dates = RecurrenceExpander.occurrences(s, LocalDate.of(2027, 1, 1), LocalDate.of(2027, 4, 30))
        assertEquals(
            listOf(LocalDate.of(2027, 1, 31), LocalDate.of(2027, 2, 28), LocalDate.of(2027, 3, 31), LocalDate.of(2027, 4, 30)),
            dates,
        )
    }

    @Test
    fun `last friday of the month`() {
        val s = series(RecurrenceRule.MonthlyByWeekday(ordinal = -1, dayOfWeek = 5), start = LocalDate.of(2026, 12, 1))
        val dates = RecurrenceExpander.occurrences(s, LocalDate.of(2026, 12, 1), LocalDate.of(2027, 2, 28))
        assertEquals(listOf(LocalDate.of(2026, 12, 25), LocalDate.of(2027, 1, 29), LocalDate.of(2027, 2, 26)), dates)
    }

    @Test
    fun `second tuesday every other month`() {
        val s = series(RecurrenceRule.MonthlyByWeekday(interval = 2, ordinal = 2, dayOfWeek = 2), start = LocalDate.of(2027, 1, 1))
        val dates = RecurrenceExpander.occurrences(s, LocalDate.of(2027, 1, 1), LocalDate.of(2027, 6, 30))
        assertEquals(listOf(LocalDate.of(2027, 1, 12), LocalDate.of(2027, 3, 9), LocalDate.of(2027, 5, 11)), dates)
    }

    @Test
    fun `occurrence cap counts skipped dates`() {
        val s = series(RecurrenceRule.Daily(), max = 3, skipped = setOf(Fx.MONDAY.plusDays(1)))
        assertEquals(listOf(Fx.MONDAY, Fx.MONDAY.plusDays(2)), RecurrenceExpander.occurrences(s, Fx.MONDAY, Fx.MONDAY.plusDays(10)))
        assertEquals(3, RecurrenceExpander.occurrences(s, Fx.MONDAY, Fx.MONDAY.plusDays(10), includeSkipped = true).size)
        assertNull(RecurrenceExpander.nextOccurrence(s, Fx.MONDAY.plusDays(2)))
    }

    @Test
    fun `end date bounds occurrences and next occurrence`() {
        val s = series(RecurrenceRule.Weekly(days = setOf(1)), end = Fx.MONDAY.plusDays(10))
        assertEquals(2, RecurrenceExpander.occurrences(s, Fx.MONDAY, Fx.MONDAY.plusDays(30)).size)
        assertEquals(Fx.MONDAY.plusDays(7), RecurrenceExpander.nextOccurrence(s, Fx.MONDAY))
        assertNull(RecurrenceExpander.nextOccurrence(s, Fx.MONDAY.plusDays(7)))
    }
}
