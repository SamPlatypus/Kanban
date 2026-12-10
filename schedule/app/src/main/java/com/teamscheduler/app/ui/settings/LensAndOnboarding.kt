@file:OptIn(ExperimentalMaterial3Api::class)

package com.teamscheduler.app.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.teamscheduler.app.ui.SchedulerViewModel
import com.teamscheduler.app.ui.Studio
import com.teamscheduler.app.ui.components.AppIcons
import com.teamscheduler.app.ui.components.MemberAvatar
import com.teamscheduler.app.ui.components.SectionHeader
import com.teamscheduler.app.ui.components.SwitchRow
import com.teamscheduler.engine.access.LensInfo
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.model.Role

/**
 * Role-based lenses: view the board as any member. An agent's lens shows its own queue plus the
 * tasks it hands off to or waits on; collaborators and reviewers see team work with private items
 * masked; observers are read-only.
 */
@Composable
fun LensSheet(studio: Studio, vm: SchedulerViewModel, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(bottom = 16.dp),
        ) {
            Text("View as", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 16.dp))
            Text(
                "Each lens shows what that person or agent can see and do. Switch back to the owner any time.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            if (studio.viewer.role != Role.AGENT) {
                SwitchRow(
                    "Focus on ${studio.viewer.name}'s own work",
                    studio.focus,
                    { vm.dispatch(Command.SetFocus(it), announce = false) },
                    subtitle = "Hides unrelated team work; keeps linked hand-offs",
                )
            }
            HorizontalDivider()
            val groups = studio.board.members.filter { it.active }.groupBy { it.role }
            Role.entries.forEach { role ->
                val members = groups[role].orEmpty()
                if (members.isEmpty()) return@forEach
                SectionHeader(role.label)
                members.forEach { m ->
                    ListItem(
                        leadingContent = { MemberAvatar(m, size = 36.dp) },
                        headlineContent = { Text(LensInfo(m, studio.focus && m.id == studio.viewer.id).title) },
                        supportingContent = { Text(m.role.description) },
                        trailingContent = {
                            if (m.id == studio.viewer.id) Icon(Icons.Filled.Check, "Current lens", tint = MaterialTheme.colorScheme.primary)
                        },
                        modifier = Modifier
                            .clickable {
                                vm.dispatch(Command.SetViewer(m.id), announce = false)
                                onDismiss()
                            }
                            .testTag("lens-${m.id.value}"),
                    )
                }
            }
        }
    }
}

/** First run: explore a populated sample studio, start empty, or restore a backup. */
@Composable
fun OnboardingScreen(vm: SchedulerViewModel, notice: String?) {
    val context = LocalContext.current
    var name by rememberSaveable { mutableStateOf("") }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) vm.importFrom(context.contentResolver, uri)
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Spacer(Modifier.height(24.dp))
            Icon(AppIcons.Week, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(56.dp))
            Text("Team Scheduler", style = MaterialTheme.typography.headlineMedium)
            Text(
                "Plan the week for your studio's people and AI agents. Drag work onto the grid, catch overlaps before they happen, let recurring chores run themselves, and reshuffle in one tap. Works fully offline.",
                style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.widthIn(max = 480.dp),
            )
            if (notice != null) {
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer), shape = RoundedCornerShape(12.dp)) {
                    Text(notice, modifier = Modifier.padding(12.dp), color = MaterialTheme.colorScheme.onErrorContainer)
                }
            }
            Button(
                onClick = vm::startWithSample,
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp)
                    .testTag("start-sample"),
            ) { Text("Explore the sample studio") }
            Text(
                "Three people and four agents with a realistic week, including a few conflicts to resolve.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text("Your name") },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp),
            )
            OutlinedButton(
                onClick = { vm.startEmpty(name.ifBlank { "You" }) },
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 480.dp)
                    .testTag("start-empty"),
            ) { Text("Start an empty studio") }
            TextButton(onClick = { importLauncher.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) }) {
                Text("Restore a backup")
            }
        }
    }
}
