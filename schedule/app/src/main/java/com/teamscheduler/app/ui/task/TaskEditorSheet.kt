@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.teamscheduler.app.ui.task

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.DropdownField
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.ScorePill
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SegmentedChoice
import com.teamscheduler.app.ui.components.SkillPicker
import com.teamscheduler.app.ui.components.Stepper
import com.teamscheduler.app.ui.components.SwitchRow
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.components.severityColor
import com.teamscheduler.app.ui.components.severityIcon
import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.access.Permission
import com.teamscheduler.engine.access.StatusMachine
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.command.TaskDraft
import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.AssigneeConstraint
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility
import com.teamscheduler.engine.recurrence.TaskSuggestion
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import com.teamscheduler.engine.time.SlotStart
import java.time.LocalDate
import java.time.LocalDateTime

private const val DAY_MILLIS = 86_400_000L

/**
 * Create or edit a task. Read-only fields for lenses without edit rights; status actions follow
 * the workflow (start → review → done) and only show transitions the viewer may perform.
 */
@Composable
fun TaskEditorSheet(
    studio: Studio,
    vm: SchedulerViewModel,
    request: Sheet.EditTask,
    onDismiss: () -> Unit,
    onOpen: (Sheet) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val existing = request.taskId?.let { studio.task(it) }
    if (request.taskId != null && existing == null) {
        // The task disappeared (deleted, undone, or removed by automation).
        onDismiss()
        return
    }
    val viewer = studio.viewer
    val view = existing?.let { studio.viewById[it.id] }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        if (existing != null && (view == null || view.redacted)) {
            RedactedTask(studio, existing)
            return@ModalBottomSheet
        }
        val canEdit = existing?.let { AccessPolicy.canEdit(viewer, it) } ?: studio.can(Permission.CREATE_TASK)
        val canSchedule = existing?.let { AccessPolicy.canSchedule(viewer, it) } ?: studio.can(Permission.CREATE_TASK)
        val canAssign = existing?.let { AccessPolicy.canAssign(viewer, it) } ?: (studio.can(Permission.ASSIGN_ANY) || viewer.role == com.teamscheduler.engine.model.Role.COLLABORATOR)
        val initial = remember(request) {
            existing?.let(TaskDraft::from) ?: TaskDraft(
                title = "",
                start = request.start,
                assigneeId = request.assigneeId,
                durationMinutes = maxOf(studio.board.settings.grid.slotMinutes * 2, 30),
            )
        }
        var draft by remember(request) { mutableStateOf(initial) }
        var titleFocused by remember { mutableStateOf(existing == null) }

        // The header stays put while the form scrolls, so saving never needs a scroll to the end.
        Row(
            Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 12.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                if (existing == null) "New task" else if (canEdit) "Edit task" else "Task",
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.weight(1f),
            )
            if (existing != null) ScorePill(studio.score(existing.id))
            if (canEdit || canSchedule) {
                Button(
                    enabled = draft.title.isNotBlank() && draft != initial,
                    modifier = Modifier.testTag("task-save"),
                    onClick = {
                        val ok = if (existing == null) vm.dispatch(Command.CreateTask(draft)) else vm.dispatch(Command.UpdateTask(existing.id, draft))
                        if (ok) onDismiss()
                    },
                ) { Text(if (existing == null) "Create" else "Save") }
            }
        }
        HorizontalDivider()
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(top = 4.dp, bottom = 16.dp),
        ) {

            if (existing != null) {
                TaskStatusPanel(studio, vm, existing)
            }

            SectionHeader("Details")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = draft.title,
                    onValueChange = {
                        draft = draft.copy(title = it)
                        titleFocused = true
                    },
                    label = { Text("Title") },
                    enabled = canEdit,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("task-title"),
                )
                if (canEdit && titleFocused && draft.title.isNotBlank()) {
                    val suggestions = remember(draft.title, studio.board.revision) {
                        vm.suggest(draft.title).filter { !it.title.equals(draft.title.trim(), ignoreCase = true) }
                    }
                    if (suggestions.isNotEmpty()) {
                        SuggestionList(studio, suggestions) { s ->
                            titleFocused = false
                            draft = draft.copy(
                                title = s.title,
                                priority = s.priority,
                                durationMinutes = s.durationMinutes,
                                assigneeId = draft.assigneeId ?: s.assigneeId.takeIf { canAssign },
                                requiredSkills = draft.requiredSkills + s.requiredSkills,
                                resources = draft.resources + s.resources,
                                autoComplete = s.autoComplete,
                            )
                        }
                    }
                }
                Text("Priority", style = MaterialTheme.typography.labelLarge)
                SegmentedChoice(
                    options = Priority.entries,
                    selected = draft.priority,
                    label = { "${it.short} ${it.label}" },
                    onSelect = { draft = draft.copy(priority = it) },
                    enabled = canEdit,
                )
                AssigneeField(studio, draft, enabled = canEdit && canAssign) { draft = draft.copy(assigneeId = it?.id) }
                val humans = studio.board.members.filter { it.active && it.kind == MemberKind.HUMAN && it.id != draft.assigneeId }
                DropdownField(
                    label = "Reviewer",
                    options = listOf<Member?>(null) + humans,
                    selected = studio.member(draft.reviewerId),
                    optionLabel = { it?.name ?: defaultReviewerLabel(studio, draft) },
                    onSelect = { draft = draft.copy(reviewerId = it?.id) },
                    enabled = canEdit,
                    leading = { MemberAvatar(it, size = 22.dp) },
                )
            }

            SectionHeader("Schedule")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Stepper(
                    label = "Duration",
                    valueText = Fmt.hours(draft.durationMinutes),
                    onDecrement = { draft = draft.copy(durationMinutes = (draft.durationMinutes - 15).coerceAtLeast(15)) },
                    onIncrement = { draft = draft.copy(durationMinutes = (draft.durationMinutes + 15).coerceAtMost(MINUTES_PER_DAY - (draft.start?.minute ?: 0))) },
                    canDecrement = canSchedule && draft.durationMinutes > 15,
                    canIncrement = canSchedule && (draft.start?.minute ?: 0) + draft.durationMinutes + 15 <= MINUTES_PER_DAY,
                )
                StartPicker(
                    start = draft.start,
                    durationMinutes = draft.durationMinutes,
                    enabled = canSchedule,
                    defaultDate = studio.today,
                    defaultMinute = studio.board.settings.grid.dayStartMinute + 120,
                    onChange = { draft = draft.copy(start = it) },
                )
                if (canSchedule) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = {
                            val slot = vm.findSlot(draft, existing?.id)
                            if (slot != null) draft = draft.copy(start = slot)
                        }) {
                            Icon(AppIcons.Bolt, null, Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Next free slot")
                        }
                        if (draft.start != null) {
                            TextButton(onClick = { draft = draft.copy(start = null) }) { Text("Move to backlog") }
                        }
                    }
                }
                DuePicker(
                    due = draft.due,
                    enabled = canEdit,
                    defaultDate = draft.start?.date ?: studio.today,
                    onChange = { draft = draft.copy(due = it) },
                )
            }

            SectionHeader("Hand-offs & constraints")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                DependencyEditor(studio, existing, draft, enabled = canEdit) { draft = draft.copy(dependsOn = it) }
                CsvField("Exclusive resources", "e.g. staging-db, gpu", draft.resources, canEdit) { draft = draft.copy(resources = it) }
                SkillPicker(
                    label = "Required skills",
                    selected = draft.requiredSkills,
                    options = remember(studio.board.revision) { Skills.options(studio.board) },
                    onChange = { draft = draft.copy(requiredSkills = it) },
                    enabled = canEdit,
                    placeholder = "Any skills",
                    supportingText = "Dispatch gives the task to people and agents with these skills.",
                    modifier = Modifier.fillMaxWidth(),
                )
                Text("Who can take it", style = MaterialTheme.typography.labelLarge)
                SegmentedChoice(
                    options = AssigneeConstraint.entries,
                    selected = draft.assigneeConstraint,
                    label = { it.label },
                    onSelect = { draft = draft.copy(assigneeConstraint = it) },
                    enabled = canEdit,
                )
                DropdownField(
                    label = "When the slot ends",
                    options = AutoCompletePolicy.entries,
                    selected = draft.autoComplete,
                    optionLabel = { it.label },
                    onSelect = { draft = draft.copy(autoComplete = it) },
                    enabled = canEdit,
                )
                Text(draft.autoComplete.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            SwitchRow(
                "Pinned",
                draft.pinned,
                { draft = draft.copy(pinned = it) },
                subtitle = "Reshuffle and carry-over never move pinned work",
                enabled = canEdit,
            )
            SwitchRow(
                "Private",
                draft.visibility == Visibility.PRIVATE,
                { draft = draft.copy(visibility = if (it) Visibility.PRIVATE else Visibility.TEAM) },
                subtitle = "Others see a busy block instead of the details",
                enabled = canEdit,
            )
            OutlinedTextField(
                value = draft.notes,
                onValueChange = { draft = draft.copy(notes = it) },
                label = { Text("Notes") },
                enabled = canEdit,
                minLines = 2,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
            )

            if (existing != null) {
                ScoreExplanation(studio, existing)
                TaskConflicts(studio, existing, onOpen)
            }

            Spacer(Modifier.size(16.dp))
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (existing != null && AccessPolicy.canDelete(viewer, existing)) {
                    IconButton(onClick = {
                        if (vm.dispatch(Command.DeleteTask(existing.id))) onDismiss()
                    }) { Icon(Icons.Filled.Delete, "Delete task") }
                }
                if (existing != null && studio.can(Permission.MANAGE_SERIES) && existing.occurrence == null) {
                    TextButton(onClick = { onOpen(Sheet.EditSeries(null, fromTask = existing.id)) }) {
                        Icon(AppIcons.Repeat, null, Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Repeat")
                    }
                }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onDismiss) { Text(if (canEdit) "Discard" else "Close") }
            }
        }
    }
}

