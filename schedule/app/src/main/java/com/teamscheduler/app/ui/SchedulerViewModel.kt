package com.teamscheduler.app.ui

import android.content.ContentResolver
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.teamscheduler.app.data.BoardStore
import com.teamscheduler.app.data.LoadResult
import com.teamscheduler.engine.access.AgentQueue
import com.teamscheduler.engine.analysis.BoardAnalysis
import com.teamscheduler.engine.analysis.BoardAnalyzer
import com.teamscheduler.engine.analysis.PlacementProbe
import com.teamscheduler.engine.analysis.ProbeResult
import com.teamscheduler.engine.command.BoardReducer
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.command.History
import com.teamscheduler.engine.command.Outcome
import com.teamscheduler.engine.command.TaskDraft
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.schedule.Occupancy
import com.teamscheduler.engine.schedule.PlacementRules
import com.teamscheduler.engine.schedule.SlotFinder
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.dispatch.DispatchPlan
import com.teamscheduler.engine.dispatch.Dispatcher
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.IdGenerator
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.RandomIdGenerator
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.persist.SnapshotCodec
import com.teamscheduler.engine.persist.SnapshotException
import com.teamscheduler.engine.recurrence.AutomationProcessor
import com.teamscheduler.engine.recurrence.TaskSuggestion
import com.teamscheduler.engine.recurrence.TaskSuggestionEngine
import com.teamscheduler.engine.reshuffle.ReshuffleOptions
import com.teamscheduler.engine.reshuffle.ReshufflePlan
import com.teamscheduler.engine.reshuffle.SmartReshuffler
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WeekWindow
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDateTime

enum class Phase { LOADING, ONBOARDING, READY }

data class SchedulerUiState(
    val phase: Phase = Phase.LOADING,
    val board: BoardState? = null,
    val history: History = History(),
    val week: WeekWindow = WeekWindow.containing(LocalDateTime.now().toLocalDate()),
    val now: LocalDateTime = LocalDateTime.now(),
    val notice: String? = null,
)

sealed interface UiEvent {
    data class Message(val text: String, val isError: Boolean = false, val undoable: Boolean = false) : UiEvent
}

