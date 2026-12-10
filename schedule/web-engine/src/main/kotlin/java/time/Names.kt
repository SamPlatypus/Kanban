package java.time

import java.time.format.TextStyle
import java.util.Locale

/**
 * Day and month names. The JDK takes them from CLDR for the device's locale; the browser's Intl
 * API uses the same CLDR data, so a phone set to English gets "Mon" / "Monday" / "M" in both.
 */
internal object Names {
    private val WEEKDAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
    private val cache = HashMap<String, String>()

    fun weekday(value: Int, style: TextStyle, locale: Locale): String =
        name("w", value, style, locale) { WEEKDAYS[value - 1] }

    fun month(value: Int, style: TextStyle, locale: Locale): String =
        name("m", value, style, locale) { MONTHS[value - 1] }

    private fun name(kind: String, value: Int, style: TextStyle, locale: Locale, english: () -> String): String {
        val width = when (style) {
            TextStyle.FULL, TextStyle.FULL_STANDALONE -> "long"
            TextStyle.SHORT, TextStyle.SHORT_STANDALONE -> "short"
            TextStyle.NARROW, TextStyle.NARROW_STANDALONE -> "narrow"
        }
        val tag = locale.toLanguageTag()
        return cache.getOrPut("$kind|$value|$width|$tag") {
            val fromIntl = try {
                if (kind == "w") intlWeekday(tag, width, value) else intlMonth(tag, width, value)
            } catch (_: Throwable) {
                null
            }
            fromIntl?.takeIf { it.isNotBlank() } ?: fallback(english(), width)
        }
    }

    private fun fallback(full: String, width: String): String = when (width) {
        "long" -> full
        "short" -> full.take(3)
        else -> full.take(1)
    }
}

// 2024-01-01 was a Monday; UTC keeps the browser's zone out of it.
private fun intlWeekday(tag: String, width: String, day: Int): String =
    js("new Intl.DateTimeFormat(tag === 'und' ? 'en' : tag, { weekday: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, day)))")

private fun intlMonth(tag: String, width: String, month: Int): String =
    js("new Intl.DateTimeFormat(tag === 'und' ? 'en' : tag, { month: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 15)))")