private fun defaultReviewerLabel(studio: Studio, draft: TaskDraft): String {
    val assignee = studio.member(draft.assigneeId)
    if (assignee?.isAgent == true && assignee.agent?.requiresReview != false) {
        val auto = assignee.agent?.supervisorId?.let { studio.member(it) } ?: studio.board.owner
        return "Automatic (${auto?.name ?: "owner"})"
    }
    return "No review"
}

@Composable
private fun RedactedTask(studio: Studio, task: Task) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("Busy", style = MaterialTheme.typography.titleLarge)
        task.slot?.let { Text(Fmt.slot(it)) }
        studio.member(task.assigneeId)?.let { Text("Held by ${it.name}") }
        Text(
            "This task is private or outside your lens, so only its time is shown.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.size(24.dp))
    }
}

@Composable
private fun SuggestionList(studio: Studio, suggestions: List<TaskSuggestion>, onPick: (TaskSuggestion) -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh)) {
        Column(Modifier.testTag("title-suggestions")) {
            suggestions.forEach { s ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onPick(s) }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        if (s.seriesId != null) AppIcons.Repeat else AppIcons.Bolt,
                        null,
                        Modifier.size(16.dp),
                        tint = MaterialTheme.colorScheme.primary,
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(s.title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            buildString {
                                append(s.priority.short).append(" · ").append(Fmt.hours(s.durationMinutes))
                                studio.member(s.assigneeId)?.let { append(" · ").append(it.name) }
                                if (s.autoComplete != AutoCompletePolicy.MANUAL) append(" · ").append(s.autoComplete.label)
                                if (s.uses > 1) append(" · used ${s.uses}×")
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AssigneeField(studio: Studio, draft: TaskDraft, enabled: Boolean, onSelect: (Member?) -> Unit) {
    // Best skill match first, so the agents tagged with the task's skills are at the top.
    val candidates = studio.board.members
        .filter { it.active && draft.assigneeConstraint.allows(it.kind) }
        .sortedByDescending { Skills.coverage(draft.requiredSkills, it.skills) }
    val selected = studio.member(draft.assigneeId)
    DropdownField(
        label = "Assignee",
        options = listOf<Member?>(null) + candidates,
        selected = selected,
        optionLabel = { m ->
            when {
                m == null -> "Unassigned (backlog for dispatch)"
                draft.requiredSkills.isNotEmpty() && !m.hasSkills(draft.requiredSkills) ->
                    "${m.name} · ${m.kind.label} · lacks ${Skills.labels(Skills.missing(draft.requiredSkills, m.skills)).joinToString(", ")}"
                draft.requiredSkills.isNotEmpty() -> "${m.name} · ${m.kind.label} · has the skills"
                else -> "${m.name} · ${m.kind.label}"
            }
        },
        onSelect = onSelect,
        enabled = enabled,
        leading = { MemberAvatar(it, size = 22.dp) },
    )
}

@Composable
private fun TaskStatusPanel(studio: Studio, vm: SchedulerViewModel, task: Task) {
    val viewer = studio.viewer
    val series = task.occurrence?.let { studio.board.series(it.seriesId) }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Tag(task.status.label, color = MaterialTheme.colorScheme.primary)
            task.slot?.let { Tag(Fmt.slot(it)) } ?: Tag("Backlog")
            if (task.pinned) Tag("Pinned", icon = AppIcons.Pin)
            if (series != null) Tag("${series.rule.describe()}", icon = AppIcons.Repeat)
            studio.member(task.reviewerId)?.let { Tag("Reviewer: ${it.name}") }
        }
        if (task.statusNote.isNotBlank()) {
            Text(task.statusNote, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val reviewer = vm.reviewerFor(task)
        val actions = StatusMachine.next(task.status)
            .filter { AccessPolicy.canChangeStatus(viewer, task, it) }
            .sortedBy { statusOrder(it) }
        if (actions.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                actions.forEach { to ->
                    val label = statusActionLabel(task, to, reviewer, viewer)
                    val primary = to == StatusMachine.primaryAdvance(task, reviewer != null)
                    if (primary) {
                        FilledTonalButton(onClick = { vm.dispatch(Command.ChangeStatus(task.id, to)) }) { Text(label) }
                    } else {
                        OutlinedButton(onClick = { vm.dispatch(Command.ChangeStatus(task.id, to)) }) { Text(label) }
                    }
                }
            }
        }
    }
}

private fun statusOrder(s: TaskStatus): Int = when (s) {
    TaskStatus.IN_PROGRESS -> 0
    TaskStatus.IN_REVIEW -> 1
    TaskStatus.DONE -> 2
    TaskStatus.TODO -> 3
    TaskStatus.BLOCKED -> 4
    TaskStatus.SKIPPED -> 5
    TaskStatus.CANCELLED -> 6
}

fun statusActionLabel(task: Task, to: TaskStatus, reviewer: com.teamscheduler.engine.model.MemberId?, viewer: Member): String = when (to) {
    TaskStatus.IN_PROGRESS -> when (task.status) {
        TaskStatus.IN_REVIEW -> "Request changes"
        TaskStatus.BLOCKED -> "Unblock & start"
        else -> "Start"
    }
    TaskStatus.IN_REVIEW -> "Send to review"
    TaskStatus.DONE -> when {
        task.status == TaskStatus.IN_REVIEW -> "Approve"
        reviewer != null && viewer.role != com.teamscheduler.engine.model.Role.OWNER && viewer.id != reviewer -> "Finish → review"
        else -> "Mark done"
    }
    TaskStatus.TODO -> when (task.status) {
        TaskStatus.BLOCKED -> "Unblock"
        TaskStatus.IN_PROGRESS -> "Pause"
        else -> "Reopen"
    }
    TaskStatus.BLOCKED -> "Blocked"
    TaskStatus.SKIPPED -> "Skip"
    TaskStatus.CANCELLED -> "Cancel task"
}

@Composable
private fun StartPicker(
    start: SlotStart?,
    durationMinutes: Int,
    enabled: Boolean,
    defaultDate: LocalDate,
    defaultMinute: Int,
    onChange: (SlotStart?) -> Unit,
) {
    var pickDate by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = { pickDate = true }, enabled = enabled, modifier = Modifier.weight(1f)) {
            Text(start?.let { Fmt.date(it.date) } ?: "Unscheduled — pick a day", maxLines = 1)
        }
        if (start != null) {
            val latest = MINUTES_PER_DAY - durationMinutes
            val options = (0..latest step 15).toList()
            DropdownField(
                label = "Start",
                options = options,
                selected = start.minute.coerceAtMost(latest),
                optionLabel = { Fmt.time(it) },
                onSelect = { onChange(start.copy(minute = it)) },
                enabled = enabled,
                modifier = Modifier.width(120.dp),
            )
        }
    }
    if (pickDate) {
        DateDialog(
            initial = start?.date ?: defaultDate,
            onDismiss = { pickDate = false },
            onPick = { date ->
                pickDate = false
                val minute = (start?.minute ?: defaultMinute).coerceAtMost(MINUTES_PER_DAY - durationMinutes)
                onChange(SlotStart(date, minute))
            },
        )
    }
}

@Composable
private fun DuePicker(due: LocalDateTime?, enabled: Boolean, defaultDate: LocalDate, onChange: (LocalDateTime?) -> Unit) {
    var pickDate by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = { pickDate = true }, enabled = enabled, modifier = Modifier.weight(1f)) {
            Text(due?.let { "Due ${Fmt.date(it.toLocalDate())}" } ?: "No deadline", maxLines = 1)
        }
        if (due != null) {
            DropdownField(
                label = "By",
                options = (0 until MINUTES_PER_DAY step 30).toList() + (MINUTES_PER_DAY - 1),
                selected = due.hour * 60 + due.minute,
                optionLabel = { if (it == MINUTES_PER_DAY - 1) "23:59" else Fmt.time(it) },
                onSelect = { onChange(due.toLocalDate().atStartOfDay().plusMinutes(it.toLong())) },
                enabled = enabled,
                modifier = Modifier.width(104.dp),
            )
            IconButton(onClick = { onChange(null) }, enabled = enabled) { Icon(Icons.Filled.Close, "Clear deadline") }
        }
    }
    if (pickDate) {
        DateDialog(
            initial = due?.toLocalDate() ?: defaultDate,
            onDismiss = { pickDate = false },
            onPick = { date ->
                pickDate = false
                val time = due?.toLocalTime() ?: java.time.LocalTime.of(17, 0)
                onChange(date.atTime(time))
            },
        )
    }
}

