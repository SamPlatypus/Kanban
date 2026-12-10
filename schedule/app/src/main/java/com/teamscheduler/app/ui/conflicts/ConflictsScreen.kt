@file:OptIn(ExperimentalLayoutApi::class)

package com.teamscheduler.app.ui.conflicts

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.EmptyState
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.components.severityColor
import com.teamscheduler.app.ui.components.severityIcon
import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.conflict.Conflict
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow

private enum class ConflictFilter(val label: String) {
    ALL("All"),
    ERRORS("Errors"),
    WARNINGS("Warnings"),
    CROSS("People × agents"),
    NOTES("Notes"),
}

/**
 * Every problem the detector found, scoped to the current lens: overlapping work across people
 * and agents, capacity, resources, hand-off order, deadlines and availability. Each card links to
 * the tasks involved and to the week it happens in; smart reshuffle is one tap away.
 */
@Composable
fun ConflictsScreen(
    studio: Studio,
    vm: SchedulerViewModel,
    onOpen: (Sheet) -> Unit,
    onShowWeek: (WeekWindow) -> Unit,
    modifier: Modifier = Modifier,
) {
    var filter by rememberSaveable { mutableStateOf(ConflictFilter.ALL) }
    val viewer = studio.viewer
    val relevant = remember(studio.conflicts, studio.views) {
        studio.conflicts.conflicts.filter { c ->
            viewer.id in c.memberIds || c.taskIds.any { id -> studio.viewById[id] != null }
        }
    }
    val shown = relevant
        .filter {
            when (filter) {
                ConflictFilter.ALL -> it.severity != Severity.INFO
                ConflictFilter.ERRORS -> it.severity == Severity.ERROR
                ConflictFilter.WARNINGS -> it.severity == Severity.WARNING
                ConflictFilter.CROSS -> it.crossKind
                ConflictFilter.NOTES -> it.severity == Severity.INFO
            }
        }
        .sortedWith(compareByDescending<Conflict> { it.severity.rank }.thenBy { it.range?.start ?: Long.MAX_VALUE })
    val canReshuffle = AccessPolicy.canReshuffle(viewer, onlyOwn = true)
    val firstDay = studio.board.settings.grid.firstDayOfWeek

    LazyColumn(
        modifier
            .fillMaxSize()
            .testTag("conflicts"),
        contentPadding = PaddingValues(bottom = 32.dp),
    ) {
        item {
            Card(
                Modifier
                    .fillMaxWidth()
                    .padding(12.dp),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val errors = relevant.count { it.severity == Severity.ERROR }
                    val warnings = relevant.count { it.severity == Severity.WARNING }
                    val cross = relevant.count { it.crossKind && it.severity != Severity.INFO }
                    Text(
                        if (errors + warnings == 0) "Schedule is clean" else "$errors error${if (errors == 1) "" else "s"} · $warnings warning${if (warnings == 1) "" else "s"}",
                        style = MaterialTheme.typography.titleLarge,
                    )
                    Text(
                        if (cross > 0) "$cross involve both people and AI agents." else "Checked overlaps, agent capacity, shared resources, hand-offs, deadlines and working hours.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (canReshuffle) {
                        Button(onClick = { onOpen(Sheet.Reshuffle) }, modifier = Modifier.testTag("open-reshuffle")) {
                            Icon(AppIcons.Shuffle, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Smart reshuffle")
                        }
                    }
                }
            }
        }
        item {
            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(ConflictFilter.entries) { f ->
                    val count = when (f) {
                        ConflictFilter.ALL -> relevant.count { it.severity != Severity.INFO }
                        ConflictFilter.ERRORS -> relevant.count { it.severity == Severity.ERROR }
                        ConflictFilter.WARNINGS -> relevant.count { it.severity == Severity.WARNING }
                        ConflictFilter.CROSS -> relevant.count { it.crossKind }
                        ConflictFilter.NOTES -> relevant.count { it.severity == Severity.INFO }
                    }
                    FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text("${f.label} $count") })
                }
            }
        }
        if (shown.isEmpty()) {
            item {
                EmptyState(
                    if (filter == ConflictFilter.ALL) "Nothing to fix" else "No ${filter.label.lowercase()}",
                    "Drag tasks on the week grid and conflicts will show up here as they happen.",
                )
            }
        }
        items(shown, key = { it.id }) { c ->
            ConflictCard(studio, c, onOpen = onOpen, onShowWeek = { date -> onShowWeek(WeekWindow.containing(date, firstDay)) })
        }
    }
}

@Composable
private fun ConflictCard(
    studio: Studio,
    conflict: Conflict,
    onOpen: (Sheet) -> Unit,
    onShowWeek: (java.time.LocalDate) -> Unit,
) {
    val tone = severityColor(conflict.severity)
    Card(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 5.dp),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(
                Modifier
                    .width(5.dp)
                    .fillMaxHeight()
                    .background(tone),
            )
            Column(
                Modifier
                    .padding(12.dp)
                    .weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(severityIcon(conflict.severity), conflict.severity.label, tint = tone, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(conflict.type.label, style = MaterialTheme.typography.labelMedium, color = tone, modifier = Modifier.weight(1f))
                    if (conflict.crossKind) Tag("People × agents", icon = AppIcons.Agent)
                }
                Text(conflict.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                Text(conflict.detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                conflict.range?.let {
                    Text(Fmt.range(it), style = MaterialTheme.typography.labelMedium)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    conflict.memberIds.mapNotNull { studio.member(it) }.forEach { m ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            MemberAvatar(m, size = 20.dp)
                            Spacer(Modifier.width(4.dp))
                            Text(m.name, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(0.dp)) {
                    conflict.taskIds.forEach { id ->
                        val view = studio.viewById[id]
                        AssistChip(
                            onClick = { if (view != null) onOpen(Sheet.EditTask(id)) },
                            enabled = view != null,
                            label = {
                                Text(
                                    view?.displayTitle ?: "Hidden task",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.width(140.dp),
                                )
                            },
                        )
                    }
                }
                conflict.range?.let { range ->
                    TextButton(onClick = { onShowWeek(WallClock.dateOf(range.start)) }, contentPadding = PaddingValues(0.dp)) {
                        Text("Show in week")
                    }
                }
            }
        }
    }
}
