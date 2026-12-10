package com.teamscheduler.engine.recurrence

import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.time.WallClock
import java.time.LocalDateTime
import kotlin.math.exp
import kotlin.math.ln

enum class SuggestionSource { SERIES, HISTORY }

/** A title completion plus the defaults it brings along (duration, assignee, priority, …). */
data class TaskSuggestion(
    val title: String,
    val source: SuggestionSource,
    val priority: Priority,
    val durationMinutes: Int,
    val assigneeId: MemberId?,
    val requiredSkills: Set<String>,
    val resources: Set<String>,
    val autoComplete: AutoCompletePolicy,
    val seriesId: SeriesId?,
    val uses: Int,
    val score: Double,
)

/**
 * Autocomplete for the task title field. Learns from recurring series and past tasks: typing
 * "nig" offers "Nightly regression sweep" with its usual agent, duration and priority.
 */
class TaskSuggestionEngine {

    fun suggest(state: BoardState, query: String, now: LocalDateTime, limit: Int = 5): List<TaskSuggestion> {
        val q = normalize(query)
        val nowAbs = WallClock.absMinute(now)
        val candidates = mutableListOf<TaskSuggestion>()

        for (s in state.series) {
            val match = matchScore(q, normalize(s.title))
            if (match <= 0.0) continue
            val uses = state.tasks.count { it.occurrence?.seriesId == s.id }
            candidates += TaskSuggestion(
                title = s.title,
                source = SuggestionSource.SERIES,
                priority = s.priority,
                durationMinutes = s.durationMinutes,
                assigneeId = s.assigneeId,
                requiredSkills = s.requiredSkills,
                resources = s.resources,
                autoComplete = s.autoComplete,
                seriesId = s.id,
                uses = uses,
                score = match * 1.15 + 0.08 * ln(1.0 + uses) + if (s.paused) 0.0 else 0.05,
            )
        }

        val seriesTitles = state.series.map { normalize(it.title) }.toSet()
        val history = state.tasks.filter { it.occurrence == null }.groupBy { normalize(it.title) }
        for ((key, group) in history) {
            if (key.isEmpty() || key in seriesTitles) continue
            val match = matchScore(q, key)
            if (match <= 0.0) continue
            val latest = group.maxByOrNull { it.createdAt }!!
            val commonDuration = group.groupingBy { it.durationMinutes }.eachCount()
                .maxWithOrNull(compareBy<Map.Entry<Int, Int>> { it.value }.thenBy { -it.key })!!.key
            val ageDays = (nowAbs - WallClock.absMinute(latest.createdAt)).coerceAtLeast(0) / 1440.0
            candidates += TaskSuggestion(
                title = latest.title,
                source = SuggestionSource.HISTORY,
                priority = latest.priority,
                durationMinutes = commonDuration,
                assigneeId = latest.assigneeId,
                requiredSkills = latest.requiredSkills,
                resources = latest.resources,
                autoComplete = latest.autoComplete,
                seriesId = null,
                uses = group.size,
                score = match + 0.1 * ln(1.0 + group.size) + 0.1 * exp(-ageDays / 14.0),
            )
        }

        return candidates
            .sortedWith(compareByDescending<TaskSuggestion> { it.score }.thenBy { it.title.lowercase() })
            .distinctBy { normalize(it.title) }
            .take(limit)
    }

    companion object {
        fun normalize(s: String): String = s.trim().lowercase().replace(Regex("\\s+"), " ")

        /**
         * 0 when [query] does not match [title]; otherwise a quality in (0, 1]:
         * whole-title prefix > word prefix > substring > in-order subsequence.
         * An empty query matches everything weakly so recent templates can be listed.
         */
        fun matchScore(query: String, title: String): Double {
            if (query.isEmpty()) return 0.2
            if (title.isEmpty()) return 0.0
            if (title == query) return 1.0
            if (title.startsWith(query)) return 0.9 + 0.1 * query.length / title.length
            val words = title.split(' ')
            if (words.any { it.startsWith(query) }) return 0.7 + 0.1 * query.length / title.length
            if (title.contains(query)) return 0.55
            // Subsequence: every query char appears in order (e.g. "nrs" → "nightly regression sweep").
            var qi = 0
            var gaps = 0
            var lastMatch = -1
            for ((ti, ch) in title.withIndex()) {
                if (qi < query.length && ch == query[qi]) {
                    if (lastMatch >= 0 && ti - lastMatch > 1) gaps++
                    lastMatch = ti
                    qi++
                }
            }
            if (qi < query.length || query.length < 2) return 0.0
            return (0.45 - 0.04 * gaps).coerceAtLeast(0.15)
        }
    }
}
