package com.teamscheduler.engine.schedule

import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDate
import kotlin.math.floor
import kotlin.math.roundToInt

/** The week × time-of-day grid that the calendar draws and that drops snap to. */
class WeekGrid(val config: GridConfig, val week: WeekWindow) {
    val rowCount: Int get() = config.rowCount
    val dayCount: Int get() = 7
    val days: List<LocalDate> get() = week.days
    val dayStart: Int get() = config.dayStartMinute
    val dayEnd: Int get() = config.dayEndMinute
    val slotMinutes: Int get() = config.slotMinutes

    fun minuteForRow(row: Int): Int = dayStart + row * slotMinutes
    fun rowForMinute(minute: Int): Int = ((minute - dayStart) / slotMinutes).coerceIn(0, rowCount - 1)
    fun dateAt(dayIndex: Int): LocalDate = week.start.plusDays(dayIndex.toLong())
    fun startAt(dayIndex: Int, row: Int): SlotStart = SlotStart(dateAt(dayIndex), minuteForRow(row))

    /** Nearest grid line to [minute], kept inside the visible hours. */
    fun snap(minute: Int): Int {
        val rel = (minute - dayStart).toDouble() / slotMinutes
        return (dayStart + rel.roundToInt() * slotMinutes).coerceIn(dayStart, dayEnd)
    }

    /** Latest start at which a task of [duration] still fits before the grid end (and midnight). */
    fun latestStartFor(duration: Int): Int {
        val limit = minOf(dayEnd, MINUTES_PER_DAY) - duration
        val aligned = dayStart + Math.floorDiv(limit - dayStart, slotMinutes) * slotMinutes
        return aligned.coerceAtLeast(dayStart)
    }

    /** The visible part of [slot] inside this week and the grid hours, or null if none is visible. */
    fun visibleSpan(slot: TimeSlot): GridSpan? {
        val dayIndex = week.indexOf(slot.date)
        if (dayIndex < 0) return null
        val top = maxOf(slot.startMinute, dayStart)
        val bottom = minOf(slot.endMinute, dayEnd)
        if (bottom <= top) return null
        return GridSpan(dayIndex, top, bottom, clippedTop = slot.startMinute < dayStart, clippedBottom = slot.endMinute > dayEnd)
    }

    /** Tasks in this week whose slot lies completely before or after the visible hours. */
    fun offHours(tasks: List<Task>): Map<Int, OffHours> {
        val before = HashMap<Int, MutableList<TaskId>>()
        val after = HashMap<Int, MutableList<TaskId>>()
        for (t in tasks) {
            val slot = t.slot ?: continue
            val idx = week.indexOf(slot.date)
            if (idx < 0) continue
            when {
                slot.endMinute <= dayStart -> before.getOrPut(idx) { mutableListOf() }.add(t.id)
                slot.startMinute >= dayEnd -> after.getOrPut(idx) { mutableListOf() }.add(t.id)
            }
        }
        return (before.keys + after.keys).associateWith { OffHours(before[it].orEmpty(), after[it].orEmpty()) }
    }
}

data class GridSpan(
    val dayIndex: Int,
    val topMinute: Int,
    val bottomMinute: Int,
    val clippedTop: Boolean,
    val clippedBottom: Boolean,
)

data class OffHours(val before: List<TaskId>, val after: List<TaskId>)

/** A task positioned inside a day column; overlapping tasks share the width in lanes. */
data class LaidOutTask(
    val taskId: TaskId,
    val dayIndex: Int,
    val topMinute: Int,
    val bottomMinute: Int,
    val lane: Int,
    val laneCount: Int,
    val clippedTop: Boolean,
    val clippedBottom: Boolean,
)

