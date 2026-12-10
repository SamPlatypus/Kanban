package java.util.concurrent.atomic

/** The browser runs the app on one thread, so a plain counter is atomic. */
class AtomicLong(initialValue: Long = 0) {
    private var value: Long = initialValue

    fun get(): Long = value
    fun set(newValue: Long) {
        value = newValue
    }
    fun getAndIncrement(): Long = value++
    fun incrementAndGet(): Long = ++value
    fun getAndAdd(delta: Long): Long = value.also { value += delta }
    fun addAndGet(delta: Long): Long {
        value += delta
        return value
    }

    override fun toString(): String = value.toString()
}
