package com.teamscheduler.app.ui.board

import android.content.Intent
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import com.teamscheduler.app.ui.components.EmptyState
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.LoadBar
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.components.severityColor
import com.teamscheduler.app.ui.task.statusActionLabel
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.access.AgentQueue
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.access.QueueEntry
import com.teamscheduler.engine.access.QueueState
import com.teamscheduler.engine.access.StatusMachine
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus

private enum class KindFilter(val label: String) { ALL("Everyone"), PEOPLE("People"), AGENTS("Agents") }

/**
 * Dispatcher board: one lane per member (people and AI agents) with their execution queue,
 * workload for the visible week, a review inbox and the unassigned pool with auto-dispatch.
 * Agent lenses collapse to their own queue and can share a plain-text brief.
 */
@Composable
fun BoardScreen(studio: Studio, vm: SchedulerViewModel, onOpen: (Sheet) -> Unit, modifier: Modifier = Modifier) {
    val board = studio.board
    val viewer = studio.viewer
    val scores = studio.analysis?.scores.orEmpty()
    var filter by rememberSaveable { mutableStateOf(KindFilter.ALL) }
    val ownOnly = viewer.isAgent || studio.focus || !studio.can(Permission.VIEW_TEAM)

    val lanes = remember(board, filter, ownOnly, viewer) {
        board.members
            .filter { it.active }
            .filter { if (ownOnly) it.id == viewer.id else true }
            .filter {
                when (filter) {
                    KindFilter.ALL -> true
                    KindFilter.PEOPLE -> it.kind == MemberKind.HUMAN
                    KindFilter.AGENTS -> it.kind == MemberKind.AI_AGENT
                }
            }
            .sortedWith(compareBy<Member>({ it.id != viewer.id }, { it.kind.ordinal }, { it.name }))
    }
    val inbox = remember(board, viewer) { AgentQueue.reviewInbox(board, viewer.id) }
    val unassigned = remember(studio.views) {
        studio.views.filter { !it.redacted && it.task.isOpen && it.task.assigneeId == null }.map { it.task }
            .sortedByDescending { scores[it.id]?.value ?: 0.0 }
    }

    LazyColumn(
        modifier
            .fillMaxSize()
            .testTag("board"),
        contentPadding = PaddingValues(bottom = 96.dp),
    ) {
        item { BoardSummary(studio, unassignedCount = unassigned.size, reviewCount = inbox.size) }
        if (!ownOnly) {
            item {
                LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(KindFilter.entries) { f ->
                        FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text(f.label) })
                    }
                }
            }
        }
        if (inbox.isNotEmpty()) {
            item { SectionHeader("Review inbox · ${inbox.size}") }
            items(inbox, key = { "review-${it.id.value}" }) { task ->
                ReviewCard(studio, vm, task, onOpen)
            }
        }
        if (!ownOnly && unassigned.isNotEmpty()) {
            item {
                SectionHeader("Unassigned · ${unassigned.size}") {
                    if (studio.can(Permission.ASSIGN_ANY)) {
                        FilledTonalButton(onClick = { onOpen(Sheet.Dispatch) }, modifier = Modifier.testTag("auto-dispatch")) {
                            Icon(AppIcons.Bolt, null, Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Auto-dispatch")
                        }
                    }
                }
            }
            items(unassigned.take(6), key = { "pool-${it.id.value}" }) { task ->
                QueueCard(studio, vm, QueueEntry(task, QueueState.READY, emptyList(), scores[task.id]?.value ?: 0.0), onOpen)
            }
            if (unassigned.size > 6) {
                item {
                    Text(
                        "+${unassigned.size - 6} more in the backlog",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
            }
        }
        lanes.forEach { member ->
            item(key = "lane-${member.id.value}") { MemberLane(studio, vm, member, onOpen) }
        }
        if (lanes.isEmpty()) {
            item { EmptyState("No one here", "No active members match this filter.") }
        }
    }
}

@Composable
private fun BoardSummary(studio: Studio, unassignedCount: Int, reviewCount: Int) {
    val open = studio.views.count { !it.redacted && it.task.isOpen }
    val running = studio.views.count { it.task.status == TaskStatus.IN_PROGRESS }
    val conflicts = studio.conflicts
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Stat("Open", open.toString(), Modifier.weight(1f))
        Stat("Running", running.toString(), Modifier.weight(1f))
        Stat("Review", reviewCount.toString(), Modifier.weight(1f))
        if (!studio.viewer.isAgent) Stat("Pool", unassignedCount.toString(), Modifier.weight(1f))
        Stat(
            "Conflicts",
            conflicts.errorCount.toString(),
            Modifier.weight(1f),
            tone = if (conflicts.errorCount > 0) LocalStudioColors.current.error else null,
        )
    }
}

