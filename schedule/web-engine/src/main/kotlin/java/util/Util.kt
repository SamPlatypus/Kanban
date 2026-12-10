// Browser versions of the few java.util classes Team Scheduler uses.
package java.util

import kotlin.random.Random

/** A locale, identified by its BCP 47 language tag. getDefault() is the browser's language. */
class Locale(language: String, country: String = "", variant: String = "") {
    val language: String = language.lowercase()
    val country: String = country.uppercase()
    val variant: String = variant

    fun toLanguageTag(): String = when {
        language.isEmpty() -> "und"
        country.isEmpty() -> language
        else -> "$language-$country"
    }

    override fun equals(other: Any?): Boolean = other is Locale && toLanguageTag() == other.toLanguageTag()
    override fun hashCode(): Int = toLanguageTag().hashCode()
    override fun toString(): String = if (country.isEmpty()) language else "${language}_$country"

    companion object {
        val ROOT: Locale = Locale("")
        val ENGLISH: Locale = Locale("en")
        val US: Locale = Locale("en", "US")
        val UK: Locale = Locale("en", "GB")

        private var default: Locale? = null

        fun getDefault(): Locale = default ?: forLanguageTag(browserLanguage()).also { default = it }

        fun setDefault(locale: Locale) {
            default = locale
        }

        fun forLanguageTag(tag: String): Locale {
            val parts = tag.split('-', '_').filter { it.isNotEmpty() }
            val language = parts.getOrNull(0)?.takeIf { it != "und" } ?: return ROOT
            val country = parts.drop(1).firstOrNull { it.length == 2 || (it.length == 3 && it.all(Char::isDigit)) } ?: ""
            return Locale(language, country)
        }
    }
}

private fun browserLanguage(): String = js("(globalThis.navigator && globalThis.navigator.language) || 'en'")

/** A random (version 4) UUID, e.g. 3f2b8c1e-…; the engine uses it for new ids. */
class UUID private constructor(private val text: String) {
    override fun toString(): String = text
    override fun equals(other: Any?): Boolean = other is UUID && text == other.text
    override fun hashCode(): Int = text.hashCode()

    companion object {
        fun randomUUID(): UUID {
            val b = Random.Default.nextBytes(16)
            b[6] = ((b[6].toInt() and 0x0f) or 0x40).toByte()
            b[8] = ((b[8].toInt() and 0x3f) or 0x80).toByte()
            val hex = b.joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
            return UUID("${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}")
        }

        fun fromString(name: String): UUID = UUID(name.lowercase())
    }
}

/** A binary-heap priority queue ordered by [comparator], smallest first, like the JDK's. */
class PriorityQueue<E>(private val comparator: Comparator<in E>) : AbstractMutableCollection<E>() {
    private val heap = ArrayList<E>()

    override val size: Int get() = heap.size

    override fun add(element: E): Boolean {
        heap.add(element)
        siftUp(heap.size - 1)
        return true
    }

    fun offer(element: E): Boolean = add(element)

    /** The smallest element, or null when empty (the JDK returns E, typed as a platform type). */
    @Suppress("UNCHECKED_CAST")
    fun peek(): E = heap.firstOrNull() as E

    /** Removes and returns the smallest element, or null when empty (typed E as in the JDK). */
    @Suppress("UNCHECKED_CAST")
    fun poll(): E {
        if (heap.isEmpty()) return null as E
        val top = heap[0]
        val last = heap.removeAt(heap.size - 1)
        if (heap.isNotEmpty()) {
            heap[0] = last
            siftDown(0)
        }
        return top
    }

    fun remove(): E = if (heap.isEmpty()) throw NoSuchElementException() else poll()

    override fun clear() = heap.clear()

    /** Iterates in heap order (not sorted), as the JDK does. */
    override fun iterator(): MutableIterator<E> = object : MutableIterator<E> {
        private var index = 0
        override fun hasNext(): Boolean = index < heap.size
        override fun next(): E = heap[index++]
        override fun remove() = throw UnsupportedOperationException("PriorityQueue iterator removal")
    }

    private fun siftUp(start: Int) {
        var k = start
        val x = heap[k]
        while (k > 0) {
            val parent = (k - 1) ushr 1
            val e = heap[parent]
            if (comparator.compare(x, e) >= 0) break
            heap[k] = e
            k = parent
        }
        heap[k] = x
    }

    private fun siftDown(start: Int) {
        var k = start
        val x = heap[k]
        val half = heap.size ushr 1
        while (k < half) {
            var child = (k shl 1) + 1
            var c = heap[child]
            val right = child + 1
            if (right < heap.size && comparator.compare(c, heap[right]) > 0) {
                child = right
                c = heap[child]
            }
            if (comparator.compare(x, c) <= 0) break
            heap[k] = c
            k = child
        }
        heap[k] = x
    }
}
