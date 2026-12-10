@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.teamscheduler.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Sheet
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.DropdownField
import com.teamscheduler.app.ui.components.Fmt
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SegmentedChoice
import com.teamscheduler.app.ui.components.Stepper
import com.teamscheduler.app.ui.components.SwitchRow
import com.teamscheduler.app.ui.components.Tag
import com.teamscheduler.app.ui.task.DateDialog
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.model.AssigneeConstraint
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.RandomIdGenerator
import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility
import com.teamscheduler.engine.recurrence.RecurrenceExpander
import com.teamscheduler.engine.recurrence.SeriesAnalytics
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

private enum class RuleKind(val label: String) { DAILY("Daily"), WEEKLY("Weekly"), MONTHLY_DAY("Monthly date"), MONTHLY_WEEKDAY("Monthly weekday") }

private val ORDINALS = listOf(1 to "1st", 2 to "2nd", 3 to "3rd", 4 to "4th", -1 to "Last")

/** Optional deadline after each occurrence's slot ends. */
private val DUE_OFFSETS: List<Int?> = listOf(null, 0, 60, 240, MINUTES_PER_DAY, 2 * MINUTES_PER_DAY)

/**
 * Recurring work: the rule (daily / weekly / monthly), who does it, and what the automation does
 * when an occurrence's slot ends (complete, skip or carry over). Shows the next occurrences live.
 */
