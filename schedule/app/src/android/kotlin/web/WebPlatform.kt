// What the browser versions of the Android APIs (android.*, androidx.activity.*) do. The entry
// point (src/web/kotlin) fills these in with Slipway's file and share functions.
package web

object WebPlatform {
    /** Share text: the Android share sheet inside Slipway's APK, the browser's share or the clipboard elsewhere. */
    var shareText: (subject: String, text: String) -> Unit = { _, _ -> }

    /** Save [text] as a file called [name] (a download, or the system file picker in the APK). */
    var saveFile: (name: String, mime: String, text: String) -> Unit = { _, _, _ -> }

    /** Let the user pick a file; [onPicked] gets its name and text, or null when they cancel. */
    var openFile: (mimeTypes: List<String>, onPicked: (Pair<String, String>?) -> Unit) -> Unit = { _, done -> done(null) }
}
