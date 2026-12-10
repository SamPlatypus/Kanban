package androidx.activity.result.contract

import android.net.Uri
import web.WebPlatform

/** A request to the platform that answers with a result, like Android's activity result contracts. */
abstract class ActivityResultContract<I, O> {
    abstract fun start(input: I, onResult: (O) -> Unit)
}

class ActivityResultContracts private constructor() {
    /** Save a new file: the result names it, and the data layer writes it (as a download). */
    open class CreateDocument(private val mimeType: String) : ActivityResultContract<String, Uri?>() {
        override fun start(input: String, onResult: (Uri?) -> Unit) = onResult(Uri.forSave(input, mimeType))
    }

    /** Open an existing file with the browser's file picker. */
    open class OpenDocument : ActivityResultContract<Array<String>, Uri?>() {
        override fun start(input: Array<String>, onResult: (Uri?) -> Unit) =
            WebPlatform.openFile(input.toList()) { picked -> onResult(picked?.let { Uri.forPicked(it.first, it.second) }) }
    }
}
