// Back navigation for the browser build. Compose's back handlers (BackHandler, and the sheets
// and dialogs of Material 3) answer one dispatcher, which on the web already takes Esc. This
// input adds Slipway's back: while any handler is enabled, Schedule holds one entry in
// Slipway's history, so the Android back button around the web app and the browser's back
// button close Schedule's sheets, dialogs and tabs first, as the back button does in the
// Android app, and only then leave Schedule.
package web

import androidx.navigationevent.NavigationEventInput

class SlipwayBackInput(
    /** Add or remove Schedule's entry in Slipway's history. */
    private val push: () -> Unit,
    private val pop: () -> Unit,
    /** Runs a block once Compose has had a frame to react to a back press. */
    private val later: (() -> Unit) -> Unit,
) : NavigationEventInput() {
    private var enabled = false
    private var holding = false

    override fun onHasEnabledHandlersChanged(hasEnabledHandlers: Boolean) {
        enabled = hasEnabledHandlers
        sync()
    }

    private fun sync() {
        if (enabled && !holding) {
            holding = true
            push()
        } else if (!enabled && holding) {
            holding = false
            pop()
        }
    }

    /** Slipway's back reached Schedule's history entry, which is now gone: the top handler runs. */
    fun back() {
        holding = false
        if (enabled) dispatchOnBackCompleted()
        // A handler still enabled (a sheet over another tab, say) needs an entry again.
        later { sync() }
    }
}
