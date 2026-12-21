package com.teamscheduler.app.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SegmentedChoice
import com.teamscheduler.app.ui.components.Stepper
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.theme.toColor
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.recurrence.SeriesAnalytics
import com.teamscheduler.engine.theme.DarkMode
import com.teamscheduler.engine.theme.Palette
import com.teamscheduler.engine.theme.PaletteKind
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import java.time.DayOfWeek

/** Studio settings: palettes, calendar grid, team, recurring work and offline backups. */
@Composable
fun SettingsScreen(studio: Studio, vm: SchedulerViewModel, onOpen: (Sheet) -> Unit, modifier: Modifier = Modifier) {
    val board = studio.board
    val settings = board.settings
    val context = LocalContext.current
    val dark = com.teamscheduler.app.ui.theme.LocalStudioColors.current.isDark
    var confirmReset by remember { mutableStateOf<Boolean?>(null) }

    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) vm.exportTo(context.contentResolver, uri)
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) vm.importFrom(context.contentResolver, uri)
    }

    LazyColumn(
        modifier
            .fillMaxSize()
            .testTag("settings"),
        contentPadding = PaddingValues(bottom = 32.dp),
    ) {
        item { SectionHeader("Colour palette") }
        item {
            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(board.allPalettes(), key = { it.id }) { palette ->
                    PaletteCard(
                        palette = palette,
                        dark = dark,
                        selected = palette.id == settings.theme.paletteId,
                        onSelect = { vm.dispatch(Command.SetTheme(settings.theme.copy(paletteId = palette.id)), announce = false) },
                        onEdit = if (palette.kind == PaletteKind.CUSTOM) ({ onOpen(Sheet.EditPalette(palette.id)) }) else null,
                    )
                }
                item {
                    Card(
                        Modifier
                            .width(132.dp)
                            .height(132.dp)
                            .clickable { onOpen(Sheet.EditPalette(null)) }
                            .testTag("new-palette"),
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                    ) {
                        Column(
                            Modifier.fillMaxSize(),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center,
                        ) {
                            Icon(AppIcons.Palette, null)
                            Spacer(Modifier.height(6.dp))
                            Text("Custom…", style = MaterialTheme.typography.labelLarge)
                        }
                    }
                }
            }
        }
        item {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                Text("Appearance", style = MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(6.dp))
                SegmentedChoice(
                    options = DarkMode.entries,
                    selected = settings.theme.darkMode,
                    label = { it.label },
                    onSelect = { vm.dispatch(Command.SetTheme(settings.theme.copy(darkMode = it)), announce = false) },
                )
            }
        }

        item { SectionHeader("Calendar grid") }
        item { GridSettings(settings.grid) { vm.dispatch(Command.UpdateGrid(it), announce = false) } }

        item {
            SectionHeader("Team · ${board.members.size}") {
                if (studio.can(Permission.MANAGE_MEMBERS)) {
                    TextButton(onClick = { onOpen(Sheet.EditMember(null)) }) {
                        Icon(Icons.Filled.Add, null, Modifier.size(18.dp))
                        Text("Add")
                    }
                }
            }
        }
        items(board.members.sortedWith(compareBy<Member>({ !it.active }, { it.kind.ordinal }, { it.name })), key = { "m-${it.id.value}" }) { m ->
            ListItem(
                leadingContent = { MemberAvatar(m, size = 36.dp) },
                headlineContent = { Text(m.name + if (!m.active) " (inactive)" else "") },
                supportingContent = {
                    Text(
                        buildString {
                            append(m.role.label)
                            if (m.skills.isNotEmpty()) {
                                append(" · ").append(Skills.labels(m.skills).joinToString(", "))
                            } else if (m.isAgent) {
                                append(" · No skills yet")
                            }
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                },
                trailingContent = {
                    if (m.id == studio.viewer.id) Tag("You're viewing as")
                },
                modifier = Modifier.clickable(enabled = studio.can(Permission.MANAGE_MEMBERS)) { onOpen(Sheet.EditMember(m.id)) },
            )
        }

        item {
            SectionHeader("Recurring work · ${board.series.size}") {
                if (studio.can(Permission.MANAGE_SERIES)) {
                    TextButton(onClick = { onOpen(Sheet.EditSeries(null)) }) {
                        Icon(Icons.Filled.Add, null, Modifier.size(18.dp))
                        Text("Add")
                    }
                }
            }
        }
        if (board.series.isEmpty()) {
            item {
                Text(
                    "Recurring tasks repeat on a schedule and can complete, skip or carry over on their own when their slot ends.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }
        }
        items(board.series, key = { "s-${it.id.value}" }) { s ->
            val stats = remember(board, s) { SeriesAnalytics.stats(board, s, studio.today) }
            ListItem(
                leadingContent = { MemberAvatar(studio.member(s.assigneeId), size = 36.dp) },
                headlineContent = { Text(s.title + if (s.paused) " (paused)" else "") },
                supportingContent = {
                    Text(
                        buildString {
                            append(s.rule.describe()).append(" at ").append(Fmt.time(s.startMinute))
                            append(" · ").append(s.autoComplete.label)
                            stats.nextDate?.let { append("\nNext ").append(Fmt.date(it)) }
                            stats.completionRate?.let { append(" · ${Fmt.percent(it)} done") }
                            if (stats.streak > 1) append(" · ${stats.streak} in a row")
                        },
                    )
                },
                modifier = Modifier.clickable(enabled = studio.can(Permission.MANAGE_SERIES)) { onOpen(Sheet.EditSeries(s.id)) },
            )
        }

        item { SectionHeader("Data") }
        item {
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Everything stays on this device. Back up to a file you control, or restore one.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { exportLauncher.launch("team-scheduler-${Fmt.iso(studio.today)}.json") }) {
                        Icon(AppIcons.Download, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Export")
                    }
                    OutlinedButton(onClick = { importLauncher.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) }) {
                        Icon(AppIcons.Upload, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Import")
                    }
                }
                if (studio.can(Permission.MANAGE_MEMBERS)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { confirmReset = true }) { Text("Load sample studio") }
                        TextButton(onClick = { confirmReset = false }) { Text("Start empty") }
                    }
                }
                Text(
                    buildString {
                        append("${board.tasks.size} tasks · ${board.series.size} recurring · revision ${board.revision}")
                        settings.lastAutomationRun?.let { append("\nAutomation last ran ").append(Fmt.dateTime(it)) }
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    confirmReset?.let { sample ->
        AlertDialog(
            onDismissRequest = { confirmReset = null },
            title = { Text(if (sample) "Load the sample studio?" else "Start an empty studio?") },
            text = { Text("This replaces the current board. You can undo it right after, or export a backup first.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmReset = null
                    vm.resetBoard(sample)
                }) { Text("Replace") }
            },
            dismissButton = { TextButton(onClick = { confirmReset = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PaletteCard(palette: Palette, dark: Boolean, selected: Boolean, onSelect: () -> Unit, onEdit: (() -> Unit)?) {
    val scheme = palette.scheme(dark)
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier
            .width(132.dp)
            .clip(shape)
            .border(if (selected) 3.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, shape)
            .background(scheme.background.toColor())
            .clickable(onClick = onSelect)
            .padding(10.dp)
            .testTag("palette-${palette.id}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                palette.name,
                color = scheme.onBackground.toColor(),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (selected) Icon(Icons.Filled.Check, "Selected", tint = scheme.primary.toColor(), modifier = Modifier.size(16.dp))
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(28.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(scheme.surface.toColor()),
            contentAlignment = Alignment.CenterStart,
        ) {
            Box(
                Modifier
                    .padding(start = 6.dp)
                    .size(width = 44.dp, height = 14.dp)
                    .clip(RoundedCornerShape(7.dp))
                    .background(scheme.primary.toColor()),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            scheme.urgency.forEach { c ->
                Box(
                    Modifier
                        .weight(1f)
                        .height(12.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(c.toColor()),
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
            scheme.members.take(6).forEach { c ->
                Box(
                    Modifier
                        .size(12.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(c.toColor()),
                )
            }
            Spacer(Modifier.weight(1f))
            if (onEdit != null) {
                Icon(
                    Icons.Filled.Edit,
                    "Edit ${palette.name}",
                    tint = scheme.onBackground.toColor(),
                    modifier = Modifier
                        .size(18.dp)
                        .clickable(onClick = onEdit),
                )
            }
        }
    }
}

@Composable
private fun GridSettings(grid: GridConfig, onChange: (GridConfig) -> Unit) {
    fun tryChange(block: () -> GridConfig) {
        runCatching(block).getOrNull()?.let(onChange)
    }
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Stepper(
            label = "Day starts",
            valueText = Fmt.time(grid.dayStartMinute),
            onDecrement = { tryChange { grid.copy(dayStartMinute = grid.dayStartMinute - 60) } },
            onIncrement = { tryChange { grid.copy(dayStartMinute = grid.dayStartMinute + 60) } },
            canDecrement = grid.dayStartMinute >= 60,
            canIncrement = grid.dayStartMinute + 120 <= grid.dayEndMinute,
        )
        Stepper(
            label = "Day ends",
            valueText = Fmt.time(grid.dayEndMinute),
            onDecrement = { tryChange { grid.copy(dayEndMinute = grid.dayEndMinute - 60) } },
            onIncrement = { tryChange { grid.copy(dayEndMinute = grid.dayEndMinute + 60) } },
            canDecrement = grid.dayEndMinute - 120 >= grid.dayStartMinute,
            canIncrement = grid.dayEndMinute + 60 <= MINUTES_PER_DAY,
        )
        Text("Slot size", style = MaterialTheme.typography.labelLarge)
        SegmentedChoice(
            options = GridConfig.ALLOWED_SLOTS,
            selected = grid.slotMinutes,
            label = { "$it min" },
            onSelect = { minutes -> tryChange { grid.copy(slotMinutes = minutes) } },
        )
        Text("Days on screen", style = MaterialTheme.typography.labelLarge)
        SegmentedChoice(
            options = listOf(1, 3, 5, 7),
            selected = grid.daysVisible,
            label = { "$it" },
            onSelect = { days -> tryChange { grid.copy(daysVisible = days) } },
        )
        Text("Week starts on", style = MaterialTheme.typography.labelLarge)
        SegmentedChoice(
            options = listOf(DayOfWeek.MONDAY, DayOfWeek.SUNDAY, DayOfWeek.SATURDAY),
            selected = grid.firstDayOfWeek,
            label = { it.getDisplayName(java.time.format.TextStyle.FULL, java.util.Locale.getDefault()) },
            onSelect = { day -> tryChange { grid.copy(weekStartsOn = day.value) } },
        )
    }
}
