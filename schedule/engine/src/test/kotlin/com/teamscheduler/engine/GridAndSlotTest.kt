package com.teamscheduler.engine

import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.schedule.DayLayout
import com.teamscheduler.engine.schedule.DropCell
import com.teamscheduler.engine.schedule.GridGeometry
import com.teamscheduler.engine.schedule.Occupancy
import com.teamscheduler.engine.schedule.PlacementRules
import com.teamscheduler.engine.schedule.SlotFinder
import com.teamscheduler.engine.schedule.WeekGrid
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WallClock
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class GridTest {
    private val config = GridConfig(dayStartMinute = 8 * 60, dayEndMinute = 20 * 60, slotMinutes = 30)
    private val geometry = GridGeometry(columnWidth = 100f, rowHeight = 40f, config = config)

    @Test
    fun `grid config validates its span`() {
        assertThrows<IllegalArgumentException> { GridConfig(dayStartMinute = 600, dayEndMinute = 600) }
        assertThrows<IllegalArgumentException> { GridConfig(slotMinutes = 20) }
        assertEquals(24, config.rowCount)
    }

    @Test
    fun `drop snaps the card top to the nearest slot`() {
        // Pointer at y=130 grabbed 10px below the card top → top at 120px = row 3 → 09:30.
        assertEquals(DropCell(2, 9 * 60 + 30), geometry.dropTarget(250f, 130f, 10f, 60))
        // 139px top → 3.475 rows → rounds to row 3.
        assertEquals(DropCell(0, 9 * 60 + 30), geometry.dropTarget(5f, 149f, 10f, 60))
        // 141px top → 3.525 rows → row 4.
        assertEquals(DropCell(0, 10 * 60), geometry.dropTarget(5f, 151f, 10f, 60))
    }

    @Test
    fun `drop clamps so the task fits inside the visible hours`() {
        assertEquals(DropCell(6, 18 * 60), geometry.dropTarget(650f, 950f, 0f, 120))
        assertEquals(DropCell(1, 8 * 60), geometry.dropTarget(150f, -30f, 0f, 60))
        assertNull(geometry.dropTarget(750f, 100f, 0f, 60))
        assertNull(geometry.dropTarget(50f, -100f, 0f, 60))
    }

    @Test
    fun `pixel conversions are consistent`() {
        assertEquals(0f, geometry.yForMinute(8 * 60))
        assertEquals(80f, geometry.heightFor(60))
        assertEquals(10 * 60, geometry.minuteAt(geometry.yForMinute(10 * 60)))
        assertEquals(3, geometry.dayIndexAt(399f))
    }

    @Test
    fun `visible span clips to grid hours and week`() {
        val grid = WeekGrid(config, Fx.WEEK)
        val early = grid.visibleSpan(TimeSlot(Fx.day(1), 7 * 60, 120))!!
        assertEquals(8 * 60, early.topMinute)
        assertTrue(early.clippedTop)
        assertNull(grid.visibleSpan(TimeSlot(Fx.day(1), 21 * 60, 60)))
        assertNull(grid.visibleSpan(TimeSlot(Fx.day(9), 10 * 60, 60)))
        val off = grid.offHours(listOf(Fx.task("night", start = SlotStart(Fx.day(1), 21 * 60)), Fx.task("dawn", start = SlotStart(Fx.day(1), 6 * 60))))
        assertEquals(listOf(TaskId("dawn")), off.getValue(1).before)
        assertEquals(listOf(TaskId("night")), off.getValue(1).after)
        assertEquals(18 * 60 + 30, grid.latestStartFor(90))
    }

    @Test
    fun `overlapping tasks share a day column in lanes`() {
        val grid = WeekGrid(config, Fx.WEEK)
        val laid = DayLayout.layout(
            grid,
            listOf(
                Fx.task("a", start = Fx.at(0, 9), duration = 180),
                Fx.task("b", start = Fx.at(0, 10), duration = 60),
                Fx.task("c", start = Fx.at(0, 11), duration = 60),
                Fx.task("d", start = Fx.at(0, 14), duration = 60),
            ),
        ).associateBy { it.taskId.value }
        assertEquals(2, laid.getValue("a").laneCount)
        assertEquals(0, laid.getValue("a").lane)
        assertEquals(1, laid.getValue("b").lane)
        // c starts when b ends while a is still running: reuses lane 1 inside the same cluster.
        assertEquals(1, laid.getValue("c").lane)
        assertEquals(1, laid.getValue("d").laneCount)
    }
}

