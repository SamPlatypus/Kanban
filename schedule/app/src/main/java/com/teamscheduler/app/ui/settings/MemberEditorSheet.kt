@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.teamscheduler.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.DropdownField
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SegmentedChoice
import com.teamscheduler.app.ui.components.SkillPicker
import com.teamscheduler.app.ui.components.Stepper
import com.teamscheduler.app.ui.components.SwitchRow
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.model.AgentProfile
import com.teamscheduler.engine.model.Availability
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.RandomIdGenerator
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.WorkWindow
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/** Add or edit a person or AI agent: role, skills, working hours, capacity and agent supervision. */
@Composable
fun MemberEditorSheet(studio: Studio, vm: SchedulerViewModel, memberId: MemberId?, onDismiss: () -> Unit) {
    val existing = memberId?.let { studio.member(it) }
    val colors = LocalStudioColors.current
    // Editing starts from the member's first working window; the editor applies one window to the chosen days.
    val firstWindow = existing?.availability?.days?.values?.flatten()?.firstOrNull()
    var name by remember { mutableStateOf(existing?.name ?: "") }
    var kind by remember { mutableStateOf(existing?.kind ?: MemberKind.HUMAN) }
    var role by remember { mutableStateOf(existing?.role ?: Role.COLLABORATOR) }
    var skills by remember { mutableStateOf(Skills.normalize(existing?.skills.orEmpty())) }
    var days by remember {
        mutableStateOf(existing?.availability?.days?.filterValues { it.isNotEmpty() }?.keys?.map(DayOfWeek::of)?.toSet() ?: DayOfWeek.entries.filter { it.value <= 5 }.toSet())
    }
    var startMinute by remember { mutableIntStateOf(firstWindow?.startMinute ?: (9 * 60)) }
    var endMinute by remember { mutableIntStateOf(firstWindow?.endMinute ?: (17 * 60)) }
    var capacity by remember { mutableIntStateOf(existing?.dailyCapacityMinutes ?: (6 * 60)) }
    var parallel by remember { mutableIntStateOf(existing?.maxConcurrent ?: 1) }
    var colorIndex by remember { mutableIntStateOf(existing?.colorIndex ?: studio.board.members.size) }
    var engine by remember { mutableStateOf(existing?.agent?.engine ?: "") }
    var supervisorId by remember { mutableStateOf(existing?.agent?.supervisorId ?: studio.board.owner?.id) }
    var requiresSupervision by remember { mutableStateOf(existing?.agent?.requiresSupervision ?: false) }
    var requiresReview by remember { mutableStateOf(existing?.agent?.requiresReview ?: true) }
    var active by remember { mutableStateOf(existing?.active ?: true) }
    val mixedHours = existing != null && existing.availability.days.values.flatten().distinct().size > 1

    fun build(): Member {
        val agent = kind == MemberKind.AI_AGENT
        return Member(
            id = existing?.id ?: RandomIdGenerator.memberId(),
            name = name.trim(),
            kind = kind,
            role = if (agent) Role.AGENT else if (role == Role.AGENT) Role.COLLABORATOR else role,
            skills = skills,
            availability = Availability(days.associate { it.value to listOf(WorkWindow(startMinute, endMinute)) }),
            maxConcurrent = if (agent) parallel else 1,
            dailyCapacityMinutes = capacity,
            colorIndex = colorIndex,
            active = active,
            agent = if (agent) AgentProfile(engine.trim(), supervisorId, requiresSupervision, requiresReview) else null,
        )
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(bottom = 8.dp),
        ) {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                MemberAvatar(runCatching { build() }.getOrNull()?.takeIf { it.name.isNotBlank() } ?: existing, size = 40.dp)
                Spacer(Modifier.size(12.dp))
                Text(if (existing == null) "New member" else "Edit ${existing.name}", style = MaterialTheme.typography.titleLarge)
            }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                SegmentedChoice(
                    options = MemberKind.entries,
                    selected = kind,
                    label = { it.label },
                    onSelect = {
                        kind = it
                        if (it == MemberKind.AI_AGENT) role = Role.AGENT else if (role == Role.AGENT) role = Role.COLLABORATOR
                    },
                    enabled = existing?.role != Role.OWNER,
                )
                if (kind == MemberKind.HUMAN) {
                    DropdownField(
                        label = "Role",
                        options = Role.entries.filter { it != Role.AGENT },
                        selected = role,
                        optionLabel = { "${it.label} — ${it.description}" },
                        onSelect = { role = it },
                    )
                }
                SkillPicker(
                    label = "Skills",
                    selected = skills,
                    options = remember(studio.board.revision) { Skills.options(studio.board) },
                    onChange = { skills = it },
                    supportingText = if (kind == MemberKind.AI_AGENT) {
                        "Pick one or more: the scheduler matches tasks to agents by these skills."
                    } else {
                        "The scheduler matches tasks to people by these skills."
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                Text("Colour", style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    colors.scheme.members.forEachIndexed { index, argb ->
                        val c = colors.member(index)
                        Box(
                            Modifier
                                .size(32.dp)
                                .clip(CircleShape)
                                .background(c)
                                .border(if (index == colorIndex % colors.scheme.members.size) 3.dp else 0.dp, MaterialTheme.colorScheme.onSurface, CircleShape)
                                .clickable { colorIndex = index },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (index == colorIndex % colors.scheme.members.size) {
                                Icon(Icons.Filled.Check, "Selected colour", tint = colors.onColor(argb), modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                }
            }

            SectionHeader("Working hours")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (mixedHours) {
                    Text(
                        "This member has different hours on different days; saving applies one window to the selected days.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DayOfWeek.entries.forEach { d ->
                        FilterChip(
                            selected = d in days,
                            onClick = { days = if (d in days) days - d else days + d },
                            label = { Text(d.getDisplayName(TextStyle.SHORT, Locale.getDefault())) },
                        )
                    }
                }
                Stepper(
                    "From",
                    Fmt.time(startMinute),
                    onDecrement = { startMinute -= 30 },
                    onIncrement = { startMinute += 30 },
                    canDecrement = startMinute >= 30,
                    canIncrement = startMinute + 60 <= endMinute,
                )
                Stepper(
                    "Until",
                    Fmt.time(endMinute),
                    onDecrement = { endMinute -= 30 },
                    onIncrement = { endMinute += 30 },
                    canDecrement = endMinute - 60 >= startMinute,
                    canIncrement = endMinute + 30 <= MINUTES_PER_DAY,
                )
                Stepper(
                    "Daily capacity",
                    Fmt.hours(capacity),
                    onDecrement = { capacity -= 30 },
                    onIncrement = { capacity += 30 },
                    canDecrement = capacity > 60,
                    canIncrement = capacity + 30 <= MINUTES_PER_DAY,
                )
            }

            if (kind == MemberKind.AI_AGENT) {
                SectionHeader("Agent")
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = engine,
                        onValueChange = { engine = it },
                        label = { Text("Engine / toolchain") },
                        placeholder = { Text("e.g. code agent, CI runner") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Stepper(
                        "Tasks in parallel",
                        parallel.toString(),
                        onDecrement = { parallel-- },
                        onIncrement = { parallel++ },
                        canDecrement = parallel > 1,
                        canIncrement = parallel < 8,
                    )
                    val humans = studio.board.members.filter { it.kind == MemberKind.HUMAN && it.active }
                    DropdownField(
                        label = "Supervisor",
                        options = listOf<Member?>(null) + humans,
                        selected = studio.member(supervisorId),
                        optionLabel = { it?.name ?: "None (owner reviews)" },
                        onSelect = { supervisorId = it?.id },
                        leading = { MemberAvatar(it, size = 22.dp) },
                    )
                }
                SwitchRow("Needs a supervisor on shift", requiresSupervision, { requiresSupervision = it }, subtitle = "Flags slots outside the supervisor's working hours")
                SwitchRow("Finished work goes to review", requiresReview, { requiresReview = it })
            }
            if (existing != null) {
                SwitchRow("Active", active, { active = it }, subtitle = "Inactive members keep their history but get no new work")
            }
        }
        // Actions stay visible below the scrolling form.
        HorizontalDivider()
        Row(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (existing != null && existing.role != Role.OWNER) {
                TextButton(onClick = { if (vm.dispatch(Command.RemoveMember(existing.id))) onDismiss() }) {
                    Text("Remove", color = MaterialTheme.colorScheme.error)
                }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onDismiss) { Text("Cancel") }
            Button(
                // Every agent has at least one skill, so the scheduler can match work to it.
                enabled = name.isNotBlank() && days.isNotEmpty() && (kind != MemberKind.AI_AGENT || skills.isNotEmpty()),
                onClick = {
                    val member = runCatching { build() }.getOrNull()
                    if (member != null && vm.dispatch(Command.UpsertMember(member))) onDismiss()
                },
            ) { Text("Save") }
        }
    }
}
