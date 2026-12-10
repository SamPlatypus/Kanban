package com.teamscheduler.engine.command

import com.teamscheduler.engine.dispatch.DispatchPlan
import com.teamscheduler.engine.model.AssigneeConstraint
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.GridConfig
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility
import com.teamscheduler.engine.reshuffle.ReshufflePlan
import com.teamscheduler.engine.theme.Palette
import com.teamscheduler.engine.theme.ThemeSelection
import com.teamscheduler.engine.time.SlotStart
import java.time.LocalDateTime

/** Editable fields of a task, used by the create/edit form. */
data class TaskDraft(
    val title: String,
    val notes: String = "",
    val priority: Priority = Priority.P2,
    val assigneeId: MemberId? = null,
    val reviewerId: MemberId? = null,
    val durationMinutes: Int = 60,
    val start: SlotStart? = null,
    val due: LocalDateTime? = null,
    val dependsOn: Set<TaskId> = emptySet(),
    val resources: Set<String> = emptySet(),
    val requiredSkills: Set<String> = emptySet(),
    val assigneeConstraint: AssigneeConstraint = AssigneeConstraint.ANY,
    val pinned: Boolean = false,
    val visibility: Visibility = Visibility.TEAM,
    val autoComplete: AutoCompletePolicy = AutoCompletePolicy.MANUAL,
) {
    companion object {
        fun from(task: Task) = TaskDraft(
            title = task.title,
            notes = task.notes,
            priority = task.priority,
            assigneeId = task.assigneeId,
            reviewerId = task.reviewerId,
            durationMinutes = task.durationMinutes,
            start = task.start,
            due = task.due,
            dependsOn = task.dependsOn,
            resources = task.resources,
            requiredSkills = task.requiredSkills,
            assigneeConstraint = task.assigneeConstraint,
            pinned = task.pinned,
            visibility = task.visibility,
            autoComplete = task.autoComplete,
        )
    }
}

/** Every change to the board goes through one of these, so it can be validated, permission-checked and undone. */
sealed interface Command {
    /** Undoable commands are recorded in the history; view preferences are not. */
    val undoable: Boolean get() = true
    val label: String

    data class CreateTask(val draft: TaskDraft) : Command {
        override val label get() = "Create task"
    }

    data class UpdateTask(val taskId: TaskId, val draft: TaskDraft) : Command {
        override val label get() = "Edit task"
    }

    data class DeleteTask(val taskId: TaskId) : Command {
        override val label get() = "Delete task"
    }

    /** Drag-and-drop onto the grid, optionally handing the task to someone else. */
    data class PlaceTask(val taskId: TaskId, val start: SlotStart, val assigneeId: MemberId? = null) : Command {
        override val label get() = "Move task"
    }

    data class UnscheduleTask(val taskId: TaskId) : Command {
        override val label get() = "Unschedule task"
    }

    data class ResizeTask(val taskId: TaskId, val durationMinutes: Int) : Command {
        override val label get() = "Resize task"
    }

    data class AssignTask(val taskId: TaskId, val assigneeId: MemberId?) : Command {
        override val label get() = "Reassign task"
    }

    data class ChangeStatus(val taskId: TaskId, val status: TaskStatus, val note: String = "") : Command {
        override val label get() = "Change status"
    }

    data class SetPinned(val taskId: TaskId, val pinned: Boolean) : Command {
        override val label get() = if (pinned) "Pin task" else "Unpin task"
    }

    data class ApplyReshuffle(val plan: ReshufflePlan) : Command {
        override val label get() = "Smart reshuffle"
    }

    data class ApplyDispatch(val plan: DispatchPlan) : Command {
        override val label get() = "Auto-dispatch"
    }

    data class UpsertMember(val member: Member) : Command {
        override val label get() = "Save member"
    }

    data class SetMemberActive(val memberId: MemberId, val active: Boolean) : Command {
        override val label get() = if (active) "Reactivate member" else "Deactivate member"
    }

    data class RemoveMember(val memberId: MemberId) : Command {
        override val label get() = "Remove member"
    }

    data class UpsertSeries(val series: RecurringSeries) : Command {
        override val label get() = "Save recurring task"
    }

    data class DeleteSeries(val seriesId: SeriesId, val removeOpenInstances: Boolean = true) : Command {
        override val label get() = "Delete recurring task"
    }

    data class SetSeriesPaused(val seriesId: SeriesId, val paused: Boolean) : Command {
        override val label get() = if (paused) "Pause recurring task" else "Resume recurring task"
    }

    data class SetViewer(val memberId: MemberId) : Command {
        override val undoable get() = false
        override val label get() = "Switch view"
    }

    data class SetFocus(val focus: Boolean) : Command {
        override val undoable get() = false
        override val label get() = "Toggle focus"
    }

    data class SetTheme(val selection: ThemeSelection) : Command {
        override val undoable get() = false
        override val label get() = "Change theme"
    }

    data class SavePalette(val palette: Palette) : Command {
        override val undoable get() = false
        override val label get() = "Save palette"
    }

    data class DeletePalette(val paletteId: String) : Command {
        override val undoable get() = false
        override val label get() = "Delete palette"
    }

    data class UpdateGrid(val config: GridConfig) : Command {
        override val undoable get() = false
        override val label get() = "Grid settings"
    }

    /** Materialize recurring work and apply auto-complete policies. */
    data class RunAutomation(val now: LocalDateTime) : Command {
        override val undoable get() = false
        override val label get() = "Automation"
    }

    /** Make sure recurring work exists for a window the user is looking at (e.g. a future week). */
    data class MaterializeRange(val range: com.teamscheduler.engine.time.DateRange, val now: LocalDateTime) : Command {
        override val undoable get() = false
        override val label get() = "Plan recurring work"
    }

    /** Replace everything (import a backup, reset to sample or empty studio). */
    data class ReplaceState(val state: BoardState, val reason: String) : Command {
        override val label get() = reason
    }
}

sealed interface Outcome {
    data class Applied(
        val state: BoardState,
        val message: String? = null,
        /** Task the UI should highlight or scroll to. */
        val focusTaskId: TaskId? = null,
    ) : Outcome

    data class Rejected(val reason: String) : Outcome
}

/** Immutable undo/redo stacks of whole board states (cheap thanks to structural sharing). */
data class History(
    val past: List<Entry> = emptyList(),
    val future: List<Entry> = emptyList(),
    val limit: Int = 50,
) {
    data class Entry(val state: BoardState, val label: String)

    val canUndo: Boolean get() = past.isNotEmpty()
    val canRedo: Boolean get() = future.isNotEmpty()
    val undoLabel: String? get() = past.lastOrNull()?.label
    val redoLabel: String? get() = future.lastOrNull()?.label

    fun record(before: BoardState, label: String): History =
        copy(past = (past + Entry(before, label)).takeLast(limit), future = emptyList())

    /** Returns the history and the state to restore, or null when nothing to undo. */
    fun undo(current: BoardState): Pair<History, Entry>? {
        val entry = past.lastOrNull() ?: return null
        return copy(past = past.dropLast(1), future = future + Entry(current, entry.label)) to entry
    }

    fun redo(current: BoardState): Pair<History, Entry>? {
        val entry = future.lastOrNull() ?: return null
        return copy(past = (past + Entry(current, entry.label)).takeLast(limit), future = future.dropLast(1)) to entry
    }
}