class OccupancyTest {
    private val owner = Fx.owner()
    private val agent = Fx.agent(Fx.AGENT, "Forge", parallel = 2)
    private val members = listOf(owner, agent).associateBy { it.id }
    private val rules = PlacementRules(dayStartMinute = 8 * 60, dayEndMinute = 20 * 60)

    @Test
    fun `concurrency limits differ for people and agents`() {
        val occ = Occupancy(members)
        val t1 = Fx.task("t1", Fx.AGENT, Fx.at(0, 10), 120)
        val t2 = Fx.task("t2", Fx.AGENT, Fx.at(0, 10), 60)
        occ.place(t1, Fx.AGENT, t1.slot!!)
        assertTrue(occ.check(t2, agent, t2.slot!!, rules).ok)
        occ.place(t2, Fx.AGENT, t2.slot!!)
        val t3 = Fx.task("t3", Fx.AGENT)
        assertFalse(occ.check(t3, agent, TimeSlot(Fx.day(0), 10 * 60 + 30, 30), rules).ok)
        assertTrue(occ.check(t3, agent, TimeSlot(Fx.day(0), 11 * 60, 30), rules).ok)
        assertEquals(2, occ.peakConcurrency(Fx.AGENT, WallClock.absMinute(Fx.day(0), 600), WallClock.absMinute(Fx.day(0), 720)))

        val h1 = Fx.task("h1", start = Fx.at(0, 10))
        occ.place(h1, Fx.OWNER, h1.slot!!)
        val verdict = occ.check(Fx.task("h2"), owner, TimeSlot(Fx.day(0), 10 * 60 + 30, 30), rules)
        assertFalse(verdict.ok)
        assertTrue(verdict.reasons.any { it.contains("busy") })
    }

    @Test
    fun `resources, hours and capacity are hard constraints`() {
        val occ = Occupancy(members)
        val holder = Fx.task("holder", Fx.AGENT, Fx.at(0, 10), 60, resources = setOf("gpu"))
        occ.place(holder, Fx.AGENT, holder.slot!!)
        val wants = Fx.task("wants", Fx.OWNER, resources = setOf("GPU"))
        assertFalse(occ.check(wants, owner, TimeSlot(Fx.day(0), 10 * 60, 60), rules).ok)
        assertTrue(occ.check(wants, owner, TimeSlot(Fx.day(0), 11 * 60, 60), rules).ok)
        assertFalse(occ.check(wants, owner, TimeSlot(Fx.day(5), 11 * 60, 60), rules).ok, "Saturday is outside weekday hours")
        assertFalse(occ.check(wants, owner, TimeSlot(Fx.day(0), 19 * 60 + 30, 60), rules).ok, "past the grid end")

        val full = Fx.task("full", Fx.OWNER, Fx.at(1, 9), 8 * 60)
        occ.place(full, Fx.OWNER, full.slot!!)
        assertFalse(occ.check(Fx.task("more"), owner, TimeSlot(Fx.day(1), 17 * 60, 30), rules.copy(respectAvailability = false)).ok)
        occ.remove(full.id)
        assertEquals(0, occ.minutesBooked(Fx.OWNER, Fx.day(1)))
    }

    @Test
    fun `slot finder walks availability windows in step order`() {
        val occ = Occupancy(members)
        val busy = Fx.task("busy", start = Fx.at(0, 9), duration = 120)
        occ.place(busy, Fx.OWNER, busy.slot!!)
        val finder = SlotFinder(30)
        val from = WallClock.absMinute(Fx.NOW)
        val slot = finder.findEarliest(Fx.task("x", duration = 60), owner, occ, from, Fx.WEEK.minuteRange.end, rules)
        assertEquals(TimeSlot(Fx.day(0), 11 * 60, 60), slot)
        val candidates = finder.candidates(60, owner, from, Fx.WEEK.minuteRange.end, rules).toList()
        assertEquals(SlotStart(Fx.day(0), 9 * 60), candidates.first().start)
        assertTrue(candidates.all { it.date.dayOfWeek.value <= 5 && it.startMinute >= 9 * 60 && it.endMinute <= 18 * 60 })
        val best = finder.findBest(Fx.task("y"), owner, occ, from, Fx.WEEK.minuteRange.end, rules) { s -> -s.startAbs.toDouble() }
        assertEquals(TimeSlot(Fx.day(4), 17 * 60, 60), best!!.first)
    }
}