object DayLayout {
    /**
     * Lays out tasks side by side when they overlap (like a desktop calendar). Overlap clusters
     * are computed per day; within a cluster each task takes the first free lane.
     */
    fun layout(grid: WeekGrid, tasks: List<Task>): List<LaidOutTask> {
        data class Item(val task: Task, val span: GridSpan)

        val items = tasks.mapNotNull { t -> t.slot?.let { grid.visibleSpan(it) }?.let { Item(t, it) } }
        val result = ArrayList<LaidOutTask>(items.size)
        for ((day, dayItems) in items.groupBy { it.span.dayIndex }) {
            val sorted = dayItems.sortedWith(
                compareBy<Item>({ it.span.topMinute }, { -it.span.bottomMinute }, { it.task.id }),
            )
            var cluster = mutableListOf<Pair<Item, Int>>()
            var laneEnds = mutableListOf<Int>()
            var clusterEnd = Int.MIN_VALUE

            fun flush() {
                val lanes = laneEnds.size
                for ((item, lane) in cluster) {
                    result += LaidOutTask(
                        taskId = item.task.id,
                        dayIndex = day,
                        topMinute = item.span.topMinute,
                        bottomMinute = item.span.bottomMinute,
                        lane = lane,
                        laneCount = lanes,
                        clippedTop = item.span.clippedTop,
                        clippedBottom = item.span.clippedBottom,
                    )
                }
                cluster = mutableListOf()
                laneEnds = mutableListOf()
                clusterEnd = Int.MIN_VALUE
            }

            for (item in sorted) {
                if (cluster.isNotEmpty() && item.span.topMinute >= clusterEnd) flush()
                var lane = laneEnds.indexOfFirst { it <= item.span.topMinute }
                if (lane == -1) {
                    lane = laneEnds.size
                    laneEnds += item.span.bottomMinute
                } else {
                    laneEnds[lane] = item.span.bottomMinute
                }
                cluster += item to lane
                clusterEnd = maxOf(clusterEnd, item.span.bottomMinute)
            }
            if (cluster.isNotEmpty()) flush()
        }
        return result
    }
}

/** Where a dragged card would land. */
data class DropCell(val dayIndex: Int, val startMinute: Int)

/**
 * Pixel ↔ time conversion for the calendar canvas, kept free of any UI toolkit so drag-and-drop
 * snapping can be unit tested. Coordinates are relative to the top-left of the grid content
 * (excluding the hour gutter and header), already corrected for scrolling.
 */
data class GridGeometry(
    val columnWidth: Float,
    val rowHeight: Float,
    val config: GridConfig,
    val dayCount: Int = 7,
) {
    init {
        require(columnWidth > 0f && rowHeight > 0f) { "cell size must be positive" }
    }

    val minuteHeight: Float get() = rowHeight / config.slotMinutes
    val contentHeight: Float get() = rowHeight * config.rowCount
    val contentWidth: Float get() = columnWidth * dayCount

    fun xForDay(dayIndex: Int): Float = dayIndex * columnWidth
    fun yForMinute(minute: Int): Float = (minute - config.dayStartMinute) * minuteHeight
    fun heightFor(minutes: Int): Float = minutes * minuteHeight

    fun dayIndexAt(x: Float): Int? {
        if (x < 0f || x >= contentWidth) return null
        return floor(x / columnWidth).toInt().coerceIn(0, dayCount - 1)
    }

    // The epsilon absorbs float error so a y computed by yForMinute maps back to the same minute.
    fun minuteAt(y: Float): Int = config.dayStartMinute + (y / minuteHeight + 1e-3f).toInt()

    /**
     * Snaps a dragged card: [x], [y] are the pointer position, [grabOffsetY] how far below the
     * card's top edge the finger is. The card's top snaps to the nearest grid line and is clamped
     * so the whole task fits inside the visible hours. Returns null when the pointer is outside
     * the columns or more than one row above/below the grid.
     */
    fun dropTarget(x: Float, y: Float, grabOffsetY: Float, durationMinutes: Int): DropCell? {
        val day = dayIndexAt(x) ?: return null
        if (y < -rowHeight || y > contentHeight + rowHeight) return null
        val topY = y - grabOffsetY
        val slot = config.slotMinutes
        val rawRows = topY / rowHeight
        val snappedRow = kotlin.math.round(rawRows).toInt()
        val start = config.dayStartMinute + snappedRow * slot
        val latest = run {
            val limit = minOf(config.dayEndMinute, MINUTES_PER_DAY) - durationMinutes
            val aligned = config.dayStartMinute + Math.floorDiv(limit - config.dayStartMinute, slot) * slot
            aligned.coerceAtLeast(config.dayStartMinute)
        }
        return DropCell(day, start.coerceIn(config.dayStartMinute, latest))
    }
}
