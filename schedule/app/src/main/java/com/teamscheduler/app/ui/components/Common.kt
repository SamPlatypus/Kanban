@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.priority.PriorityScore

/** Round avatar with a member's initials in their palette colour; agents get a squircle and a bot badge. */
@Composable
fun MemberAvatar(member: Member?, size: Dp = 28.dp, modifier: Modifier = Modifier) {
    val colors = LocalStudioColors.current
    val fillArgb = member?.let { colors.memberArgb(it.colorIndex) }
    val fill = fillArgb?.let { colors.member(member.colorIndex) } ?: MaterialTheme.colorScheme.surfaceVariant
    val onFill = fillArgb?.let { colors.onColor(it) } ?: MaterialTheme.colorScheme.onSurfaceVariant
    val shape = if (member?.isAgent == true) RoundedCornerShape(size * 0.28f) else CircleShape
    Box(
        modifier
            .size(size)
            .clip(shape)
            .background(fill)
            .semantics { contentDescription = member?.let { "${it.name}, ${it.kind.label}" } ?: "Unassigned" },
        contentAlignment = Alignment.Center,
    ) {
        if (member?.isAgent == true && size >= 24.dp) {
            Icon(AppIcons.Agent, null, tint = onFill.copy(alpha = 0.22f), modifier = Modifier.size(size * 0.9f))
        }
        Text(
            member?.initials ?: "–",
            color = onFill,
            fontSize = (size.value * 0.38f).sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
    }
}

@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier, trailing: @Composable (() -> Unit)? = null) {
    Row(
        modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 8.dp, top = 20.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text.uppercase(),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.weight(1f),
            letterSpacing = 1.sp,
        )
        trailing?.invoke()
    }
}

@Composable
fun SwitchRow(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    enabled: Boolean = true,
) {
    Row(
        modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.Switch) { onCheckedChange(!checked) }
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

/** Segmented single choice for small enums. */
@Composable
fun <T> SegmentedChoice(
    options: List<T>,
    selected: T,
    label: (T) -> String,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth()) {
        options.forEachIndexed { index, option ->
            SegmentedButton(
                selected = option == selected,
                onClick = { onSelect(option) },
                shape = SegmentedButtonDefaults.itemShape(index, options.size),
                enabled = enabled,
                label = { Text(label(option), maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp) },
            )
        }
    }
}

/** A read-only text field that opens a menu: avoids the experimental exposed-dropdown API. */
@Composable
fun <T> DropdownField(
    label: String,
    options: List<T>,
    selected: T,
    optionLabel: (T) -> String,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    leading: (@Composable (T) -> Unit)? = null,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        OutlinedTextField(
            value = optionLabel(selected),
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(label) },
            singleLine = true,
            leadingIcon = leading?.let { { it(selected) } },
            trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null) },
            modifier = Modifier.fillMaxWidth(),
        )
        // Transparent overlay so a tap anywhere opens the menu (read-only fields swallow clicks).
        Box(
            Modifier
                .matchParentSize()
                .padding(top = 8.dp)
                .clip(RoundedCornerShape(4.dp))
                .clickable(enabled = enabled, role = Role.DropdownList) { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(optionLabel(option)) },
                    leadingIcon = leading?.let { { it(option) } },
                    onClick = {
                        open = false
                        onSelect(option)
                    },
                )
            }
        }
    }
}

/** "– value +" stepper used for durations, hours and counts. */
@Composable
fun Stepper(
    label: String,
    valueText: String,
    onDecrement: () -> Unit,
    onIncrement: () -> Unit,
    modifier: Modifier = Modifier,
    canDecrement: Boolean = true,
    canIncrement: Boolean = true,
) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        FilledTonalIconButton(onClick = onDecrement, enabled = canDecrement, modifier = Modifier.size(36.dp)) {
            Text("–", fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }
        Text(
            valueText,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier
                .width(84.dp)
                .padding(horizontal = 4.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        FilledTonalIconButton(onClick = onIncrement, enabled = canIncrement, modifier = Modifier.size(36.dp)) {
            Text("+", fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
fun severityColor(severity: Severity?): Color {
    val colors = LocalStudioColors.current
    return when (severity) {
        Severity.ERROR -> colors.error
        Severity.WARNING -> colors.warning
        Severity.INFO -> MaterialTheme.colorScheme.secondary
        null -> MaterialTheme.colorScheme.outline
    }
}

fun severityIcon(severity: Severity?): ImageVector = when (severity) {
    Severity.ERROR, Severity.WARNING -> Icons.Filled.Warning
    else -> Icons.Filled.Info
}

/** Small filled pill: urgency score with the urgency ramp colour behind it. */
@Composable
fun ScorePill(score: PriorityScore?, modifier: Modifier = Modifier) {
    val colors = LocalStudioColors.current
    val value = score?.value ?: 0.0
    val fill = colors.urgencyArgb(value)
    Surface(
        color = colors.urgency(value),
        contentColor = colors.onColor(fill),
        shape = RoundedCornerShape(50),
        modifier = modifier,
    ) {
        Text(
            score?.let { "${it.value.toInt()} · ${it.band.label}" } ?: "–",
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
        )
    }
}

/** Compact outlined tag. */
@Composable
fun Tag(text: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.onSurfaceVariant, icon: ImageVector? = null) {
    Row(
        modifier
            .border(1.dp, color.copy(alpha = 0.5f), RoundedCornerShape(6.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        if (icon != null) Icon(icon, null, tint = color, modifier = Modifier.size(12.dp))
        Text(text, style = MaterialTheme.typography.labelSmall, color = color, maxLines = 1)
    }
}

/** Booked vs capacity bar that turns amber near capacity and red past it. */
@Composable
fun LoadBar(ratio: Double, modifier: Modifier = Modifier) {
    val colors = LocalStudioColors.current
    val color = when {
        ratio > 1.0 -> colors.error
        ratio > 0.85 -> colors.warning
        else -> colors.success
    }
    LinearProgressIndicator(
        progress = { ratio.toFloat().coerceIn(0f, 1f) },
        color = color,
        trackColor = MaterialTheme.colorScheme.surfaceVariant,
        strokeCap = StrokeCap.Round,
        gapSize = 0.dp,
        drawStopIndicator = {},
        modifier = modifier
            .height(6.dp)
            .clip(RoundedCornerShape(3.dp)),
    )
}

@Composable
fun EmptyState(title: String, body: String, modifier: Modifier = Modifier, action: @Composable (() -> Unit)? = null) {
    Column(
        modifier
            .fillMaxWidth()
            .padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(
            body,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        action?.invoke()
    }
}
