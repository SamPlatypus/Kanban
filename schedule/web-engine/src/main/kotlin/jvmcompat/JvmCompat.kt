// java.lang.Math and String.format for the browser.
//
// On the JVM, Kotlin code sees java.lang.Math and kotlin.text.format without importing them. The
// browser has neither, so each package of the scheduler that uses them gets the same names from
// PackageAliases.kt, backed by this file. The sources themselves are unchanged.
package jvmcompat

import kotlin.math.PI

object JvmMath {
    fun floorDiv(x: Int, y: Int): Int {
        val q = x / y
        return if ((x % y != 0) && ((x xor y) < 0)) q - 1 else q
    }

    fun floorDiv(x: Long, y: Long): Long {
        val q = x / y
        return if ((x % y != 0L) && ((x xor y) < 0)) q - 1 else q
    }

    fun floorDiv(x: Long, y: Int): Long = floorDiv(x, y.toLong())

    fun floorMod(x: Int, y: Int): Int = x - floorDiv(x, y) * y

    fun floorMod(x: Long, y: Long): Long = x - floorDiv(x, y) * y

    fun floorMod(x: Long, y: Int): Int = floorMod(x, y.toLong()).toInt()

    fun toDegrees(angrad: Double): Double = angrad * (180.0 / PI)

    fun toRadians(angdeg: Double): Double = angdeg * (PI / 180.0)
}

/**
 * The subset of java.util.Formatter the scheduler uses: %d, %x, %X, %s, %f and %%, with the
 * 0 and - flags, a width and (for %f) a precision. %f rounds half up, as the JDK does.
 */
fun jvmFormat(format: String, vararg args: Any?): String {
    val out = StringBuilder()
    var next = 0
    var i = 0
    while (i < format.length) {
        val c = format[i]
        if (c != '%') {
            out.append(c)
            i++
            continue
        }
        val m = SPEC.matchAt(format, i) ?: throw IllegalArgumentException("Unsupported format at $i in \"$format\"")
        val (flags, width, precision, conversion) = m.destructured
        i += m.value.length
        if (conversion == "%") {
            out.append('%')
            continue
        }
        if (conversion == "n") {
            out.append('\n')
            continue
        }
        val arg = args.getOrElse(next++) { throw IllegalArgumentException("Missing argument for %$conversion in \"$format\"") }
        val body = when (conversion) {
            "d" -> (arg as Number).toLong().toString()
            "x" -> hex(arg as Number)
            "X" -> hex(arg as Number).uppercase()
            "s" -> arg.toString()
            "S" -> arg.toString().uppercase()
            "f" -> fixed((arg as Number).toDouble(), if (precision.isEmpty()) 6 else precision.toInt())
            else -> throw IllegalArgumentException("Unsupported conversion %$conversion")
        }
        out.append(pad(body, flags, width.toIntOrNull() ?: 0))
    }
    return out.toString()
}

private val SPEC = Regex("""%([-0+ ,]*)(\d+)?(?:\.(\d+))?([dxXsSfn%])""")

private fun hex(n: Number): String = when (n) {
    is Int -> n.toUInt().toString(16)
    is Long -> n.toULong().toString(16)
    is Short -> n.toUShort().toString(16)
    is Byte -> n.toUByte().toString(16)
    else -> n.toLong().toULong().toString(16)
}

private fun pad(body: String, flags: String, width: Int): String {
    if (body.length >= width) return body
    return when {
        '-' in flags -> body.padEnd(width)
        '0' in flags -> {
            val negative = body.startsWith('-')
            val digits = if (negative) body.substring(1) else body
            (if (negative) "-" else "") + digits.padStart(width - (if (negative) 1 else 0), '0')
        }
        else -> body.padStart(width)
    }
}

/** [value] with [precision] decimals, rounding its shortest decimal form half up (the JDK's %f). */
private fun fixed(value: Double, precision: Int): String {
    if (value.isNaN()) return "NaN"
    if (value.isInfinite()) return if (value > 0) "Infinity" else "-Infinity"
    val negative = value < 0 || (value == 0.0 && 1.0 / value < 0)
    // Shortest round-trip digits and decimal exponent: value = 0.d1d2d3… × 10^exp
    val (digits, exp) = shortestDigits(kotlin.math.abs(value))
    // Position of the decimal point within the digit string, then pad so every needed digit exists.
    var intLen = exp
    var ds = digits
    if (intLen <= 0) {
        ds = "0".repeat(-intLen + 1) + ds
        intLen = 1
    }
    val needed = intLen + precision
    if (ds.length < needed + 1) ds = ds.padEnd(needed + 1, '0')
    val keep = ds.substring(0, needed).map { it - '0' }.toMutableList()
    if (ds[needed] >= '5') {
        var k = keep.size - 1
        while (k >= 0) {
            if (keep[k] == 9) {
                keep[k] = 0
                k--
            } else {
                keep[k]++
                break
            }
        }
        if (k < 0) {
            keep.add(0, 1)
            intLen++
        }
    }
    val intPart = keep.subList(0, intLen).joinToString("").trimStart('0').ifEmpty { "0" }
    val fracPart = keep.subList(intLen, keep.size).joinToString("")
    val text = if (precision > 0) "$intPart.$fracPart" else intPart
    val isZero = keep.all { it == 0 }
    return if (negative && !isZero) "-$text" else text
}

private fun shortestDigits(abs: Double): Pair<String, Int> {
    if (abs == 0.0) return "0" to 1
    val s = jsShortest(abs) // e.g. "123.45", "0.000123", "1.5e+21", "1e-7"
    val ePos = s.indexOfFirst { it == 'e' || it == 'E' }
    val mantissa = if (ePos >= 0) s.substring(0, ePos) else s
    val e10 = if (ePos >= 0) s.substring(ePos + 1).toInt() else 0
    val dot = mantissa.indexOf('.')
    val intDigits = if (dot >= 0) mantissa.substring(0, dot) else mantissa
    val fracDigits = if (dot >= 0) mantissa.substring(dot + 1) else ""
    var all = intDigits + fracDigits
    var exp = intDigits.length + e10
    val lead = all.indexOfFirst { it != '0' }
    exp -= lead
    all = all.substring(lead).trimEnd('0').ifEmpty { "0" }
    return all to exp
}

private fun jsShortest(x: Double): String = js("String(x)")

/** Iterable.toSortedSet(): the JVM's TreeSet iterates in natural order, so does this. */
fun <T : Comparable<T>> sortedSetOf(items: Iterable<T>): MutableSet<T> = items.sorted().toCollection(LinkedHashSet())

/** Map.toSortedMap(): entries in natural key order, as the JVM's TreeMap. */
fun <K : Comparable<K>, V> sortedMapOf(map: Map<out K, V>): MutableMap<K, V> =
    map.entries.sortedBy { it.key }.associateTo(LinkedHashMap()) { it.key to it.value }

/** java.nio.charset.Charset, by name only: the browser build reads and writes UTF-8. */
class Charset(val name: String)
