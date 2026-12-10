package com.teamscheduler.app.ui.week

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.sp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.severityColor
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.app.ui.theme.StudioColors
import com.teamscheduler.engine.access.TaskView
import com.teamscheduler.engine.analysis.ProbeResult
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.schedule.DayLayout
import com.teamscheduler.engine.schedule.DropCell
import com.teamscheduler.engine.schedule.GridGeometry
import com.teamscheduler.engine.schedule.LaidOutTask
import com.teamscheduler.engine.schedule.WeekGrid
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WallClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private val GutterWidth = 44.dp
private val HeaderHeight = 52.dp

private fun rowHeightFor(slotMinutes: Int): Dp = when (slotMinutes) {
    15 -> 20.dp
    30 -> 34.dp
    else -> 58.dp
}

/**
 * The weekly grid: day columns × time rows. Long-press a card (or a backlog chip) to drag it;
 * the drop cell snaps to the grid, previews conflicts live, and the move goes through the
 * engine's reducer. Drag a card onto the backlog tray to unschedule it, drag its bottom edge
 * to resize, tap an empty cell to create a task there.
 */
@Composable
fun WeekScreen(
    studio: Studio,
    vm: SchedulerViewModel,
    onOpen: (Sheet) -> Unit,
    modifier: Modifier = Modifier,
) {
    val board = studio.board
    val config = board.settings.grid
    val week = studio.week
    val grid = remember(config, week) { WeekGrid(config, week) }
    var filterKey by rememberSaveable { mutableStateOf<String?>(null) }
    val filterId = filterKey?.let(::MemberId)?.takeIf { it in studio.members && !studio.focus && studio.viewer.isAgent.not() }
    val drag = remember { DragState() }
    var screenOrigin by remember { mutableStateOf(Offset.Zero) }
    var trayOpen by rememberSaveable { mutableStateOf(true) }

    val visible = remember(studio.views, filterId, week) {
        studio.views.filter { v ->
            val slot = v.task.slot ?: return@filter false
            slot.date in week && (filterId == null || v.task.assigneeId == filterId)
        }
    }
    val backlog = remember(studio.views, filterId, studio.analysis) {
        studio.views
            .filter { v ->
                v.task.start == null && v.task.isOpen && !v.redacted &&
                    (filterId == null || v.task.assigneeId == filterId || v.task.assigneeId == null)
            }
            .sortedByDescending { studio.score(it.id)?.value ?: 0.0 }
    }

    Box(
        modifier
            .fillMaxSize()
            .onGloballyPositioned { screenOrigin = it.positionInRoot() },
    ) {
        Column(Modifier.fillMaxSize()) {
            WeekBar(
                studio = studio,
                onPrevious = { vm.shiftWeek(-1) },
                onNext = { vm.shiftWeek(1) },
                onToday = { vm.goToToday() },
                daysVisible = config.daysVisible,
                onDaysVisible = { vm.dispatch(Command.UpdateGrid(config.copy(daysVisible = it)), announce = false) },
                onNewTask = if (studio.can(com.teamscheduler.engine.access.Permission.CREATE_TASK)) {
                    { onOpen(Sheet.EditTask(null, null, filterId)) }
                } else {
                    null
                },
            )
            if (!studio.focus && !studio.viewer.isAgent) {
                MemberFilterRow(studio, filterId) { filterKey = it?.value }
            }
            BoxWithConstraints(
                Modifier
                    .weight(1f)
                    .fillMaxWidth(),
            ) {
                val density = LocalDensity.current
                val columnWidth = max((maxWidth - GutterWidth) / config.daysVisible, 56.dp)
                val rowHeight = rowHeightFor(config.slotMinutes)
                val geometry = remember(columnWidth, rowHeight, config, density) {
                    with(density) { GridGeometry(columnWidth.toPx(), rowHeight.toPx(), config) }
                }
                val hScroll = rememberScrollState()
                val vScroll = rememberScrollState()

                InitialScroll(studio, grid, geometry, hScroll, vScroll)
                AutoScroll(drag, hScroll, vScroll, density.run { GutterWidth.toPx() })

                val target by remember(geometry) {
                    derivedStateOf {
                        if (!drag.overGrid) {
                            null
                        } else {
                            val p = drag.contentPointer
                            geometry.dropTarget(p.x, p.y, drag.grab.y, drag.durationMinutes)
                        }
                    }
                }

                fun assigneeOnDrop(task: Task): MemberId? = if (task.assigneeId == null) filterId else null

                val probe by produceState<ProbeResult?>(null, drag.taskId, target, filterId, board.revision) {
                    val id = drag.taskId
                    val cell = target
                    val task = id?.let { board.task(it) }
                    value = if (task == null || cell == null) {
                        null
                    } else {
                        val start = SlotStart(week.days[cell.dayIndex], cell.startMinute)
                        withContext(Dispatchers.Default) { vm.probe(task.id, start, assigneeOnDrop(task)) }
                    }
                }

                val onDrop: () -> Unit = drop@{
                    val id = drag.taskId ?: return@drop
                    val task = board.task(id)
                    val cell = target
                    if (task != null) {
                        when {
                            drag.overTray -> if (!drag.fromBacklog && task.start != null) vm.dispatch(Command.UnscheduleTask(id))
                            cell != null -> {
                                val start = SlotStart(week.days[cell.dayIndex], cell.startMinute)
                                val assignee = assigneeOnDrop(task)
                                if (start != task.start || assignee != null) vm.dispatch(Command.PlaceTask(id, start, assignee))
                            }
                        }
                    }
                    drag.clear()
                }

                Column(Modifier.fillMaxSize()) {
                    DayHeaderRow(studio, grid, columnWidth, hScroll, onOpen)
                    Box(
                        Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .onGloballyPositioned { drag.viewport = it.boundsInRoot() }
                            .verticalScroll(vScroll),
                    ) {
                        Row {
                            HourGutter(config, geometry, studio)
                            Box(Modifier.horizontalScroll(hScroll)) {
                                GridContent(
                                    studio = studio,
                                    grid = grid,
                                    geometry = geometry,
                                    visible = visible,
                                    filter = filterId?.let { studio.member(it) },
                                    drag = drag,
                                    target = target,
                                    probe = probe,
                                    onTapCell = { cell ->
                                        onOpen(Sheet.EditTask(null, SlotStart(week.days[cell.dayIndex], cell.startMinute), filterId))
                                    },
                                    onOpenTask = { onOpen(Sheet.EditTask(it.id)) },
                                    onResize = { task, minutes -> vm.dispatch(Command.ResizeTask(task.id, minutes)) },
                                    onDrop = onDrop,
                                )
                            }
                        }
                    }
                    // Backlog drags start outside the grid, so the tray needs geometry for ghost sizing.
                    BacklogTrayHost(
                        studio = studio,
                        backlog = backlog,
                        drag = drag,
                        geometry = geometry,
                        open = trayOpen,
                        onToggle = { trayOpen = !trayOpen },
                        onOpenTask = { onOpen(Sheet.EditTask(it.id)) },
                        onDrop = onDrop,
                    )
                }
            }
        }

        if (drag.active) {
            val task = drag.taskId?.let { board.task(it) }
            if (task != null) {
                DragGhost(
                    task = task,
                    studio = studio,
                    drag = drag,
                    screenOrigin = screenOrigin,
                )
            }
        }
    }
}