@Composable
fun SeriesEditorSheet(studio: Studio, vm: SchedulerViewModel, request: Sheet.EditSeries, onDismiss: () -> Unit) {
    val existing = request.seriesId?.let { studio.board.series(it) }
    val source = request.fromTask?.let { studio.task(it) }
    val today = studio.today

    var title by remember { mutableStateOf(existing?.title ?: source?.title ?: "") }
    var notes by remember { mutableStateOf(existing?.notes ?: source?.notes ?: "") }
    var priority by remember { mutableStateOf(existing?.priority ?: source?.priority ?: Priority.P2) }
    var assigneeId by remember { mutableStateOf(existing?.assigneeId ?: source?.assigneeId) }
    var reviewerId by remember { mutableStateOf(existing?.reviewerId ?: source?.reviewerId) }
    var duration by remember { mutableIntStateOf(existing?.durationMinutes ?: source?.durationMinutes ?: 30) }
    var startMinute by remember { mutableIntStateOf(existing?.startMinute ?: source?.start?.minute ?: (9 * 60)) }
    var startDate by remember { mutableStateOf(existing?.startDate ?: source?.start?.date ?: today) }
    var endDate by remember { mutableStateOf(existing?.endDate) }
    var maxOccurrences by remember { mutableIntStateOf(existing?.maxOccurrences ?: 0) }
    var autoComplete by remember { mutableStateOf(existing?.autoComplete ?: source?.autoComplete?.takeIf { it != AutoCompletePolicy.MANUAL } ?: AutoCompletePolicy.CARRY_OVER) }
    var dueOffset by remember { mutableStateOf(existing?.dueOffsetMinutes) }
    var paused by remember { mutableStateOf(existing?.paused ?: false) }
    val anchorDay = (existing?.startDate ?: source?.start?.date ?: today).dayOfWeek

    val initialRule = existing?.rule
    var ruleKind by remember {
        mutableStateOf(
            when (initialRule) {
                is RecurrenceRule.Daily -> RuleKind.DAILY
                is RecurrenceRule.MonthlyByDay -> RuleKind.MONTHLY_DAY
                is RecurrenceRule.MonthlyByWeekday -> RuleKind.MONTHLY_WEEKDAY
                else -> RuleKind.WEEKLY
            },
        )
    }
    var interval by remember { mutableIntStateOf(initialRule?.interval ?: 1) }
    var weekdaysOnly by remember { mutableStateOf((initialRule as? RecurrenceRule.Daily)?.weekdaysOnly ?: false) }
    var weekDays by remember { mutableStateOf((initialRule as? RecurrenceRule.Weekly)?.days ?: setOf(anchorDay.value)) }
    var dayOfMonth by remember { mutableIntStateOf((initialRule as? RecurrenceRule.MonthlyByDay)?.dayOfMonth ?: startDate.dayOfMonth) }
    var ordinal by remember { mutableIntStateOf((initialRule as? RecurrenceRule.MonthlyByWeekday)?.ordinal ?: ((startDate.dayOfMonth - 1) / 7 + 1).coerceAtMost(4)) }
    var ordinalDay by remember { mutableIntStateOf((initialRule as? RecurrenceRule.MonthlyByWeekday)?.dayOfWeek ?: anchorDay.value) }
    var pickStart by remember { mutableStateOf(false) }
    var pickEnd by remember { mutableStateOf(false) }

    fun rule(): RecurrenceRule = when (ruleKind) {
        RuleKind.DAILY -> RecurrenceRule.Daily(interval, weekdaysOnly)
        RuleKind.WEEKLY -> RecurrenceRule.Weekly(interval, weekDays)
        RuleKind.MONTHLY_DAY -> RecurrenceRule.MonthlyByDay(interval, dayOfMonth)
        RuleKind.MONTHLY_WEEKDAY -> RecurrenceRule.MonthlyByWeekday(interval, ordinal, ordinalDay)
    }

    fun build(): RecurringSeries = RecurringSeries(
        id = existing?.id ?: RandomIdGenerator.seriesId(),
        title = title.trim(),
        notes = notes.trim(),
        priority = priority,
        assigneeId = assigneeId,
        reviewerId = reviewerId,
        durationMinutes = duration,
        startMinute = startMinute,
        rule = rule(),
        startDate = startDate,
        endDate = endDate,
        maxOccurrences = maxOccurrences.takeIf { it > 0 },
        autoComplete = autoComplete,
        resources = existing?.resources ?: source?.resources.orEmpty(),
        requiredSkills = existing?.requiredSkills ?: source?.requiredSkills.orEmpty(),
        assigneeConstraint = existing?.assigneeConstraint ?: source?.assigneeConstraint ?: AssigneeConstraint.ANY,
        visibility = existing?.visibility ?: source?.visibility ?: Visibility.TEAM,
        skippedDates = existing?.skippedDates.orEmpty(),
        paused = paused,
        dueOffsetMinutes = dueOffset,
    )

    val draft = runCatching { build() }
    val upcoming: List<LocalDate> = draft.getOrNull()?.let { s ->
        RecurrenceExpander.occurrences(s, maxOf(today, s.startDate), maxOf(today, s.startDate).plusDays(120)).take(6)
    }.orEmpty()

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(bottom = 8.dp),
        ) {
            Text(
                when {
                    existing != null -> "Recurring task"
                    source != null -> "Repeat '${source.title}'"
                    else -> "New recurring task"
                },
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
            if (existing != null) {
                val stats = SeriesAnalytics.stats(studio.board, existing, today)
                FlowRow(
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Tag("${stats.done} done")
                    Tag("${stats.skipped} skipped")
                    Tag("${stats.open} open")
                    if (stats.streak > 0) Tag("${stats.streak} in a row")
                    stats.completionRate?.let { Tag("${Fmt.percent(it)} completion") }
                }
            }

            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                SegmentedChoice(Priority.entries, priority, { "${it.short} ${it.label}" }, { priority = it })
                DropdownField(
                    label = "Assignee",
                    options = listOf<Member?>(null) + studio.board.members.filter { it.active },
                    selected = studio.member(assigneeId),
                    optionLabel = { it?.let { m -> "${m.name} · ${m.kind.label}" } ?: "Unassigned" },
                    onSelect = { assigneeId = it?.id },
                    leading = { MemberAvatar(it, size = 22.dp) },
                )
                DropdownField(
                    label = "Reviewer",
                    options = listOf<Member?>(null) + studio.board.members.filter { it.active && it.kind == MemberKind.HUMAN },
                    selected = studio.member(reviewerId),
                    optionLabel = { it?.name ?: "Default" },
                    onSelect = { reviewerId = it?.id },
                    leading = { MemberAvatar(it, size = 22.dp) },
                )
            }

            SectionHeader("Repeats")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RuleKind.entries.forEach { k -> FilterChip(selected = ruleKind == k, onClick = { ruleKind = k }, label = { Text(k.label) }) }
                }
                val unit = when (ruleKind) {
                    RuleKind.DAILY -> "day"
                    RuleKind.WEEKLY -> "week"
                    else -> "month"
                }
                Stepper(
                    "Every",
                    if (interval == 1) unit else "$interval ${unit}s",
                    onDecrement = { interval-- },
                    onIncrement = { interval++ },
                    canDecrement = interval > 1,
                    canIncrement = interval < 30,
                )
                when (ruleKind) {
                    RuleKind.DAILY -> SwitchRow("Weekdays only", weekdaysOnly, { weekdaysOnly = it })
                    RuleKind.WEEKLY -> FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        DayOfWeek.entries.forEach { d ->
                            FilterChip(
                                selected = d.value in weekDays,
                                onClick = {
                                    val next = if (d.value in weekDays) weekDays - d.value else weekDays + d.value
                                    if (next.isNotEmpty()) weekDays = next
                                },
                                label = { Text(d.getDisplayName(TextStyle.SHORT, Locale.getDefault())) },
                            )
                        }
                    }
                    RuleKind.MONTHLY_DAY -> Stepper(
                        "On day",
                        dayOfMonth.toString(),
                        onDecrement = { dayOfMonth-- },
                        onIncrement = { dayOfMonth++ },
                        canDecrement = dayOfMonth > 1,
                        canIncrement = dayOfMonth < 31,
                    )
                    RuleKind.MONTHLY_WEEKDAY -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        DropdownField(
                            label = "Which",
                            options = ORDINALS.map { it.first },
                            selected = ordinal,
                            optionLabel = { o -> ORDINALS.first { it.first == o }.second },
                            onSelect = { ordinal = it },
                            modifier = Modifier.weight(1f),
                        )
                        DropdownField(
                            label = "Day",
                            options = DayOfWeek.entries.map { it.value },
                            selected = ordinalDay,
                            optionLabel = { DayOfWeek.of(it).getDisplayName(TextStyle.FULL, Locale.getDefault()) },
                            onSelect = { ordinalDay = it },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    DropdownField(
                        label = "At",
                        options = (0..(MINUTES_PER_DAY - duration) step 15).toList(),
                        selected = startMinute.coerceAtMost(MINUTES_PER_DAY - duration),
                        optionLabel = { Fmt.time(it) },
                        onSelect = { startMinute = it },
                        modifier = Modifier.width(120.dp),
                    )
                    Stepper(
                        "For",
                        Fmt.hours(duration),
                        onDecrement = { duration -= 15 },
                        onIncrement = { duration += 15 },
                        canDecrement = duration > 15,
                        canIncrement = startMinute + duration + 15 <= MINUTES_PER_DAY,
                        modifier = Modifier.weight(1f),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { pickStart = true }, modifier = Modifier.weight(1f)) { Text("From ${Fmt.date(startDate)}") }
                    OutlinedButton(onClick = { pickEnd = true }, modifier = Modifier.weight(1f)) { Text(endDate?.let { "Until ${Fmt.date(it)}" } ?: "No end date") }
                }
                if (endDate != null) {
                    TextButton(onClick = { endDate = null }) { Text("Remove end date") }
                }
                Stepper(
                    "Stop after",
                    if (maxOccurrences == 0) "never" else "$maxOccurrences times",
                    onDecrement = { maxOccurrences-- },
                    onIncrement = { maxOccurrences++ },
                    canDecrement = maxOccurrences > 0,
                    canIncrement = maxOccurrences < 500,
                )
                Text(
                    draft.fold(
                        { s -> s.rule.describe() + " at " + Fmt.time(s.startMinute) + if (upcoming.isEmpty()) " — no upcoming dates" else "" },
                        { it.message ?: "Incomplete rule" },
                    ),
                    style = MaterialTheme.typography.bodyMedium,
                )
                if (upcoming.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        upcoming.forEach { Tag(Fmt.date(it), color = MaterialTheme.colorScheme.primary) }
                    }
                }
            }

            SectionHeader("When an occurrence's slot ends")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                DropdownField(
                    label = "Automation",
                    options = AutoCompletePolicy.entries,
                    selected = autoComplete,
                    optionLabel = { it.label },
                    onSelect = { autoComplete = it },
                )
                Text(autoComplete.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                DropdownField(
                    label = "Deadline",
                    options = DUE_OFFSETS,
                    selected = dueOffset,
                    optionLabel = {
                        when (it) {
                            null -> "No deadline"
                            0 -> "Due when the slot ends"
                            else -> "Due ${Fmt.hours(it)} after the slot"
                        }
                    },
                    onSelect = { dueOffset = it },
                )
            }
            if (existing != null) {
                SwitchRow("Paused", paused, { paused = it }, subtitle = "No new occurrences while paused")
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
            if (existing != null) {
                TextButton(onClick = { if (vm.dispatch(Command.DeleteSeries(existing.id))) onDismiss() }) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onDismiss) { Text("Cancel") }
            Button(
                enabled = title.isNotBlank() && draft.isSuccess,
                onClick = {
                    val series = draft.getOrNull() ?: return@Button
                    if (vm.dispatch(Command.UpsertSeries(series))) {
                        // The series now owns this work: retire the one-off it was made from.
                        if (source != null && source.status == TaskStatus.TODO) vm.dispatch(Command.DeleteTask(source.id), announce = false)
                        onDismiss()
                    }
                },
            ) { Text("Save") }
        }
    }

    if (pickStart) {
        DateDialog(startDate, onDismiss = { pickStart = false }) {
            pickStart = false
            startDate = it
        }
    }
    if (pickEnd) {
        DateDialog(endDate ?: startDate.plusMonths(3), onDismiss = { pickEnd = false }) {
            pickEnd = false
            endDate = it
        }
    }
}
