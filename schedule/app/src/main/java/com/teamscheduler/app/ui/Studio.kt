package com.teamscheduler.app.ui

import androidx.compose.runtime.Immutable
import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.access.LensInfo
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.access.TaskView
import com.teamscheduler.engine.access.ViewProjection
import com.teamscheduler.engine.analysis.BoardAnalysis
import com.teamscheduler.engine.conflict.ConflictIndex
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.priority.PriorityScore
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDate
import java.time.LocalDateTime

/**
 * Everything a screen needs to draw the board through the current lens, computed once per
 * change: the projected task views, the latest analysis and the viewer's permissions.
 */
@Immutable
class Studio(
    val board: BoardState,
    val analysis: BoardAnalysis?,
    val now: LocalDateTime,
    val week: WeekWindow,
) {
    val viewer: Member = board.viewer ?: board.owner ?: board.members.first()
    val focus: Boolean = board.settings.focusMode
    val lens: LensInfo = LensInfo(viewer, focus)
    val views: List<TaskView> = ViewProjection.project(board, viewer, focus)
    val viewById: Map<TaskId, TaskView> = views.associateBy { it.id }
    val members: Map<MemberId, Member> = board.memberMap()
    val conflicts: ConflictIndex = analysis?.conflicts ?: ConflictIndex(emptyList())
    val today: LocalDate = now.toLocalDate()

    fun score(id: TaskId): PriorityScore? = analysis?.scores?.get(id)

    fun member(id: MemberId?): Member? = id?.let { members[it] }

    fun task(id: TaskId): Task? = board.task(id)

    fun can(permission: Permission): Boolean = AccessPolicy.has(viewer, permission)

    val isOwner: Boolean get() = can(Permission.MANAGE_MEMBERS)
}

/** Modal surfaces layered over the tabs. */
sealed interface Sheet {
    data class EditTask(
        val taskId: TaskId?,
        val start: SlotStart? = null,
        val assigneeId: MemberId? = null,
    ) : Sheet

    data object Reshuffle : Sheet

    data object Lens : Sheet

    data class Day(val date: LocalDate) : Sheet

    data class EditMember(val memberId: MemberId?) : Sheet

    data class EditSeries(val seriesId: SeriesId?, val fromTask: TaskId? = null) : Sheet

    data class EditPalette(val paletteId: String?) : Sheet

    data object Dispatch : Sheet
}

enum class Tab(val label: String) { WEEK("Week"), BOARD("Board"), CONFLICTS("Conflicts"), SETTINGS("Studio") }
