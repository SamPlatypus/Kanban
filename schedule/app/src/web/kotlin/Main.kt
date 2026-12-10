// Team Scheduler in the browser: Slipway's Schedule view (www/schedule/index.html).
//
// MainActivity in the Android app becomes this: the same AppRoot and SchedulerViewModel, with
// the data layer (BoardStore) reading and writing Slipway's store, and the Android features
// the screens use (files, sharing, the back button) going through Slipway's page.
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.window.ComposeViewport
import androidx.navigationevent.compose.LocalNavigationEventDispatcherOwner
import com.teamscheduler.app.data.BoardStore
import com.teamscheduler.app.ui.AppRoot
import com.teamscheduler.app.ui.SchedulerViewModel
import web.SlipwayBackInput
import web.WebPlatform

@OptIn(ExperimentalComposeUiApi::class)
fun main() {
    // On its own (a bookmark, a stale tab) Schedule has no board to show: open it inside Slipway.
    if (!insideSlipway()) {
        openInSlipway()
        return
    }
    WebPlatform.shareText = { subject, text -> hostShare(subject, text) }
    WebPlatform.saveFile = { name, mime, text -> hostSave(name, mime, text) }
    WebPlatform.openFile = { types, onPicked -> hostPick(types.joinToString(",")) { text -> onPicked(text?.let { "" to it }) } }
    val back = SlipwayBackInput(push = ::hostPushBack, pop = ::hostPopBack, later = ::afterFrame)
    hostConnectBack { back.back() }

    val vm = SchedulerViewModel(BoardStore())
    // As in onResume: catch up on recurring work that came due while Schedule was out of sight.
    hostOnShown { vm.tick() }
    ComposeViewport {
        val dispatcher = LocalNavigationEventDispatcherOwner.current?.navigationEventDispatcher
        DisposableEffect(dispatcher) {
            dispatcher?.addInput(back)
            onDispose { dispatcher?.removeInput(back) }
        }
        AppRoot(vm)
    }
    loaded()
}

private fun insideSlipway(): Boolean =
    js("(function () { try { return window.parent !== window && !!window.parent.slipwaySchedule; } catch (e) { return false; } })()")

private fun openInSlipway(): Unit = js("location.replace(new URL('../?view=schedule', location.href).href)")

private fun loaded(): Unit = js("document.documentElement.classList.add('ready')")

private fun hostShare(subject: String, text: String): Unit = js("void window.parent.slipwaySchedule.shareText(subject, text)")

private fun hostSave(name: String, mime: String, text: String): Unit = js("void window.parent.slipwaySchedule.saveFile(name, mime, text)")

private fun hostPick(accept: String, onPicked: (String?) -> Unit): Unit =
    js("void window.parent.slipwaySchedule.pickFile(accept).then(function (t) { onPicked(t == null ? null : String(t)); }, function () { onPicked(null); })")

private fun hostPushBack(): Unit = js("void window.parent.slipwaySchedule.pushBack()")

private fun hostPopBack(): Unit = js("void window.parent.slipwaySchedule.popBack()")

private fun hostConnectBack(onBack: () -> Unit): Unit = js("void window.parent.slipwaySchedule.connectBack(onBack)")

private fun hostOnShown(onShown: () -> Unit): Unit = js("void window.parent.slipwaySchedule.onShown(onShown)")

private fun afterFrame(block: () -> Unit): Unit = js("void setTimeout(block, 150)")
