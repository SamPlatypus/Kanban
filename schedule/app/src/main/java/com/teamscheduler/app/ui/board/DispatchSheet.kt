@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.EmptyState
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.dispatch.DispatchPlan

/** Previews the dispatcher's assignments for unassigned work, then applies them as one undoable step. */
@Composable
fun DispatchSheet(studio: Studio, vm: SchedulerViewModel, onDismiss: () -> Unit) {
    val plan by produceState<DispatchPlan?>(null, studio.board.revision, studio.week) { value = vm.planDispatch() }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding()) {
            Text("Auto-dispatch", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 16.dp))
            Text(
                "Matches unassigned work to people and agents by skills, assignee rules, free capacity in ${Fmt.week(studio.week)} and current load.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            val p = plan
            if (p == null) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(160.dp),
                    contentAlignment = Alignment.Center,
                ) { CircularProgressIndicator() }
                return@Column
            }
            if (p.assignments.isEmpty() && p.unassignable.isEmpty()) {
                EmptyState("Nothing to dispatch", "Every open task already has an owner.")
                Spacer(Modifier.height(24.dp))
                return@Column
            }
            LazyColumn(Modifier.weight(1f, fill = false)) {
                if (p.assignments.isNotEmpty()) {
                    item { SectionHeader("Proposed · ${p.assignments.size}") }
                    items(p.assignments, key = { it.taskId.value }) { a ->
                        val task = studio.task(a.taskId)
                        val member = studio.member(a.memberId)
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            MemberAvatar(member, size = 30.dp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(task?.title ?: "Task", fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    "→ ${member?.name ?: "?"} · fit ${Fmt.percent(a.fit.coerceIn(0.0, 1.0))} · ${a.reason}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
                if (p.unassignable.isNotEmpty()) {
                    item { SectionHeader("Needs a decision · ${p.unassignable.size}") }
                    items(p.unassignable, key = { "u-${it.first.value}" }) { (id, reason) ->
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Filled.Info, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.secondary)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(studio.task(id)?.title ?: "Task", fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(reason, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            ) {
                TextButton(onClick = onDismiss) { Text("Cancel") }
                Button(
                    enabled = p.assignments.isNotEmpty(),
                    onClick = { if (vm.dispatch(Command.ApplyDispatch(p))) onDismiss() },
                ) { Text("Assign ${p.assignments.size}") }
            }
        }
    }
}
