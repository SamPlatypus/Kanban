@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.teamscheduler.app.ui.board.BoardScreen
import com.teamscheduler.app.ui.board.DispatchSheet
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.conflicts.ConflictsScreen
import com.teamscheduler.app.ui.reshuffle.ReshuffleSheet
import com.teamscheduler.app.ui.settings.LensSheet
import com.teamscheduler.app.ui.settings.MemberEditorSheet
import com.teamscheduler.app.ui.settings.OnboardingScreen
import com.teamscheduler.app.ui.settings.PaletteEditorSheet
import com.teamscheduler.app.ui.settings.SeriesEditorSheet
import com.teamscheduler.app.ui.settings.SettingsScreen
import com.teamscheduler.app.ui.task.DayAgendaSheet
import com.teamscheduler.app.ui.task.TaskEditorSheet
import com.teamscheduler.app.ui.theme.TeamSchedulerTheme
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.ThemeSelection
import kotlinx.coroutines.launch

/** Theme + phase switch: loading spinner, onboarding, or the studio. */
@Composable
fun AppRoot(vm: SchedulerViewModel) {
    val ui by vm.state.collectAsStateWithLifecycle()
    val board = ui.board
    TeamSchedulerTheme(
        selection = board?.settings?.theme ?: ThemeSelection(),
        palettes = board?.allPalettes() ?: BuiltInPalettes.ALL,
    ) {
        when (ui.phase) {
            Phase.LOADING -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            Phase.ONBOARDING -> OnboardingScreen(vm, notice = ui.notice)
            Phase.READY -> if (board != null) StudioScaffold(vm, ui, board)
        }
    }
}

@Composable
private fun StudioScaffold(vm: SchedulerViewModel, ui: SchedulerUiState, board: BoardState) {
    val analysis by vm.analysis.collectAsStateWithLifecycle()
    val studio = remember(board, analysis, ui.now, ui.week) { Studio(board, analysis, ui.now, ui.week) }
    var tab by rememberSaveable { mutableStateOf(Tab.WEEK) }
    var sheet by remember { mutableStateOf<Sheet?>(null) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    LaunchedEffect(vm) {
        vm.events.collect { event ->
            when (event) {
                is UiEvent.Message -> scope.launch {
                    snackbar.currentSnackbarData?.dismiss()
                    val result = snackbar.showSnackbar(
                        message = event.text,
                        actionLabel = if (event.undoable) "Undo" else null,
                        withDismissAction = event.isError,
                        duration = if (event.isError) SnackbarDuration.Long else SnackbarDuration.Short,
                    )
                    if (result == SnackbarResult.ActionPerformed) vm.undo()
                }
            }
        }
    }

    BackHandler(enabled = tab != Tab.WEEK) { tab = Tab.WEEK }

    ui.notice?.let { notice ->
        AlertDialog(
            onDismissRequest = vm::dismissNotice,
            confirmButton = { TextButton(onClick = vm::dismissNotice) { Text("OK") } },
            title = { Text("Board restored") },
            text = { Text(notice) },
        )
    }

    Scaffold(
        topBar = {
            StudioTopBar(
                studio = studio,
                canUndo = ui.history.canUndo,
                canRedo = ui.history.canRedo,
                undoLabel = ui.history.undoLabel,
                redoLabel = ui.history.redoLabel,
                onUndo = vm::undo,
                onRedo = vm::redo,
                onLens = { sheet = Sheet.Lens },
            )
        },
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { t ->
                    val errors = studio.conflicts.errorCount
                    NavigationBarItem(
                        selected = tab == t,
                        onClick = { tab = t },
                        label = { Text(t.label) },
                        modifier = Modifier.testTag("tab-${t.name.lowercase()}"),
                        icon = {
                            if (t == Tab.CONFLICTS && errors > 0) {
                                BadgedBox(badge = { Badge { Text(errors.toString()) } }) { Icon(t.icon, null) }
                            } else {
                                Icon(t.icon, null)
                            }
                        },
                    )
                }
            }
        },
        floatingActionButton = {
            if (tab == Tab.BOARD) {
                if (studio.can(Permission.CREATE_TASK)) {
                    FloatingActionButton(
                        onClick = { sheet = Sheet.EditTask(null) },
                        modifier = Modifier.testTag("fab-new-task"),
                    ) { Icon(Icons.Filled.Add, "New task") }
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(
            Modifier
                .padding(padding)
                .fillMaxSize(),
        ) {
            when (tab) {
                Tab.WEEK -> com.teamscheduler.app.ui.week.WeekScreen(studio, vm, onOpen = { sheet = it })
                Tab.BOARD -> BoardScreen(studio, vm, onOpen = { sheet = it })
                Tab.CONFLICTS -> ConflictsScreen(
                    studio = studio,
                    vm = vm,
                    onOpen = { sheet = it },
                    onShowWeek = { week ->
                        vm.showWeek(week)
                        tab = Tab.WEEK
                    },
                )
                Tab.SETTINGS -> SettingsScreen(studio, vm, onOpen = { sheet = it })
            }
        }
    }

    val close = { sheet = null }
    when (val s = sheet) {
        null -> Unit
        is Sheet.EditTask -> TaskEditorSheet(studio, vm, s, onDismiss = close, onOpen = { sheet = it })
        Sheet.Reshuffle -> ReshuffleSheet(studio, vm, onDismiss = close)
        Sheet.Lens -> LensSheet(studio, vm, onDismiss = close)
        is Sheet.Day -> DayAgendaSheet(studio, s.date, onDismiss = close, onOpen = { sheet = it })
        is Sheet.EditMember -> MemberEditorSheet(studio, vm, s.memberId, onDismiss = close)
        is Sheet.EditSeries -> SeriesEditorSheet(studio, vm, s, onDismiss = close)
        is Sheet.EditPalette -> PaletteEditorSheet(studio, vm, s.paletteId, onDismiss = close)
        Sheet.Dispatch -> DispatchSheet(studio, vm, onDismiss = close)
    }
}

private val Tab.icon: ImageVector
    get() = when (this) {
        Tab.WEEK -> AppIcons.Week
        Tab.BOARD -> AppIcons.Board
        Tab.CONFLICTS -> Icons.Filled.Warning
        Tab.SETTINGS -> Icons.Filled.Settings
    }

@Composable
private fun StudioTopBar(
    studio: Studio,
    canUndo: Boolean,
    canRedo: Boolean,
    undoLabel: String?,
    redoLabel: String?,
    onUndo: () -> Unit,
    onRedo: () -> Unit,
    onLens: () -> Unit,
) {
    TopAppBar(
        colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.surface),
        title = {
            Row(
                Modifier
                    .clickable(onClick = onLens)
                    .padding(vertical = 4.dp)
                    .testTag("lens-switcher"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MemberAvatar(studio.viewer, size = 32.dp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f, fill = false)) {
                    Text(studio.lens.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        "${studio.viewer.role.label} lens · tap to switch",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
                Icon(Icons.Filled.ArrowDropDown, null)
            }
        },
        actions = {
            Row(horizontalArrangement = Arrangement.spacedBy(0.dp)) {
                IconButton(onClick = onUndo, enabled = canUndo) {
                    Icon(AppIcons.Undo, undoLabel?.let { "Undo $it" } ?: "Undo", modifier = Modifier.size(22.dp))
                }
                IconButton(onClick = onRedo, enabled = canRedo) {
                    Icon(AppIcons.Redo, redoLabel?.let { "Redo $it" } ?: "Redo", modifier = Modifier.size(22.dp))
                }
            }
        },
        windowInsets = TopAppBarDefaults.windowInsets,
    )
}
