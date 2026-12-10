@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.teamscheduler.app.ui.reshuffle

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SwitchRow
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.reshuffle.PlanMetrics
import com.teamscheduler.engine.reshuffle.ReshuffleOptions
import com.teamscheduler.engine.reshuffle.ReshufflePlan
import com.teamscheduler.engine.reshuffle.TaskMove
import com.teamscheduler.engine.time.TimeSlot
import com.teamscheduler.engine.time.formatDuration
import kotlinx.coroutines.launch

/**
 * Smart reshuffle: choose what may move, preview the plan (metrics before → after, every move
 * with its reasons, what could not be placed), then apply it as a single undoable step.
 */
@Composable
fun ReshuffleSheet(studio: Studio, vm: SchedulerViewModel, onDismiss: () -> Unit) {
    val viewer = studio.viewer
    val mayReshuffleAll = AccessPolicy.canReshuffle(viewer, onlyOwn = false)
    var includeBacklog by remember { mutableStateOf(true) }
    var allowReassign by remember { mutableStateOf(false) }
    var rollForward by remember { mutableStateOf(true) }
    var respectAvailability by remember { mutableStateOf(true) }
    var onlyMine by remember { mutableStateOf(!mayReshuffleAll) }
    var plan by remember { mutableStateOf<ReshufflePlan?>(null) }
    var planning by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun options() = ReshuffleOptions(
        window = studio.week,
        includeBacklog = includeBacklog,
        allowReassign = allowReassign && mayReshuffleAll && !onlyMine,
        rollForwardMissed = rollForward,
        onlyMember = if (onlyMine || !mayReshuffleAll) viewer.id else null,
        respectAvailability = respectAvailability,
    )

    fun invalidate() {
        plan = null
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        val current = plan
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .padding(bottom = 8.dp),
        ) {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(AppIcons.Shuffle, null)
                Spacer(Modifier.width(10.dp))
                Column {
                    Text("Smart reshuffle", style = MaterialTheme.typography.titleLarge)
                    Text(Fmt.week(studio.week), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Text(
                "Keeps pinned, running and reviewed work in place, keeps every slot that is still valid, and re-slots the rest around hand-offs, deadlines, capacity and shared resources.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            SwitchRow("Place backlog tasks", includeBacklog, { includeBacklog = it; invalidate() }, subtitle = "Schedule unscheduled to-dos too")
            SwitchRow("Roll forward missed slots", rollForward, { rollForward = it; invalidate() }, subtitle = "To-dos whose slot passed without starting")
            SwitchRow("Respect working hours", respectAvailability, { respectAvailability = it; invalidate() })
            if (mayReshuffleAll) {
                SwitchRow("Only my tasks", onlyMine, { onlyMine = it; invalidate() })
                SwitchRow(
                    "Allow reassignment",
                    allowReassign && !onlyMine,
                    { allowReassign = it; invalidate() },
                    subtitle = "Move work to another person or agent when that fits better, and dispatch unassigned work",
                    enabled = !onlyMine,
                )
            }

            if (current != null) PlanPreview(studio, current)
        }
        // The action bar stays below the scrolling options and plan, so it never needs a scroll.
        HorizontalDivider()
        Row(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (current == null) {
                Button(
                    onClick = {
                        planning = true
                        scope.launch {
                            plan = vm.planReshuffle(options())
                            planning = false
                        }
                    },
                    enabled = !planning,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("reshuffle-preview"),
                ) {
                    if (planning) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                    } else {
                        Text("Preview plan")
                    }
                }
            } else {
                OutlinedButton(onClick = { invalidate() }) { Text("Change options") }
                Button(
                    enabled = !current.isNoop,
                    modifier = Modifier.testTag("reshuffle-apply"),
                    onClick = { if (vm.dispatch(Command.ApplyReshuffle(current))) onDismiss() },
                ) { Text(if (current.isNoop) "Nothing to move" else "Apply ${current.moves.size} move${if (current.moves.size == 1) "" else "s"}") }
            }
        }
    }
}

@Composable
private fun PlanPreview(studio: Studio, plan: ReshufflePlan) {
    Card(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                when {
                    plan.isNoop -> "Already the best arrangement"
                    plan.improved -> "This plan improves the week"
                    else -> "This plan tidies the week"
                },
                style = MaterialTheme.typography.titleMedium,
            )
            MetricsTable(plan.before, plan.after)
        }
    }
    if (plan.moves.isNotEmpty()) {
        SectionHeader("Moves · ${plan.moves.size}")
        plan.moves.forEach { MoveRow(studio, it) }
    }
    if (plan.unplaced.isNotEmpty()) {
        SectionHeader("Could not place · ${plan.unplaced.size}")
        plan.unplaced.forEach { u ->
            Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                Text(u.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                Text(u.reason, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
    if (plan.notes.isNotEmpty()) {
        SectionHeader("Notes")
        plan.notes.forEach { n ->
            Text("• $n", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp))
        }
    }
}

@Composable
private fun MetricsTable(before: PlanMetrics, after: PlanMetrics) {
    val colors = LocalStudioColors.current
    val rows = listOf(
        Triple("Errors", before.errors.toLong(), after.errors.toLong()),
        Triple("Warnings", before.warnings.toLong(), after.warnings.toLong()),
        Triple("Deadline misses", before.deadlineMisses.toLong(), after.deadlineMisses.toLong()),
        Triple("Lateness", before.latenessMinutes, after.latenessMinutes),
        Triple("Backlog", before.backlog.toLong(), after.backlog.toLong()),
    )
    rows.forEach { (label, b, a) ->
        val tone: Color = when {
            a < b -> colors.success
            a > b -> colors.error
            else -> MaterialTheme.colorScheme.onSurfaceVariant
        }
        val fmt: (Long) -> String = if (label == "Lateness") { v -> formatDuration(v) } else { v -> v.toString() }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Text(fmt(b), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("  →  ", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(fmt(a), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = tone)
        }
    }
}

@Composable
private fun MoveRow(studio: Studio, move: TaskMove) {
    val from = move.from?.let { Fmt.slot(TimeSlot.clamped(it, move.durationMinutes)) } ?: "Backlog"
    val to = Fmt.slot(TimeSlot.clamped(move.to, move.durationMinutes))
    Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                move.title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            MemberAvatar(studio.member(move.fromAssignee), size = 20.dp)
            if (move.fromAssignee != move.toAssignee) {
                Text(" → ", style = MaterialTheme.typography.labelSmall)
                MemberAvatar(studio.member(move.toAssignee), size = 20.dp)
            }
        }
        Text("$from  →  $to", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            move.reasons.forEach { Tag(it.label, color = MaterialTheme.colorScheme.primary) }
        }
        HorizontalDivider(Modifier.padding(top = 6.dp))
    }
}
