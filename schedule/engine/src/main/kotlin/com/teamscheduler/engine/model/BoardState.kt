package com.teamscheduler.engine.model

import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.Palette
import com.teamscheduler.engine.theme.ThemeSelection
import com.teamscheduler.engine.time.LocalDateTimeSerializer
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.LocalDateTime

/** Display configuration for the weekly grid. */
@Serializable
data class GridConfig(
    val dayStartMinute: Int = 7 * 60,
    val dayEndMinute: Int = 22 * 60,
    val slotMinutes: Int = 30,
    /** ISO day number the week starts on (1 = Monday). */
    val weekStartsOn: Int = 1,
    /** How many day columns fit on screen at once (1, 3, 5 or 7); the rest scroll sideways. */
    val daysVisible: Int = 3,
) {
    init {
        require(slotMinutes in ALLOWED_SLOTS) { "slotMinutes must be one of $ALLOWED_SLOTS" }
        require(dayStartMinute in 0 until MINUTES_PER_DAY) { "dayStart outside day" }
        require(dayEndMinute in (dayStartMinute + slotMinutes)..MINUTES_PER_DAY) { "dayEnd must follow dayStart" }
        require((dayEndMinute - dayStartMinute) % slotMinutes == 0) { "day span must be a whole number of slots" }
        require(weekStartsOn in 1..7) { "weekStartsOn must be ISO 1..7" }
        require(daysVisible in 1..7) { "daysVisible must be 1..7" }
    }

    val firstDayOfWeek: DayOfWeek get() = DayOfWeek.of(weekStartsOn)
    val rowCount: Int get() = (dayEndMinute - dayStartMinute) / slotMinutes

    companion object {
        val ALLOWED_SLOTS = listOf(15, 30, 60)
    }
}

@Serializable
data class BoardSettings(
    /** Whose eyes the app currently looks through (role-based lens). */
    val viewerId: MemberId,
    /** When true the lens shows only the viewer's own work plus its direct context. */
    val focusMode: Boolean = false,
    val grid: GridConfig = GridConfig(),
    val theme: ThemeSelection = ThemeSelection(),
    @Serializable(with = LocalDateTimeSerializer::class) val lastAutomationRun: LocalDateTime? = null,
)

/** The whole persisted world. Immutable: every edit produces a new state through the reducer. */
@Serializable
data class BoardState(
    val schemaVersion: Int = CURRENT_SCHEMA,
    val members: List<Member>,
    val tasks: List<Task> = emptyList(),
    val series: List<RecurringSeries> = emptyList(),
    val customPalettes: List<Palette> = emptyList(),
    val settings: BoardSettings,
    val revision: Long = 0,
) {
    fun member(id: MemberId?): Member? = id?.let { mid -> members.firstOrNull { it.id == mid } }
    fun task(id: TaskId): Task? = tasks.firstOrNull { it.id == id }
    fun series(id: SeriesId): RecurringSeries? = series.firstOrNull { it.id == id }

    val viewer: Member? get() = member(settings.viewerId)

    val owner: Member? get() = members.firstOrNull { it.role == Role.OWNER && it.active } ?: members.firstOrNull { it.role == Role.OWNER }

    fun memberMap(): Map<MemberId, Member> = members.associateBy { it.id }
    fun taskMap(): Map<TaskId, Task> = tasks.associateBy { it.id }

    fun allPalettes(): List<Palette> = BuiltInPalettes.ALL + customPalettes

    fun activePalette(): Palette =
        allPalettes().firstOrNull { it.id == settings.theme.paletteId } ?: BuiltInPalettes.FOREST

    fun replaceTask(task: Task): BoardState = copy(tasks = tasks.map { if (it.id == task.id) task else it })

    fun replaceTasks(updated: Collection<Task>): BoardState {
        if (updated.isEmpty()) return this
        val byId = updated.associateBy { it.id }
        return copy(tasks = tasks.map { byId[it.id] ?: it })
    }

    companion object {
        const val CURRENT_SCHEMA = 1
    }
}
