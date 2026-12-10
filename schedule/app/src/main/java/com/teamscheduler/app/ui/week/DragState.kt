package com.teamscheduler.app.ui.week

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import com.teamscheduler.engine.model.TaskId

/**
 * Pointer bookkeeping for dragging a task card (or a backlog chip) across the week grid.
 * Positions are in root coordinates so the drag can cross from the grid to the backlog tray
 * and survive auto-scrolling: the grid's content origin is tracked separately and the drop
 * cell is derived from both.
 */
@Stable
class DragState {
    var taskId by mutableStateOf<TaskId?>(null)
        private set
    var durationMinutes by mutableIntStateOf(60)
        private set
    var fromBacklog by mutableStateOf(false)
        private set

    /** Finger position in root coordinates. */
    var pointer by mutableStateOf(Offset.Zero)

    /** Finger position relative to the ghost card's top-left corner. */
    var grab by mutableStateOf(Offset.Zero)
        private set
    var ghostSize by mutableStateOf(Size.Zero)
        private set

    /** Top-left of the scrolled grid content in root coordinates (moves as the grid scrolls). */
    var contentOrigin by mutableStateOf(Offset.Zero)

    /** Visible grid viewport in root coordinates, used for drop hit-testing and auto-scroll. */
    var viewport by mutableStateOf(Rect.Zero)

    /** Backlog tray bounds in root coordinates; dropping a scheduled task here unschedules it. */
    var tray by mutableStateOf(Rect.Zero)

    val active: Boolean get() = taskId != null

    val overTray: Boolean get() = active && tray.contains(pointer)

    val overGrid: Boolean get() = active && viewport.contains(pointer)

    /** Pointer in grid-content coordinates. */
    val contentPointer: Offset get() = pointer - contentOrigin

    fun start(id: TaskId, duration: Int, pointerRoot: Offset, grabOffset: Offset, size: Size, backlog: Boolean) {
        taskId = id
        durationMinutes = duration
        pointer = pointerRoot
        grab = grabOffset
        ghostSize = size
        fromBacklog = backlog
    }

    fun clear() {
        taskId = null
        fromBacklog = false
    }
}