/**
 * Owns the board for the whole app: loads and saves it, routes every change through the
 * engine's reducer (with undo/redo), keeps derived analysis (scores, conflicts, workload) fresh
 * off the main thread, and runs the recurring-work automation once a minute.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SchedulerViewModel(
    private val store: BoardStore,
    private val clock: () -> LocalDateTime = { LocalDateTime.now().withSecond(0).withNano(0) },
    private val ids: IdGenerator = RandomIdGenerator,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val compute: CoroutineDispatcher = Dispatchers.Default,
    private val tickMillis: Long = 60_000L,
) : ViewModel() {

    private val reducer = BoardReducer(ids, clock)
    private val analyzer = BoardAnalyzer()
    private val probe = PlacementProbe()
    private val suggestions = TaskSuggestionEngine()
    private val automation = AutomationProcessor(ids)

    private val _state = MutableStateFlow(SchedulerUiState(now = clock(), week = WeekWindow.containing(clock().toLocalDate())))
    val state: StateFlow<SchedulerUiState> = _state.asStateFlow()

    private val _events = MutableSharedFlow<UiEvent>(extraBufferCapacity = 16)
    val events: SharedFlow<UiEvent> = _events.asSharedFlow()

    private val saves = Channel<BoardState>(Channel.CONFLATED)

    val analysis: StateFlow<BoardAnalysis?> = _state
        .map { s -> s.board?.let { Triple(it, s.week, s.now) } }
        .filterNotNull()
        .distinctUntilChanged()
        .mapLatest { (board, week, now) -> analyzer.analyze(board, now, week) }
        .flowOn(compute)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        viewModelScope.launch(io) {
            for (board in saves) {
                try {
                    store.save(board)
                } catch (e: Exception) {
                    _events.tryEmit(UiEvent.Message("Could not save: ${e.message}", isError = true))
                }
            }
        }
        viewModelScope.launch { load() }
        // The board is shared with Slipway: a change made there replaces the board shown here.
        store.onExternalChange { viewModelScope.launch { reload() } }
        if (tickMillis > 0) {
            viewModelScope.launch {
                while (true) {
                    delay(tickMillis)
                    tick()
                }
            }
        }
    }

    private suspend fun load() {
        val result = withContext(io) { store.load() }
        when (result) {
            LoadResult.Empty -> _state.value = _state.value.copy(phase = Phase.ONBOARDING)
            is LoadResult.Failed -> _state.value = _state.value.copy(
                phase = Phase.ONBOARDING,
                notice = "Your saved board could not be opened (${result.message}). Start fresh or import a backup.",
            )
            is LoadResult.Loaded -> {
                val notice = when {
                    result.fromBackup -> "Recovered your board from the last good backup."
                    result.snapshot.repairs.isNotEmpty() -> "Repaired ${result.snapshot.repairs.size} problem(s) in the saved board."
                    else -> null
                }
                val board = result.snapshot.state
                _state.value = _state.value.copy(
                    phase = Phase.READY,
                    board = board,
                    notice = notice,
                    week = WeekWindow.containing(clock().toLocalDate(), board.settings.grid.firstDayOfWeek),
                )
                tick()
            }
        }
    }

    /** The board changed in Slipway: show it as it is now. Undo history ends there, so undo never reverts it. */
    private suspend fun reload() {
        val result = withContext(io) { store.load() }
        if (result !is LoadResult.Loaded) return
        val board = result.snapshot.state
        val current = _state.value
        val firstDay = board.settings.grid.firstDayOfWeek
        val week = if (current.week.start.dayOfWeek == firstDay) current.week else WeekWindow.containing(current.week.start, firstDay)
        _state.value = current.copy(phase = Phase.READY, board = board, history = History(), week = week)
    }

    /** Advances the clock and lets automation materialize and auto-complete recurring work. */
    fun tick() {
        val now = clock()
        _state.value = _state.value.copy(now = now)
        if (_state.value.board != null) dispatch(Command.RunAutomation(now), announce = true)
    }

    fun dismissNotice() {
        _state.value = _state.value.copy(notice = null)
    }

    // ---- Changes ----

    /** Applies a command as the current lens's member. Returns true when it was accepted. */
    fun dispatch(command: Command, announce: Boolean = true): Boolean {
        val current = _state.value
        val board = current.board ?: return false
        return when (val out = reducer.reduce(board, command)) {
            is Outcome.Applied -> {
                if (out.state === board) return true
                val history = if (command.undoable) current.history.record(board, command.label) else current.history
                // Keep the visible week aligned with the configured first day of the week.
                val firstDay = out.state.settings.grid.firstDayOfWeek
                val week = if (current.week.start.dayOfWeek == firstDay) current.week else WeekWindow.containing(current.week.start, firstDay)
                _state.value = current.copy(board = out.state, history = history, week = week)
                saves.trySend(out.state)
                if (announce && out.message != null) {
                    _events.tryEmit(UiEvent.Message(out.message!!, undoable = command.undoable))
                }
                true
            }
            is Outcome.Rejected -> {
                if (announce) _events.tryEmit(UiEvent.Message(out.reason, isError = true))
                false
            }
        }
    }

    fun undo() = restore(redo = false)
    fun redo() = restore(redo = true)

    private fun restore(redo: Boolean) {
        val current = _state.value
        val board = current.board ?: return
        val step = if (redo) current.history.redo(board) else current.history.undo(board)
        val (history, entry) = step ?: return
        // View preferences (lens, theme, grid) are not part of undo.
        val restored = entry.state.copy(
            settings = board.settings,
            customPalettes = board.customPalettes,
            revision = board.revision + 1,
        )
        _state.value = current.copy(board = restored, history = history)
        saves.trySend(restored)
        _events.tryEmit(UiEvent.Message((if (redo) "Redid: " else "Undid: ") + entry.label))
    }

    // ---- Onboarding & data ----

    // The studio comes from Slipway: its apps are the tasks and its AI team the agents.
    fun startWithSample() = start(store.startOver(ownerName = null, empty = false))

    fun startEmpty(ownerName: String) = start(store.startOver(ownerName.trim(), empty = true))

    private fun start(board: BoardState) {
        _state.value = _state.value.copy(
            phase = Phase.READY,
            board = board,
            history = History(),
            notice = null,
            week = WeekWindow.containing(clock().toLocalDate(), board.settings.grid.firstDayOfWeek),
        )
        saves.trySend(board)
        tick()
    }

    fun resetBoard(sample: Boolean) {
        val fresh = store.startOver(ownerName = null, empty = !sample)
        val current = _state.value.board
        val keepTheme = current?.let { fresh.copy(customPalettes = it.customPalettes, settings = fresh.settings.copy(theme = it.settings.theme)) } ?: fresh
        dispatch(Command.ReplaceState(keepTheme, if (sample) "Loaded the studio from Slipway" else "Started an empty studio"))
        tick()
    }

    fun exportTo(resolver: ContentResolver, uri: Uri) {
        val board = _state.value.board ?: return
        viewModelScope.launch {
            val ok = withContext(io) {
                runCatching {
                    resolver.openOutputStream(uri, "wt")?.use { it.write(SnapshotCodec.encode(board, prettyPrint = true).toByteArray()) }
                        ?: error("Could not open the file")
                }
            }
            _events.tryEmit(
                ok.fold(
                    { UiEvent.Message("Backup saved (${board.tasks.size} tasks, ${board.members.size} members)") },
                    { UiEvent.Message("Export failed: ${it.message}", isError = true) },
                ),
            )
        }
    }

    fun importFrom(resolver: ContentResolver, uri: Uri) {
        viewModelScope.launch {
            val decoded = withContext(io) {
                runCatching {
                    val text = resolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } ?: error("Could not open the file")
                    store.importBoard(SnapshotCodec.decode(text).state)
                }
            }
            decoded.fold(
                { board ->
                    if (_state.value.board == null) start(board) else dispatch(Command.ReplaceState(board, "Imported backup"))
                },
                { e ->
                    val msg = if (e is SnapshotException) e.message else "Import failed: ${e.message}"
                    _events.tryEmit(UiEvent.Message(msg ?: "Import failed", isError = true))
                },
            )
        }
    }

    // ---- Navigation ----

    fun showWeek(week: WeekWindow) {
        _state.value = _state.value.copy(week = week)
        dispatch(Command.MaterializeRange(week.dateRange, clock()), announce = false)
    }

    fun shiftWeek(delta: Int) {
        val w = _state.value.week
        showWeek(WeekWindow(w.start.plusWeeks(delta.toLong())))
    }

    fun goToToday() {
        val first = _state.value.board?.settings?.grid?.firstDayOfWeek ?: java.time.DayOfWeek.MONDAY
        showWeek(WeekWindow.containing(clock().toLocalDate(), first))
    }

    // ---- Engine queries for the UI ----

    fun probe(taskId: TaskId, start: SlotStart, assigneeId: MemberId? = null): ProbeResult? {
        val board = _state.value.board ?: return null
        return probe.probe(board, taskId, start, assigneeId, _state.value.now)
    }

    fun suggest(query: String): List<TaskSuggestion> {
        val board = _state.value.board ?: return emptyList()
        return suggestions.suggest(board, query, _state.value.now)
    }

    suspend fun planReshuffle(options: ReshuffleOptions): ReshufflePlan? {
        val board = _state.value.board ?: return null
        val now = clock()
        return withContext(compute) { SmartReshuffler().plan(board, now, options) }
    }

    suspend fun planDispatch(): DispatchPlan? {
        val board = _state.value.board ?: return null
        val week = _state.value.week
        val now = clock()
        return withContext(compute) {
            val open = board.tasks.filter { it.assigneeId == null && it.isOpen }.map { it.id }
            Dispatcher().autoDispatch(board, open, week, now)
        }
    }

    /**
     * Earliest free slot for the task being edited: respects the assignee's hours, parallel
     * limits, exclusive resources and the end of its dependencies, from now up to two weeks out.
     */
    fun findSlot(draft: TaskDraft, taskId: TaskId?): SlotStart? {
        val board = _state.value.board ?: return null
        val now = clock()
        val base = taskId?.let { board.task(it) } ?: Task(id = TaskId("draft"), title = draft.title, createdAt = now)
        val task = base.copy(
            durationMinutes = Task.clampDuration(draft.durationMinutes),
            assigneeId = draft.assigneeId,
            resources = draft.resources,
            requiredSkills = draft.requiredSkills,
            dependsOn = draft.dependsOn,
            status = if (base.occupiesCalendar) base.status else TaskStatus.TODO,
        )
        val grid = board.settings.grid
        val depsEnd = draft.dependsOn.mapNotNull { board.task(it)?.slot?.endAbs }.maxOrNull() ?: Long.MIN_VALUE
        val from = maxOf(WallClock.ceilToStep(WallClock.absMinute(now), grid.slotMinutes), depsEnd)
        val until = from + 14L * MINUTES_PER_DAY
        val occupancy = Occupancy.of(board.tasks, board.memberMap(), except = setOfNotNull(taskId))
        return SlotFinder(grid.slotMinutes)
            .findEarliest(task, board.member(draft.assigneeId), occupancy, from, until, PlacementRules.forGrid(grid))
            ?.start
    }

    /** Who must approve [task] when its assignee finishes it, or null when it can close directly. */
    fun reviewerFor(task: Task): MemberId? {
        val board = _state.value.board ?: return null
        return automation.reviewerFor(task, board)
    }

    fun agentBrief(memberId: MemberId): String {
        val board = _state.value.board ?: return ""
        val scores = analysis.value?.scores.orEmpty()
        return AgentQueue.brief(board, memberId, scores, _state.value.now)
    }

    companion object {
        val Factory: ViewModelProvider.Factory = viewModelFactory {
            initializer {
                SchedulerViewModel(BoardStore())
            }
        }
    }
}
