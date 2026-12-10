package java.time.format

import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.Temporal

class DateTimeParseException(
    message: String,
    val parsedString: CharSequence,
    val errorIndex: Int,
    cause: Throwable? = null,
) : DateTimeException(message, cause)

enum class TextStyle { FULL, FULL_STANDALONE, SHORT, SHORT_STANDALONE, NARROW, NARROW_STANDALONE }

/** The ISO formatters (what the JDK's ISO_LOCAL_* constants print). */
class DateTimeFormatter private constructor(private val kind: Int) {
    fun format(temporal: Temporal): String = when (kind) {
        DATE -> when (temporal) {
            is LocalDate -> temporal.toString()
            is LocalDateTime -> temporal.toLocalDate().toString()
            else -> unsupported(temporal)
        }
        DATE_TIME -> if (temporal is LocalDateTime) isoDateTime(temporal) else unsupported(temporal)
        else -> if (temporal is LocalDateTime) isoTime(temporal.toLocalTime()) else unsupported(temporal)
    }

    fun format(time: LocalTime): String = if (kind == TIME) isoTime(time) else throw DateTimeException("Unsupported field for a time: $time")

    private fun unsupported(temporal: Temporal): Nothing = throw DateTimeException("Unsupported temporal: $temporal")

    // ISO_LOCAL_TIME always prints seconds, unlike LocalTime.toString().
    private fun isoTime(t: LocalTime): String = if (t.second == 0 && t.nano == 0) "$t:00" else t.toString()
    private fun isoDateTime(t: LocalDateTime): String = "${t.toLocalDate()}T${isoTime(t.toLocalTime())}"

    companion object {
        private const val DATE = 0
        private const val DATE_TIME = 1
        private const val TIME = 2

        val ISO_LOCAL_DATE: DateTimeFormatter = DateTimeFormatter(DATE)
        val ISO_DATE: DateTimeFormatter = ISO_LOCAL_DATE
        val ISO_LOCAL_DATE_TIME: DateTimeFormatter = DateTimeFormatter(DATE_TIME)
        val ISO_LOCAL_TIME: DateTimeFormatter = DateTimeFormatter(TIME)
    }
}
