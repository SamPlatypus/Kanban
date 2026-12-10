package android.net

/**
 * A file the user chose in the browser: a name to save under (CreateDocument), or a picked file's
 * name and text (OpenDocument). Stands in for Android's content:// Uri.
 */
class Uri internal constructor(val name: String, val mimeType: String, val text: String?) {
    override fun toString(): String = name

    companion object {
        fun forSave(name: String, mimeType: String): Uri = Uri(name, mimeType, null)
        fun forPicked(name: String, text: String): Uri = Uri(name, "application/octet-stream", text)
    }
}