@Composable
fun DateDialog(initial: LocalDate, onDismiss: () -> Unit, onPick: (LocalDate) -> Unit) {
    val state = rememberDatePickerState(initialSelectedDateMillis = initial.toEpochDay() * DAY_MILLIS)
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis?.let { onPick(LocalDate.ofEpochDay(Math.floorDiv(it, DAY_MILLIS))) } ?: onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) {
        DatePicker(state = state)
    }
}

@Composable
private fun CsvField(label: String, hint: String, values: Set<String>, enabled: Boolean, onChange: (Set<String>) -> Unit) {
    var text by remember(values) { mutableStateOf(Fmt.csv(values)) }
    OutlinedTextField(
        value = text,
        onValueChange = {
            text = it
            onChange(Fmt.parseCsv(it))
        },
        label = { Text(label) },
        placeholder = { Text(hint) },
        enabled = enabled,
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun DependencyEditor(studio: Studio, existing: Task?, draft: TaskDraft, enabled: Boolean, onChange: (Set<com.teamscheduler.engine.model.TaskId>) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    Text("Waits on", style = MaterialTheme.typography.labelLarge)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        draft.dependsOn.forEach { id ->
            val dep = studio.task(id)
            InputChip(
                selected = false,
                onClick = { if (enabled) onChange(draft.dependsOn - id) },
                label = { Text(dep?.title ?: "Missing task", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                trailingIcon = if (enabled) {
                    { Icon(Icons.Filled.Close, "Remove dependency", Modifier.size(16.dp)) }
                } else {
                    null
                },
                enabled = true,
            )
        }
        if (enabled) AssistChip(onClick = { picking = true }, label = { Text("Add hand-off") })
        if (draft.dependsOn.isEmpty() && !enabled) Text("Nothing", style = MaterialTheme.typography.bodySmall)
    }
    if (picking) {
        val graph = remember(studio.board.tasks) { DependencyGraph(studio.board.tasks) }
        val candidates = studio.views
            .filter { v -> !v.redacted && v.task.isOpen && v.id != existing?.id && v.id !in draft.dependsOn }
            .filter { v -> existing == null || !graph.wouldCreateCycle(existing.id, v.id) }
            .sortedBy { it.task.slot?.startAbs ?: Long.MAX_VALUE }
        var chosen by remember { mutableStateOf(emptySet<com.teamscheduler.engine.model.TaskId>()) }
        AlertDialog(
            onDismissRequest = { picking = false },
            title = { Text("Waits on…") },
            text = {
                LazyColumn(Modifier.heightIn(max = 420.dp)) {
                    items(candidates, key = { it.id.value }) { v ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clickable { chosen = if (v.id in chosen) chosen - v.id else chosen + v.id }
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(checked = v.id in chosen, onCheckedChange = null)
                            Spacer(Modifier.width(8.dp))
                            MemberAvatar(studio.member(v.task.assigneeId), size = 20.dp)
                            Spacer(Modifier.width(8.dp))
                            Column(Modifier.weight(1f)) {
                                Text(v.task.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    v.task.slot?.let { Fmt.slot(it) } ?: "Backlog",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    onChange(draft.dependsOn + chosen)
                    picking = false
                }) { Text("Add ${chosen.size}") }
            },
            dismissButton = { TextButton(onClick = { picking = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun ScoreExplanation(studio: Studio, task: Task) {
    val score = studio.score(task.id) ?: return
    SectionHeader("Why this colour")
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            "Urgency ${score.value.toInt()}/100 — ${score.band.label}",
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
        )
        if (score.reasons.isEmpty()) {
            Text("Routine work with no pressure on it.", style = MaterialTheme.typography.bodySmall)
        }
        score.reasons.forEach { reason ->
            Text("• $reason", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun TaskConflicts(studio: Studio, task: Task, onOpen: (Sheet) -> Unit) {
    val conflicts = studio.conflicts.forTask(task.id)
    if (conflicts.isEmpty()) return
    SectionHeader("Conflicts")
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        conflicts.sortedByDescending { it.severity.rank }.forEach { c ->
            Card(
                shape = RoundedCornerShape(10.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
            ) {
                Row(Modifier.padding(10.dp)) {
                    Icon(severityIcon(c.severity), c.severity.label, tint = severityColor(c.severity), modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text(c.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        Text(c.detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        val others = c.taskIds.filter { it != task.id }.mapNotNull { studio.task(it) }
                        if (others.isNotEmpty()) {
                            HorizontalDivider(Modifier.padding(vertical = 4.dp))
                            others.forEach { o ->
                                Text(
                                    "↳ ${studio.viewById[o.id]?.displayTitle ?: o.title}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier
                                        .clickable { onOpen(Sheet.EditTask(o.id)) }
                                        .padding(vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
