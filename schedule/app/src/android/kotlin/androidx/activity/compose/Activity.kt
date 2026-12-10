package androidx.activity.compose

import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState

class ManagedActivityResultLauncher<I, O> internal constructor(
    private val contract: ActivityResultContract<I, O>,
    private val onResult: () -> (O) -> Unit,
) {
    fun launch(input: I) = contract.start(input) { onResult()(it) }
}

@Composable
fun <I, O> rememberLauncherForActivityResult(
    contract: ActivityResultContract<I, O>,
    onResult: (O) -> Unit,
): ManagedActivityResultLauncher<I, O> {
    val current = rememberUpdatedState(onResult)
    return remember(contract::class) { ManagedActivityResultLauncher(contract) { current.value } }
}

/**
 * Android's back button. In the browser it is Compose's back handler, which Esc and Slipway's
 * back (the Android back button around the web app, or the browser's) reach: see web.SlipwayBackInput.
 */
@Composable
fun BackHandler(enabled: Boolean = true, onBack: () -> Unit) {
    @OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
    androidx.compose.ui.backhandler.BackHandler(enabled = enabled, onBack = onBack)
}
