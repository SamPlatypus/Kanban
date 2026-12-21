@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.teamscheduler.engine.model.Skills

/**
 * Multi-select dropdown of skill tags: the preset skills, any custom skills already in use, and
 * "Custom skill…" to type a new one. The menu stays open while ticking, so several can be picked.
 */
@Composable
fun SkillPicker(
    label: String,
    selected: Set<String>,
    options: List<String>,
    onChange: (Set<String>) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    placeholder: String = "Choose skills",
    supportingText: String? = null,
) {
    var open by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    var custom by remember { mutableStateOf("") }
    val chosen = Skills.normalize(selected)
    // A custom skill picked here but not saved yet is listed with the others.
    val all = (options.map(Skills::normalize) + Skills.ordered(chosen)).distinct()

    fun addCustom() {
        val added = Skills.parse(custom)
        if (added.isNotEmpty()) onChange(chosen + added)
        custom = ""
        typing = false
    }

    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box {
            OutlinedTextField(
                value = Skills.labels(chosen).joinToString(", "),
                onValueChange = {},
                readOnly = true,
                enabled = enabled,
                label = { Text(label) },
                placeholder = { Text(placeholder) },
                supportingText = supportingText?.let { { Text(it) } },
                maxLines = 3,
                trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null) },
                modifier = Modifier.fillMaxWidth(),
            )
            // Transparent overlay so a tap anywhere on the field opens the menu (read-only fields swallow clicks).
            Box(
                Modifier
                    .matchParentSize()
                    .padding(top = 8.dp, bottom = if (supportingText != null) 24.dp else 0.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .clickable(enabled = enabled, role = Role.DropdownList) { open = true },
            )
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                all.forEach { skill ->
                    val on = skill in chosen
                    DropdownMenuItem(
                        text = { Text(Skills.label(skill)) },
                        leadingIcon = { Checkbox(checked = on, onCheckedChange = null) },
                        onClick = { onChange(if (on) chosen - skill else chosen + skill) },
                        modifier = Modifier.semantics { this.selected = on },
                    )
                }
                HorizontalDivider()
                DropdownMenuItem(
                    text = { Text("Custom skill…") },
                    leadingIcon = { Icon(Icons.Filled.Add, null) },
                    onClick = {
                        open = false
                        typing = true
                    },
                )
            }
        }
        if (typing && enabled) {
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { focus.requestFocus() }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedTextField(
                    value = custom,
                    onValueChange = { custom = it },
                    label = { Text("Custom skill") },
                    placeholder = { Text("e.g. video editing") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { addCustom() }),
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(focus),
                )
                TextButton(onClick = { addCustom() }, enabled = Skills.parse(custom).isNotEmpty()) { Text("Add") }
                IconButton(onClick = {
                    custom = ""
                    typing = false
                }) { Icon(Icons.Filled.Close, "Cancel custom skill") }
            }
        }
    }
}