@Composable
private fun Stat(label: String, value: String, modifier: Modifier = Modifier, tone: androidx.compose.ui.graphics.Color? = null) {
    Card(
        modifier,
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
            Text(value, style = MaterialTheme.typography.titleLarge, color = tone ?: MaterialTheme.colorScheme.onSurface)
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
    }
}

@Composable
private fun MemberLane(studio: Studio, vm: SchedulerViewModel, member: Member, onOpen: (Sheet) -> Unit) {
    val context = LocalContext.current
    val scores = studio.analysis?.scores.orEmpty()
    val queue = remember(studio.board, member, scores) { AgentQueue.build(studio.board, member.id, scores) }
    val load = studio.analysis?.loads?.get(member.id)
    var expanded by rememberSaveable(member.id.value) { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val shown = if (expanded) queue else queue.take(4)

    Card(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .testTag("lane-${member.id.value}"),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.padding(vertical = 10.dp)) {
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                MemberAvatar(member, size = 36.dp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(member.name, style = MaterialTheme.typography.titleMedium)
                    Text(
                        buildString {
                            append(member.role.label)
                            if (member.isAgent) {
                                member.agent?.engine?.takeIf { it.isNotBlank() }?.let { append(" · ").append(it) }
                                if (member.maxConcurrent > 1) append(" · ${member.maxConcurrent} parallel")
                            }
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (load != null && (load.errors > 0 || load.warnings > 0)) {
                    Text(
                        if (load.errors > 0) "${load.errors} conflict${if (load.errors == 1) "" else "s"}" else "${load.warnings} warning${if (load.warnings == 1) "" else "s"}",
                        style = MaterialTheme.typography.labelSmall,
                        color = severityColor(if (load.errors > 0) Severity.ERROR else Severity.WARNING),
                    )
                }
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${member.name}") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(
                            text = { Text("Share ${if (member.isAgent) "agent brief" else "queue"}") },
                            leadingIcon = { Icon(Icons.Filled.Share, null) },
                            onClick = {
                                menu = false
                                val brief = vm.agentBrief(member.id)
                                val send = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_SUBJECT, "${member.name} — task brief")
                                    putExtra(Intent.EXTRA_TEXT, brief)
                                }
                                context.startActivity(Intent.createChooser(send, "Share brief"))
                            },
                        )
                        if (studio.viewer.id != member.id) {
                            DropdownMenuItem(
                                text = { Text("View as ${member.name}") },
                                leadingIcon = { Icon(AppIcons.Eye, null) },
                                onClick = {
                                    menu = false
                                    vm.dispatch(Command.SetViewer(member.id))
                                },
                            )
                        }
                        if (studio.can(Permission.MANAGE_MEMBERS)) {
                            DropdownMenuItem(
                                text = { Text("Edit member") },
                                onClick = {
                                    menu = false
                                    onOpen(Sheet.EditMember(member.id))
                                },
                            )
                        }
                    }
                }
            }
            if (load != null) {
                Row(
                    Modifier
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    LoadBar(load.ratio, Modifier.weight(1f))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "${Fmt.hours(load.bookedMinutes)} / ${Fmt.hours(load.capacityMinutes)} this week",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            if (queue.isEmpty()) {
                Text(
                    "Queue is empty.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
            }
            shown.forEach { entry -> QueueCard(studio, vm, entry, onOpen) }
            if (queue.size > 4) {
                TextButton(onClick = { expanded = !expanded }, modifier = Modifier.padding(horizontal = 4.dp)) {
                    Text(if (expanded) "Show less" else "Show all ${queue.size}")
                }
            }
        }
    }
}