@Composable
private fun InitialScroll(studio: Studio, grid: WeekGrid, geometry: GridGeometry, hScroll: ScrollState, vScroll: ScrollState) {
    LaunchedEffect(studio.week, geometry) {
        val todayIndex = studio.week.indexOf(studio.today)
        val dayIndex = if (todayIndex >= 0) todayIndex else 0
        hScroll.scrollTo((geometry.xForDay(dayIndex)).roundToInt())
        val nowMinute = studio.now.hour * 60 + studio.now.minute
        val focusMinute = if (todayIndex >= 0) nowMinute - 90 else grid.dayStart + 60
        val y = geometry.yForMinute(focusMinute.coerceIn(grid.dayStart, grid.dayEnd))
        vScroll.scrollTo(y.roundToInt().coerceAtLeast(0))
    }
}

/** Scrolls the grid while a dragged card hovers near an edge of the viewport. */
@Composable
private fun AutoScroll(drag: DragState, hScroll: ScrollState, vScroll: ScrollState, gutterPx: Float) {
    val density = LocalDensity.current
    val edge = with(density) { 56.dp.toPx() }
    val maxSpeed = with(density) { 14.dp.toPx() }
    LaunchedEffect(drag.active) {
        if (!drag.active) return@LaunchedEffect
        while (isActive && drag.active) {
            withFrameNanos { }
            val vp = drag.viewport
            if (vp == Rect.Zero) continue
            val p = drag.pointer
            fun speed(depth: Float) = (depth / edge).coerceIn(0f, 1f) * maxSpeed
            val dy = when {
                p.y in vp.top..(vp.top + edge) -> -speed(vp.top + edge - p.y)
                p.y in (vp.bottom - edge)..vp.bottom -> speed(p.y - (vp.bottom - edge))
                else -> 0f
            }
            val left = vp.left + gutterPx
            val dx = when {
                p.y !in vp.top..vp.bottom -> 0f
                p.x in left..(left + edge) -> -speed(left + edge - p.x)
                p.x in (vp.right - edge)..vp.right -> speed(p.x - (vp.right - edge))
                else -> 0f
            }
            if (dy != 0f) vScroll.scrollBy(dy)
            if (dx != 0f) hScroll.scrollBy(dx)
        }
    }
}

