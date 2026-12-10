package android.content

import android.net.Uri
import web.WebPlatform

/**
 * The browser has no content providers: a file to save is offered as a download (or the save
 * dialog of Slipway's Android app) once its stream is closed, and a picked file is read whole.
 */
class ContentResolver internal constructor() {
    fun openOutputStream(uri: Uri, @Suppress("UNUSED_PARAMETER") mode: String = "w"): OutputStream = OutputStream(uri)

    fun openInputStream(uri: Uri): InputStream? = uri.text?.let(::InputStream)

    class OutputStream internal constructor(private val uri: Uri) : AutoCloseable {
        private val bytes = ArrayList<ByteArray>()

        fun write(b: ByteArray) {
            bytes += b
        }

        override fun close() {
            val all = ByteArray(bytes.sumOf { it.size })
            var at = 0
            for (b in bytes) {
                b.copyInto(all, at)
                at += b.size
            }
            WebPlatform.saveFile(uri.name, uri.mimeType, all.decodeToString())
        }
    }

    class InputStream internal constructor(private val text: String) : AutoCloseable {
        fun readBytes(): ByteArray = text.encodeToByteArray()
        override fun close() = Unit
    }
}

/** What screens reach through LocalContext: files and the share sheet. */
open class Context {
    val contentResolver: ContentResolver = ContentResolver()

    /** Only ACTION_SEND (wrapped by Intent.createChooser) is supported: it shares the text. */
    fun startActivity(intent: Intent) {
        val send = if (intent.action == Intent.ACTION_CHOOSER) intent.chooserTarget ?: return else intent
        if (send.action != Intent.ACTION_SEND) return
        WebPlatform.shareText(send.extras[Intent.EXTRA_SUBJECT].orEmpty(), send.extras[Intent.EXTRA_TEXT].orEmpty())
    }
}

class Intent(val action: String) {
    var type: String? = null
    internal val extras = LinkedHashMap<String, String>()
    internal var chooserTarget: Intent? = null

    fun putExtra(name: String, value: String?): Intent {
        if (value != null) extras[name] = value
        return this
    }

    companion object {
        const val ACTION_SEND = "android.intent.action.SEND"
        const val ACTION_CHOOSER = "android.intent.action.CHOOSER"
        const val EXTRA_SUBJECT = "android.intent.extra.SUBJECT"
        const val EXTRA_TEXT = "android.intent.extra.TEXT"
        const val EXTRA_TITLE = "android.intent.extra.TITLE"

        fun createChooser(target: Intent, title: CharSequence?): Intent =
            Intent(ACTION_CHOOSER).also {
                it.chooserTarget = target
                if (title != null) it.extras[EXTRA_TITLE] = title.toString()
            }
    }
}