@Composable
private fun QueueCard(studio: Studio, vm: SchedulerViewModel, entry: QueueEntry, onOpen: (Sheet) -> Unit) {
    val colors = LocalStudioColors.current
    val task = entry.task
    val view = studio.viewById[task.id]
    val redacted = view?.redacted == true
    val score = studio.score(task.id)
    val severity = studio.conflicts.severityOf(task.id)?.takeIf { it != Severity.INFO }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = view != null) { onOpen(Sheet.EditTask(task.id)) }
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(5.dp)
                .height(40.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(colors.urgency(score?.value ?: 0.0)),
        )
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                if (redacted) "Busy" else task.title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Tag(entry.state.label, color = stateColor(entry.state))
                Text(
                    task.slot?.let { Fmt.slot(it) } ?: "Unscheduled",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (severity != null) severityColor(severity) else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (entry.blockers.isNotEmpty()) {
                Text(
                    "Waits on " + entry.blockers.joinToString { studio.viewById[it.id]?.displayTitle ?: "another task" },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (!redacted) PrimaryAction(studio, vm, entry)
    }
}

@Composable
private fun PrimaryAction(studio: Studio, vm: SchedulerViewModel, entry: QueueEntry) {
    val task = entry.task
    if (entry.state == QueueState.WAITING && task.status != TaskStatus.BLOCKED) return
    val reviewer = vm.reviewerFor(task)
    val next = StatusMachine.primaryAdvance(task, reviewer != null) ?: return
    if (!AccessPolicy.canChangeStatus(studio.viewer, task, next)) return
    OutlinedButton(
        onClick = { vm.dispatch(Command.ChangeStatus(task.id, next)) },
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
        modifier = Modifier.testTag("advance-${task.id.value}"),
    ) {
        Text(statusActionLabel(task, next, reviewer, studio.viewer), style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun stateColor(state: QueueState) = when (state) {
    QueueState.RUNNING -> LocalStudioColors.current.success
    QueueState.READY -> MaterialTheme.colorScheme.primary
    QueueState.WAITING -> LocalStudioColors.current.warning
    QueueState.IN_REVIEW -> MaterialTheme.colorScheme.secondary
}

@Composable
private fun ReviewCard(studio: Studio, vm: SchedulerViewModel, task: Task, onOpen: (Sheet) -> Unit) {
    val assignee = studio.member(task.assigneeId)
    Card(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clickable { onOpen(Sheet.EditTask(task.id)) },
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            MemberAvatar(assignee, size = 28.dp)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(task.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${assignee?.name ?: "Someone"} finished · ${task.statusNote.ifBlank { "waiting for review" }}",
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (AccessPolicy.canChangeStatus(studio.viewer, task, TaskStatus.IN_PROGRESS)) {
                TextButton(onClick = { vm.dispatch(Command.ChangeStatus(task.id, TaskStatus.IN_PROGRESS, "Changes requested")) }) {
                    Text("Changes")
                }
            }
            if (AccessPolicy.canChangeStatus(studio.viewer, task, TaskStatus.DONE)) {
                FilledTonalButton(
                    onClick = { vm.dispatch(Command.ChangeStatus(task.id, TaskStatus.DONE)) },
                    contentPadding = PaddingValues(horizontal = 12.dp),
                ) { Text("Approve") }
            }
        }
    }
}
