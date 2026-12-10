@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SegmentedChoice
import com.teamscheduler.app.ui.theme.LocalStudioColors
import com.teamscheduler.app.ui.theme.toColor
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.theme.Argb
import com.teamscheduler.engine.theme.CustomPaletteSpec
import com.teamscheduler.engine.theme.Oklch
import com.teamscheduler.engine.theme.PaletteAudit
import com.teamscheduler.engine.theme.PaletteGenerator
import com.teamscheduler.engine.theme.SchemeColors
import com.teamscheduler.engine.theme.UrgencyStyle
import com.teamscheduler.engine.model.RandomIdGenerator

/**
 * Custom palette builder. The engine generates full light and dark schemes from a few inputs
 * (hues, vibrancy, tint, urgency style) and nudges every colour until text and graphics meet
 * WCAG contrast; the audit below confirms it. A hex seed sets the inputs from a brand colour.
 */
@Composable
fun PaletteEditorSheet(studio: Studio, vm: SchedulerViewModel, paletteId: String?, onDismiss: () -> Unit) {
    val existing = paletteId?.let { id -> studio.board.customPalettes.firstOrNull { it.id == id } }
    val start = existing?.spec ?: CustomPaletteSpec(primaryHue = 265.0, accentHue = 35.0)
    var name by remember { mutableStateOf(existing?.name ?: "My palette") }
    var primaryHue by remember { mutableDoubleStateOf(start.primaryHue) }
    var accentHue by remember { mutableDoubleStateOf(start.accentHue) }
    var vibrancy by remember { mutableDoubleStateOf(start.vibrancy) }
    var tint by remember { mutableDoubleStateOf(start.tint) }
    var style by remember { mutableStateOf(start.urgencyStyle) }
    var seed by remember { mutableStateOf("") }
    val id = remember { existing?.id ?: RandomIdGenerator.paletteId() }

    val spec = CustomPaletteSpec(primaryHue, accentHue, vibrancy.coerceIn(0.0, 1.0), tint.coerceIn(0.0, 1.0), style)
    val palette = remember(spec, name) { PaletteGenerator.generate(id, name.ifBlank { "Custom" }, spec) }
    val issues = remember(palette) { PaletteAudit.audit(palette) }
    val seedColor = Argb.parseOrNull(seed.trim())

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(bottom = 8.dp),
        ) {
            Text(if (existing == null) "Custom palette" else "Edit ${existing.name}", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 16.dp))
            Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SchemePreview("Light", palette.light, Modifier.weight(1f))
                SchemePreview("Dark", palette.dark, Modifier.weight(1f))
            }
            Text(
                if (issues.isEmpty()) "✓ Every text and graphic pair passes WCAG contrast in both schemes." else "${issues.size} contrast issue(s): " + issues.take(3).joinToString { "${it.scheme} ${it.pair} ${"%.1f".format(it.ratio)}:1" },
                style = MaterialTheme.typography.bodySmall,
                color = if (issues.isEmpty()) LocalStudioColors.current.success else MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 16.dp),
            )

            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Name") },
                    singleLine = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp),
                )
            }
            SectionHeader("Start from a colour")
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = seed,
                    onValueChange = { seed = it.take(9) },
                    label = { Text("Hex, e.g. #3B6EA5") },
                    singleLine = true,
                    isError = seed.isNotBlank() && seedColor == null,
                    modifier = Modifier.weight(1f),
                )
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(seedColor?.toColor() ?: MaterialTheme.colorScheme.surfaceVariant),
                )
                OutlinedButton(
                    enabled = seedColor != null,
                    onClick = {
                        val s = PaletteGenerator.specFromSeeds(seedColor!!, urgencyStyle = style)
                        primaryHue = s.primaryHue
                        accentHue = s.accentHue
                        vibrancy = s.vibrancy
                        tint = s.tint
                    },
                ) { Text("Use") }
            }

            SectionHeader("Tune")
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                HueSlider("Primary hue", primaryHue) { primaryHue = it }
                HueSlider("Accent hue", accentHue) { accentHue = it }
                LabeledSlider("Vibrancy", vibrancy) { vibrancy = it }
                LabeledSlider("Background tint", tint) { tint = it }
                Spacer(Modifier.height(6.dp))
                Text("Urgency colours", style = MaterialTheme.typography.labelLarge)
                SegmentedChoice(UrgencyStyle.entries, style, { it.label }, { style = it })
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
                TextButton(onClick = {
                    vm.dispatch(Command.DeletePalette(existing.id))
                    onDismiss()
                }) { Text("Delete", color = MaterialTheme.colorScheme.error) }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onDismiss) { Text("Cancel") }
            Button(
                enabled = name.isNotBlank(),
                onClick = {
                    if (vm.dispatch(Command.SavePalette(palette))) {
                        vm.dispatch(Command.SetTheme(studio.board.settings.theme.copy(paletteId = palette.id)), announce = false)
                        onDismiss()
                    }
                },
            ) { Text("Save & use") }
        }
    }
}

@Composable
private fun SchemePreview(label: String, s: SchemeColors, modifier: Modifier = Modifier) {
    Column(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .background(s.background.toColor())
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, color = s.onBackground.toColor(), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(s.surface.toColor())
                .padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("Sprint review", color = s.onSurface.toColor(), style = MaterialTheme.typography.labelMedium)
            Text("10:00–11:00", color = s.onSurfaceVariant.toColor(), style = MaterialTheme.typography.labelSmall)
            Box(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(s.primary.toColor())
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            ) {
                Text("Start", color = s.onPrimary.toColor(), style = MaterialTheme.typography.labelSmall)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            s.urgency.forEach { c ->
                Box(
                    Modifier
                        .weight(1f)
                        .height(16.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(c.toColor()),
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            s.members.take(8).forEach { c ->
                Box(
                    Modifier
                        .size(12.dp)
                        .clip(CircleShape)
                        .background(c.toColor()),
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf(s.error, s.warning, s.success).forEach { c ->
                Box(
                    Modifier
                        .width(18.dp)
                        .height(6.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(c.toColor()),
                )
            }
        }
    }
}

@Composable
private fun HueSlider(label: String, hue: Double, onChange: (Double) -> Unit) {
    val stops = remember { (0..12).map { Oklch(0.7, 0.14, it * 30.0).toArgb().toColor() } }
    Text("$label · ${hue.toInt()}°", style = MaterialTheme.typography.labelLarge)
    Box(
        Modifier
            .fillMaxWidth()
            .height(8.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(Brush.horizontalGradient(stops)),
    )
    Slider(value = hue.toFloat(), onValueChange = { onChange(it.toDouble()) }, valueRange = 0f..360f)
}

@Composable
private fun LabeledSlider(label: String, value: Double, onChange: (Double) -> Unit) {
    Text("$label · ${(value * 100).toInt()}%", style = MaterialTheme.typography.labelLarge)
    Slider(value = value.toFloat(), onValueChange = { onChange(it.toDouble()) }, valueRange = 0f..1f)
}