@Composable
private fun WeekBar(
    studio: Studio,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onToday: () -> Unit,
    daysVisible: Int,
    onDaysVisible: (Int) -> Unit,
    onNewTask: (() -> Unit)?,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onPrevious) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "Previous week") }
        Text(
            Fmt.week(studio.week),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        IconButton(onClick = onNext) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "Next week") }
        if (studio.today !in studio.week) {
            TextButton(onClick = onToday) { Text("Today") }
        }
        val next = when (daysVisible) {
            1 -> 3
            3 -> 5
            5 -> 7
            else -> 1
        }
        TextButton(onClick = { onDaysVisible(next) }, modifier = Modifier.semantics { contentDescription = "Show $next days" }) {
            Icon(AppIcons.Week, null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(4.dp))
            Text("${daysVisible}d")
        }
        // The week tab has no FAB (it would cover the backlog tray), so creation lives here.
        if (onNewTask != null) {
            FilledTonalIconButton(onClick = onNewTask, modifier = Modifier.testTag("new-task")) {
                Icon(Icons.Filled.Add, "New task")
            }
        }
    }
}

@Composable
private fun MemberFilterRow(studio: Studio, selected: MemberId?, onSelect: (MemberId?) -> Unit) {
    val members = studio.board.members.filter { it.active }
    LazyRow(
        contentPadding = PaddingValues(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        item {
            FilterChip(selected = selected == null, onClick = { onSelect(null) }, label = { Text("Everyone") })
        }
        items(members, key = { it.id.value }) { m ->
            val load = studio.analysis?.loads?.get(m.id)
            FilterChip(
                selected = selected == m.id,
                onClick = { onSelect(if (selected == m.id) null else m.id) },
                leadingIcon = { MemberAvatar(m, size = 20.dp) },
                label = {
                    Text(
                        if (load != null && load.errors > 0) "${m.name} · ${load.errors}!" else m.name,
                        maxLines = 1,
                    )
                },
            )
        }
    }
}

@Composable
private fun DayHeaderRow(studio: Studio, grid: WeekGrid, columnWidth: Dp, hScroll: ScrollState, onOpen: (Sheet) -> Unit) {
    val colors = LocalStudioColors.current
    val offHours = remember(studio.views, grid) { grid.offHours(studio.views.map { it.task }) }
    val errorDays = remember(studio.conflicts, grid) {
        studio.conflicts.conflicts
            .filter { it.severity == Severity.ERROR && it.range != null }
            .map { WallClock.dateOf(it.range!!.start) }
            .toSet()
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(HeaderHeight)
            .drawBehind {
                drawLine(colors.gridLineStrong, Offset(0f, size.height - 1f), Offset(size.width, size.height - 1f), 1f)
            },
    ) {
        Box(Modifier.width(GutterWidth).fillMaxHeight(), contentAlignment = Alignment.Center) {
            Text(
                "W${studio.week.start.get(java.time.temporal.IsoFields.WEEK_OF_WEEK_BASED_YEAR)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Row(Modifier.horizontalScroll(hScroll)) {
            grid.days.forEachIndexed { index, date ->
                val isToday = date == studio.today
                val hidden = offHours[index]
                val hiddenCount = (hidden?.before?.size ?: 0) + (hidden?.after?.size ?: 0)
                Column(
                    Modifier
                        .width(columnWidth)
                        .fillMaxHeight()
                        .clickable { onOpen(Sheet.Day(date)) }
                        .padding(vertical = 4.dp)
                        .semantics { contentDescription = "${Fmt.date(date)}, open day agenda" },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            Fmt.weekday(date).uppercase(),
                            style = MaterialTheme.typography.labelSmall,
                            color = if (isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (date in errorDays) {
                            Box(Modifier.size(6.dp).clip(CircleShape).background(colors.error))
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier
                                .size(26.dp)
                                .clip(CircleShape)
                                .background(if (isToday) MaterialTheme.colorScheme.primary else Color.Transparent),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                date.dayOfMonth.toString(),
                                style = MaterialTheme.typography.titleSmall,
                                color = if (isToday) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                            )
                        }
                        if (hiddenCount > 0) {
                            Text(
                                " +$hiddenCount",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.semantics { contentDescription = "$hiddenCount tasks outside visible hours" },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HourGutter(config: GridConfig, geometry: GridGeometry, studio: Studio) {
    val density = LocalDensity.current
    val height = with(density) { geometry.contentHeight.toDp() }
    val colors = LocalStudioColors.current
    val todayVisible = studio.today in studio.week
    val nowMinute = studio.now.hour * 60 + studio.now.minute
    Box(Modifier.width(GutterWidth).height(height)) {
        var minute = ((config.dayStartMinute + 59) / 60) * 60
        while (minute < config.dayEndMinute) {
            val y = geometry.yForMinute(minute)
            Text(
                Fmt.time(minute),
                fontSize = 10.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .offset { IntOffset(0, (y - with(density) { 6.dp.toPx() }).roundToInt().coerceAtLeast(0)) }
                    .padding(start = 6.dp),
            )
            minute += 60
        }
        if (todayVisible && nowMinute in config.dayStartMinute until config.dayEndMinute) {
            val y = geometry.yForMinute(nowMinute)
            Box(
                Modifier
                    .offset { IntOffset(with(density) { (GutterWidth - 8.dp).roundToPx() }, (y - with(density) { 4.dp.toPx() }).roundToInt()) }
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(colors.error),
            )
        }
    }
}

@Composable
private fun GridContent(
    studio: Studio,
    grid: WeekGrid,
    geometry: GridGeometry,
    visible: List<TaskView>,
    filter: Member?,
    drag: DragState,
    target: DropCell?,
    probe: ProbeResult?,
    onTapCell: (DropCell) -> Unit,
    onOpenTask: (TaskView) -> Unit,
    onResize: (Task, Int) -> Unit,
    onDrop: () -> Unit,
) {
    val density = LocalDensity.current
    val colors = LocalStudioColors.current
    val width = with(density) { geometry.contentWidth.toDp() }
    val height = with(density) { geometry.contentHeight.toDp() }
    val laid = remember(visible, grid) { DayLayout.layout(grid, visible.map { it.task }) }
    val viewById = remember(visible) { visible.associateBy { it.id } }
    val todayIndex = grid.week.indexOf(studio.today)
    val nowMinute = studio.now.hour * 60 + studio.now.minute
    val pastTint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.035f)
    val offTint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f)
    val canCreate = studio.can(com.teamscheduler.engine.access.Permission.CREATE_TASK)

    Box(
        Modifier
            .size(width, height)
            .testTag("week-grid")
            .onGloballyPositioned { drag.contentOrigin = it.positionInRoot() }
            .drawBehind {
                val cfg = geometry.config
                // Past time (days before today and today before now) is tinted.
                for (d in 0 until 7) {
                    val date = grid.dateAt(d)
                    val x = geometry.xForDay(d)
                    when {
                        date.isBefore(studio.today) -> drawRect(pastTint, Offset(x, 0f), Size(geometry.columnWidth, size.height))
                        d == todayIndex -> {
                            drawRect(colors.today.copy(alpha = 0.45f), Offset(x, 0f), Size(geometry.columnWidth, size.height))
                            val nowY = geometry.yForMinute(nowMinute).coerceIn(0f, size.height)
                            drawRect(pastTint, Offset(x, 0f), Size(geometry.columnWidth, nowY))
                        }
                    }
                    // Outside the filtered member's working hours.
                    if (filter != null) {
                        val windows = filter.availability.windowsOn(date.dayOfWeek)
                        var cursor = cfg.dayStartMinute
                        for (w in windows + listOf(null)) {
                            val until = w?.startMinute ?: cfg.dayEndMinute
                            if (until > cursor) {
                                val top = geometry.yForMinute(cursor.coerceAtLeast(cfg.dayStartMinute))
                                val bottom = geometry.yForMinute(until.coerceAtMost(cfg.dayEndMinute))
                                if (bottom > top) drawRect(offTint, Offset(x, top), Size(geometry.columnWidth, bottom - top))
                            }
                            if (w != null) cursor = maxOf(cursor, w.endMinute)
                        }
                    }
                }
                for (row in 0..cfg.rowCount) {
                    val minute = cfg.dayStartMinute + row * cfg.slotMinutes
                    val y = row * geometry.rowHeight
                    val strong = minute % 60 == 0
                    drawLine(if (strong) colors.gridLineStrong else colors.gridLine, Offset(0f, y), Offset(size.width, y), 1f)
                }
                for (d in 0..7) {
                    val x = geometry.xForDay(d)
                    drawLine(colors.gridLineStrong, Offset(x, 0f), Offset(x, size.height), 1f)
                }
                if (todayIndex >= 0 && nowMinute in cfg.dayStartMinute until cfg.dayEndMinute) {
                    val y = geometry.yForMinute(nowMinute)
                    val x = geometry.xForDay(todayIndex)
                    drawLine(colors.error, Offset(x, y), Offset(x + geometry.columnWidth, y), 2.dp.toPx())
                }
            }
            .pointerInput(geometry, grid, canCreate) {
                if (!canCreate) return@pointerInput
                detectTapGestures { offset ->
                    val minute = geometry.minuteAt(offset.y)
                    val day = geometry.dayIndexAt(offset.x) ?: return@detectTapGestures
                    val snapped = geometry.config.dayStartMinute +
                        ((minute - geometry.config.dayStartMinute) / geometry.config.slotMinutes) * geometry.config.slotMinutes
                    onTapCell(DropCell(day, snapped.coerceAtMost(grid.latestStartFor(geometry.config.slotMinutes))))
                }
            },
    ) {
        laid.forEach { lt ->
            val view = viewById[lt.taskId] ?: return@forEach
            TaskCard(
                view = view,
                layout = lt,
                geometry = geometry,
                studio = studio,
                drag = drag,
                onTap = { onOpenTask(view) },
                onResize = { minutes -> onResize(view.task, minutes) },
                onDrop = onDrop,
            )
        }
        if (drag.active && target != null) {
            DropPreview(target, geometry, drag.durationMinutes, probe)
        }
    }
}

@Composable
private fun DropPreview(cell: DropCell, geometry: GridGeometry, duration: Int, probe: ProbeResult?) {
    val density = LocalDensity.current
    val colors = LocalStudioColors.current
    val severity = probe?.severity?.takeIf { it != Severity.INFO }
    val tone = when (severity) {
        Severity.ERROR -> colors.error
        Severity.WARNING -> colors.warning
        else -> colors.success
    }
    val x = geometry.xForDay(cell.dayIndex)
    val y = geometry.yForMinute(cell.startMinute)
    val h = geometry.heightFor(duration).coerceAtMost(geometry.contentHeight - y)
    val label = buildString {
        append(Fmt.time(cell.startMinute))
        append("–")
        append(Fmt.time(cell.startMinute + duration))
        val first = probe?.conflicts?.firstOrNull { it.severity != Severity.INFO }
        if (first != null) append("\n").append(first.type.label)
    }
    Box(
        Modifier
            .offset { IntOffset(x.roundToInt(), y.roundToInt()) }
            .size(with(density) { geometry.columnWidth.toDp() }, with(density) { h.toDp() })
            .padding(1.dp)
            .background(tone.copy(alpha = 0.18f), RoundedCornerShape(6.dp))
            .drawBehind {
                drawRoundRect(
                    tone,
                    style = Stroke(width = 2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))),
                    cornerRadius = androidx.compose.ui.geometry.CornerRadius(6.dp.toPx()),
                )
            }
            .padding(4.dp)
            .semantics { contentDescription = "Drop target ${label.replace('\n', ' ')}" },
    ) {
        Text(label, fontSize = 10.sp, lineHeight = 12.sp, color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun TaskCard(
    view: TaskView,
    layout: LaidOutTask,
    geometry: GridGeometry,
    studio: Studio,
    drag: DragState,
    onTap: () -> Unit,
    onResize: (Int) -> Unit,
    onDrop: () -> Unit,
) {
    val density = LocalDensity.current
    val haptics = LocalHapticFeedback.current
    val task = view.task
    val laneWidth = geometry.columnWidth / layout.laneCount
    val x = geometry.xForDay(layout.dayIndex) + layout.lane * laneWidth
    val y = geometry.yForMinute(layout.topMinute)
    val baseHeight = geometry.heightFor(layout.bottomMinute - layout.topMinute)
    var resizePx by remember(task.id) { mutableFloatStateOf(0f) }
    val minHeight = geometry.rowHeight / 2f
    val height = (baseHeight + resizePx).coerceAtLeast(minHeight).coerceAtMost(geometry.contentHeight - y)
    val topLeft = rememberUpdatedState(Offset(x, y))
    val canDrag = view.canSchedule && !view.redacted && task.isOpen
    val dragging = drag.taskId == task.id
    val currentOnDrop by rememberUpdatedState(onDrop)

    Box(
        Modifier
            .offset { IntOffset((x + 1f).roundToInt(), y.roundToInt()) }
            .size(with(density) { (laneWidth - 2f).coerceAtLeast(4f).toDp() }, with(density) { (height - 1f).toDp() })
            .alpha(if (dragging) 0.35f else if (view.context) 0.6f else 1f)
            .testTag("task-${task.id.value}")
            .pointerInput(task.id) { detectTapGestures(onTap = { onTap() }) }
            .then(
                if (canDrag) {
                    Modifier.pointerInput(task.id, geometry) {
                        detectDragGesturesAfterLongPress(
                            onDragStart = { local ->
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                drag.start(
                                    id = task.id,
                                    duration = task.durationMinutes,
                                    pointerRoot = drag.contentOrigin + topLeft.value + local,
                                    grabOffset = local,
                                    size = Size(geometry.columnWidth, geometry.heightFor(task.durationMinutes)),
                                    backlog = false,
                                )
                            },
                            onDrag = { change, _ ->
                                change.consume()
                                drag.pointer = drag.contentOrigin + topLeft.value + change.position
                            },
                            onDragEnd = { currentOnDrop() },
                            onDragCancel = { drag.clear() },
                        )
                    }
                } else {
                    Modifier
                },
            ),
    ) {
        TaskCardBody(task = task, view = view, studio = studio, heightPx = height, clippedTop = layout.clippedTop, clippedBottom = layout.clippedBottom)
        if (canDrag && baseHeight >= with(density) { 28.dp.toPx() } && !layout.clippedBottom) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(12.dp)
                    .semantics { contentDescription = "Resize ${task.title}" }
                    .pointerInput(task.id, geometry) {
                        detectVerticalDragGestures(
                            onDragStart = { haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) },
                            onVerticalDrag = { change, amount ->
                                change.consume()
                                resizePx += amount
                            },
                            onDragEnd = {
                                val slot = geometry.config.slotMinutes
                                val raw = task.durationMinutes + resizePx / geometry.minuteHeight
                                val snapped = ((raw / slot).roundToInt() * slot).coerceAtLeast(slot)
                                resizePx = 0f
                                if (snapped != task.durationMinutes) onResize(snapped)
                            },
                            onDragCancel = { resizePx = 0f },
                        )
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .width(18.dp)
                        .height(3.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(Color.Black.copy(alpha = 0.25f)),
                )
            }
        }
    }
}

/** Card fill colour and matching text colour for a task. */
private fun cardColors(task: Task, score: Double?, colors: StudioColors, surfaceVariant: Color, onSurfaceVariant: Color): Pair<Color, Color> =
    if (task.isOpen && task.status != TaskStatus.IN_REVIEW) {
        val argb = colors.urgencyArgb(score ?: 0.0)
        colors.urgency(score ?: 0.0) to colors.onColor(argb)
    } else {
        surfaceVariant to onSurfaceVariant
    }

@Composable
fun TaskCardBody(
    task: Task,
    view: TaskView?,
    studio: Studio,
    heightPx: Float,
    clippedTop: Boolean = false,
    clippedBottom: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val colors = LocalStudioColors.current
    val redacted = view?.redacted == true
    val score = studio.score(task.id)
    val (fill, onFill) = if (redacted) {
        MaterialTheme.colorScheme.surfaceVariant to MaterialTheme.colorScheme.onSurfaceVariant
    } else {
        cardColors(task, score?.value, colors, MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.colorScheme.onSurfaceVariant)
    }
    val assignee = studio.member(task.assigneeId)
    val severity = studio.conflicts.severityOf(task.id)?.takeIf { it != Severity.INFO }
    val borderColor = severityColor(severity)
    val shape = RoundedCornerShape(
        topStart = if (clippedTop) 0.dp else 6.dp,
        topEnd = if (clippedTop) 0.dp else 6.dp,
        bottomStart = if (clippedBottom) 0.dp else 6.dp,
        bottomEnd = if (clippedBottom) 0.dp else 6.dp,
    )
    val stripe = assignee?.let { colors.member(it.colorIndex) } ?: MaterialTheme.colorScheme.outline
    val heightDp = with(density) { heightPx.toDp() }
    val roomy = heightDp >= 44.dp
    val closed = !task.isOpen
    Box(
        modifier
            .fillMaxSize()
            .clip(shape)
            .background(fill)
            .then(if (severity != null) Modifier.border(2.dp, borderColor, shape) else Modifier)
            .semantics {
                contentDescription = buildString {
                    append(if (redacted) "Busy" else task.title)
                    task.slot?.let { append(", ").append(Fmt.slot(it)) }
                    assignee?.let { append(", ").append(it.name) }
                    score?.let { append(", urgency ${it.value.toInt()} ${it.band.label}") }
                    if (severity != null) append(", has ${severity.label.lowercase()} conflict")
                    if (task.status != TaskStatus.TODO) append(", ").append(task.status.label)
                }
            },
    ) {
        Box(
            Modifier
                .fillMaxHeight()
                .width(4.dp)
                .background(stripe),
        )
        Column(
            Modifier
                .fillMaxSize()
                .padding(start = 7.dp, end = 3.dp, top = 2.dp, bottom = 2.dp),
        ) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    if (redacted) "Busy" else task.title,
                    color = onFill,
                    fontSize = 11.sp,
                    lineHeight = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = if (roomy) 2 else 1,
                    overflow = TextOverflow.Ellipsis,
                    textDecoration = if (task.status == TaskStatus.DONE) TextDecoration.LineThrough else null,
                    modifier = Modifier.weight(1f),
                )
                if (severity != null) {
                    Icon(Icons.Filled.Warning, null, tint = onFill, modifier = Modifier.size(12.dp))
                }
            }
            if (roomy && !redacted) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    task.slot?.let {
                        Text(
                            "${Fmt.time(it.startMinute)}–${Fmt.time(it.endMinute)}",
                            color = onFill.copy(alpha = 0.85f),
                            fontSize = 10.sp,
                            lineHeight = 12.sp,
                            maxLines = 1,
                        )
                    }
                    if (task.pinned) Icon(AppIcons.Pin, "Pinned", tint = onFill, modifier = Modifier.size(10.dp))
                    if (task.isRecurringInstance) Icon(AppIcons.Repeat, "Recurring", tint = onFill, modifier = Modifier.size(10.dp))
                }
                if (heightDp >= 64.dp) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (assignee != null) MemberAvatar(assignee, size = 16.dp)
                        Text(
                            when {
                                closed || task.status != TaskStatus.TODO -> task.status.label
                                else -> task.priority.short
                            },
                            color = onFill.copy(alpha = 0.85f),
                            fontSize = 10.sp,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DragGhost(task: Task, studio: Studio, drag: DragState, screenOrigin: Offset) {
    val density = LocalDensity.current
    val topLeft = drag.pointer - drag.grab - screenOrigin
    val view = studio.viewById[task.id]
    Box(
        Modifier
            .offset { IntOffset(topLeft.x.roundToInt(), topLeft.y.roundToInt()) }
            .size(with(density) { drag.ghostSize.width.toDp() }, with(density) { drag.ghostSize.height.toDp().coerceAtLeast(28.dp) })
            .shadow(10.dp, RoundedCornerShape(6.dp))
            .alpha(0.92f),
    ) {
        TaskCardBody(task = task, view = view, studio = studio, heightPx = drag.ghostSize.height)
    }
}

@Composable
private fun BacklogTrayHost(
    studio: Studio,
    backlog: List<TaskView>,
    drag: DragState,
    geometry: GridGeometry,
    open: Boolean,
    onToggle: () -> Unit,
    onOpenTask: (TaskView) -> Unit,
    onDrop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalStudioColors.current
    val dropHere = drag.active && !drag.fromBacklog
    val hovering = drag.overTray && !drag.fromBacklog
    Surface(
        tonalElevation = 3.dp,
        shadowElevation = 6.dp,
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
        color = if (hovering) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
        modifier = modifier
            .fillMaxWidth()
            .onGloballyPositioned { drag.tray = it.boundsInRoot() }
            .testTag("backlog-tray"),
    ) {
        Column {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onToggle)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(AppIcons.Inbox, null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    if (dropHere) "Release here to unschedule" else "Backlog · ${backlog.size}",
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.weight(1f),
                )
                if (!dropHere) {
                    Text(
                        if (backlog.isEmpty()) "All work is scheduled" else "Long-press to drag onto the grid",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Icon(
                        if (open) Icons.Filled.KeyboardArrowDown else Icons.Filled.KeyboardArrowUp,
                        if (open) "Collapse backlog" else "Expand backlog",
                    )
                }
            }
            AnimatedVisibility(open && backlog.isNotEmpty()) {
                LazyRow(
                    contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(backlog, key = { it.id.value }) { view ->
                        BacklogChip(view, studio, drag, geometry, colors, onOpenTask, onDrop)
                    }
                }
            }
        }
    }
}

private class CoordsHolder {
    var coords: LayoutCoordinates? = null
}

@Composable
private fun BacklogChip(
    view: TaskView,
    studio: Studio,
    drag: DragState,
    geometry: GridGeometry,
    colors: StudioColors,
    onOpenTask: (TaskView) -> Unit,
    onDrop: () -> Unit,
) {
    val task = view.task
    val haptics = LocalHapticFeedback.current
    val holder = remember { CoordsHolder() }
    val score = studio.score(task.id)
    val assignee = studio.member(task.assigneeId)
    val currentOnDrop by rememberUpdatedState(onDrop)
    val canDrag = view.canSchedule
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 1.dp,
        modifier = Modifier
            .width(176.dp)
            .alpha(if (drag.taskId == task.id) 0.4f else 1f)
            .onGloballyPositioned { holder.coords = it }
            .testTag("backlog-${task.id.value}")
            .pointerInput(task.id) { detectTapGestures(onTap = { onOpenTask(view) }) }
            .then(
                if (canDrag) {
                    Modifier.pointerInput(task.id, geometry) {
                        detectDragGesturesAfterLongPress(
                            onDragStart = { local ->
                                val root = holder.coords?.localToRoot(local) ?: return@detectDragGesturesAfterLongPress
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                val h = geometry.heightFor(task.durationMinutes)
                                drag.start(
                                    id = task.id,
                                    duration = task.durationMinutes,
                                    pointerRoot = root,
                                    grabOffset = Offset(geometry.columnWidth / 2f, minOf(geometry.rowHeight / 2f, h / 2f)),
                                    size = Size(geometry.columnWidth, h),
                                    backlog = true,
                                )
                            },
                            onDrag = { change, _ ->
                                change.consume()
                                holder.coords?.let { drag.pointer = it.localToRoot(change.position) }
                            },
                            onDragEnd = { currentOnDrop() },
                            onDragCancel = { drag.clear() },
                        )
                    }
                } else {
                    Modifier
                },
            ),
    ) {
        Row(Modifier.height(60.dp)) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .width(6.dp)
                    .background(colors.urgency(score?.value ?: 0.0)),
            )
            Column(
                Modifier
                    .padding(horizontal = 8.dp, vertical = 6.dp)
                    .weight(1f),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(task.title, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    MemberAvatar(assignee, size = 18.dp)
                    Text(
                        "${task.priority.short} · ${Fmt.hours(task.durationMinutes)}" + (task.due?.let { " · due ${Fmt.dayShort(it.toLocalDate())}" } ?: ""),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}
