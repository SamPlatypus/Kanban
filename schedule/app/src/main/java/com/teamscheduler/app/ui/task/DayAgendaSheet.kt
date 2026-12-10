@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.task

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.EmptyState
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.LoadBar
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.severityColor
import com.teamscheduler.app.ui.components.severityIcon
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.time.SlotStart
import java.time.LocalDate

/** Everything on one day, including work outside the grid's visible hours, plus per-member load. */
@Composable
fun DayAgendaSheet(studio: Studio, date: LocalDate, onDismiss: () -> Unit, onOpen: (Sheet) -> Unit) {
    val colors = LocalStudioColors.current
    val config = studio.board.settings.grid
    val items = studio.views
        .filter { it.task.slot?.date == date }
        .sortedWith(compareBy({ it.task.slot?.startMinute }, { it.task.title }))
    val loads = studio.board.members.filter { it.active }.mapNotNull { m ->
        val booked = items.filter { it.task.assigneeId == m.id && it.task.occupiesCalendar }.sumOf { it.task.slot?.durationMinutes ?: 0 }
        val capacity = minOf(m.dailyCapacityMinutes, m.availability.minutesOn(date.dayOfWeek) * m.concurrencyLimit)
        if (booked == 0 && capacity == 0) null else Triple(m, booked, capacity)
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)) {
        LazyColumn(Modifier.navigationBarsPadding()) {
            item {
                Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(Fmt.date(date), style = MaterialTheme.typography.titleLarge)
                        Text(
                            "${items.size} task${if (items.size == 1) "" else "s"} · ${Fmt.relativeDay(date, studio.today)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (studio.can(Permission.CREATE_TASK)) {
                        TextButton(onClick = { onOpen(Sheet.EditTask(null, SlotStart(date, config.dayStartMinute + 120))) }) {
                            Icon(Icons.Filled.Add, null, Modifier.size(18.dp))
                            Text("Add")
                        }
                    }
                }
            }
            if (loads.isNotEmpty() && !studio.viewer.isAgent) {
                item {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        loads.forEach { (m, booked, capacity) ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                MemberAvatar(m, size = 20.dp)
                                Spacer(Modifier.width(8.dp))
                                Text(m.name, style = MaterialTheme.typography.labelMedium, modifier = Modifier.width(72.dp), maxLines = 1)
                                LoadBar(
                                    if (capacity <= 0) (if (booked > 0) 2.0 else 0.0) else booked.toDouble() / capacity,
                                    Modifier.weight(1f),
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    "${Fmt.hours(booked)} / ${if (capacity > 0) Fmt.hours(capacity) else "off"}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
            if (items.isEmpty()) {
                item { EmptyState("A clear day", "Nothing is scheduled on ${Fmt.date(date)}.") }
            }
            items(items, key = { it.id.value }) { v ->
                val t = v.task
                val slot = t.slot!!
                val outside = slot.endMinute <= config.dayStartMinute || slot.startMinute >= config.dayEndMinute
                val severity = studio.conflicts.severityOf(t.id)?.takeIf { it != Severity.INFO }
                val score = studio.score(t.id)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onOpen(Sheet.EditTask(t.id)) }
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.width(56.dp)) {
                        Text(Fmt.time(slot.startMinute), style = MaterialTheme.typography.labelLarge)
                        Text(Fmt.time(slot.endMinute), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Box(
                        Modifier
                            .width(5.dp)
                            .height(36.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(if (t.isOpen) colors.urgency(score?.value ?: 0.0) else MaterialTheme.colorScheme.surfaceVariant),
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            v.displayTitle,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            buildString {
                                append(t.status.label)
                                if (outside) append(" · outside visible hours")
                                if (v.context) append(" · linked")
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (severity != null) {
                        Icon(severityIcon(severity), severity.label, tint = severityColor(severity), modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                    }
                    MemberAvatar(studio.member(t.assigneeId), size = 24.dp)
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}
