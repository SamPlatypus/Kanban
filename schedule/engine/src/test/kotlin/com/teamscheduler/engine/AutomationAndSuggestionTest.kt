package com.teamscheduler.engine

import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.SequentialIdGenerator
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.recurrence.AutomationKind
import com.teamscheduler.engine.recurrence.AutomationProcessor
import com.teamscheduler.engine.recurrence.RecurrenceMaterializer
import com.teamscheduler.engine.recurrence.SeriesAnalytics
import com.teamscheduler.engine.recurrence.SuggestionSource
import com.teamscheduler.engine.recurrence.TaskSuggestionEngine
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.SlotStart
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class AutomationTest {
    private val ids = SequentialIdGenerator()
    private val automation = AutomationProcessor(ids)
    private val sentinel = Fx.agent(Fx.AGENT, "Sentinel", requiresReview = false)
    private val forge = Fx.agent(Fx.AGENT2, "Forge", requiresReview = true, supervisor = Fx.OWNER)

    private fun series(
        id: String,
        assignee: com.teamscheduler.engine.model.MemberId,
        policy: AutoCompletePolicy,
        startMinute: Int = 9 * 60,
        rule: RecurrenceRule = RecurrenceRule.Daily(),
    ) = RecurringSeries(
        SeriesId(id), id.replaceFirstChar(Char::uppercase), assigneeId = assignee, durationMinutes = 60,
        startMinute = startMinute, rule = rule, startDate = Fx.MONDAY, autoComplete = policy,
    )

    private fun board(vararg series: RecurringSeries) =
        Fx.board(listOf(Fx.owner(), sentinel, forge)).copy(series = series.toList())

    @Test
    fun `materialization is idempotent and honours skipped dates`() {
        val s = series("nightly", Fx.AGENT, AutoCompletePolicy.MANUAL).copy(skippedDates = setOf(Fx.day(2)))
        val b = board(s)
        val mat = RecurrenceMaterializer(ids)
        val created = mat.materialize(b, Fx.WEEK.dateRange, Fx.NOW)
        assertEquals(6, created.size)
        assertTrue(created.none { it.occurrence!!.date == Fx.day(2) })
        val again = mat.materialize(b.copy(tasks = created), Fx.WEEK.dateRange, Fx.NOW)
        assertTrue(again.isEmpty())
    }

    @Test
    fun `complete at end closes agent jobs and routes reviewed work to review`() {
        val start = board(
            series("sweep", Fx.AGENT, AutoCompletePolicy.COMPLETE_AT_END),
            series("refactor", Fx.AGENT2, AutoCompletePolicy.COMPLETE_AT_END),
        )
        val result = automation.run(start, Fx.day(0).atTime(10, 30))
        val sweep = result.state.tasks.single { it.title == "Sweep" && it.occurrence!!.date == Fx.day(0) }
        val refactor = result.state.tasks.single { it.title == "Refactor" && it.occurrence!!.date == Fx.day(0) }
        assertEquals(TaskStatus.DONE, sweep.status)
        assertEquals(Fx.day(0).atTime(10, 0), sweep.completedAt)
        assertEquals(TaskStatus.IN_REVIEW, refactor.status)
        assertEquals(Fx.OWNER, refactor.reviewerId)
        assertTrue(result.events.any { it.kind == AutomationKind.COMPLETED })
        assertTrue(result.events.any { it.kind == AutomationKind.SENT_TO_REVIEW })
        // Future occurrences untouched.
        assertTrue(result.state.tasks.filter { it.occurrence!!.date.isAfter(Fx.day(0)) }.all { it.status == TaskStatus.TODO })
    }

    @Test
    fun `skip if missed only skips work that never started`() {
        val b = board(series("audit", Fx.AGENT, AutoCompletePolicy.SKIP_IF_MISSED))
        val first = automation.run(b, Fx.day(0).atTime(8, 0)).state
        val started = first.tasks.map {
            if (it.occurrence!!.date == Fx.day(1)) it.copy(status = TaskStatus.IN_PROGRESS) else it
        }
        val result = automation.run(first.copy(tasks = started), Fx.day(2).atTime(12, 0)).state
        val byDate = result.tasks.associateBy { it.occurrence!!.date }
        assertEquals(TaskStatus.SKIPPED, byDate.getValue(Fx.day(0)).status)
        assertEquals(TaskStatus.IN_PROGRESS, byDate.getValue(Fx.day(1)).status)
        assertEquals(TaskStatus.SKIPPED, byDate.getValue(Fx.day(2)).status)
    }

    @Test
    fun `carry over moves missed work into the next free slot before the next occurrence`() {
        val weekly = series("planning", Fx.OWNER, AutoCompletePolicy.CARRY_OVER, rule = RecurrenceRule.Weekly(days = setOf(1)))
        val b = board(weekly)
        val seeded = automation.run(b, Fx.day(0).atTime(8, 0)).state
        // Owner is busy Monday 10:30-12:00, so the 09:00 planning missed at 10:20 lands at 12:00.
        val busy = Fx.task("busy", start = Fx.at(0, 10, 30), duration = 90)
        val result = automation.run(seeded.copy(tasks = seeded.tasks + busy), Fx.day(0).atTime(10, 20))
        val planning = result.state.tasks.single { it.occurrence?.date == Fx.day(0) }
        assertEquals(SlotStart(Fx.day(0), 12 * 60), planning.start)
        assertTrue(planning.occurrence!!.detached)
        assertEquals(TaskStatus.TODO, planning.status)
        assertTrue(planning.statusNote.startsWith("Carried over"))
        assertEquals(AutomationKind.CARRIED_OVER, result.events.last().kind)
    }

    @Test
    fun `manual policies are never touched`() {
        val b = board(series("manual", Fx.OWNER, AutoCompletePolicy.MANUAL))
        val seeded = automation.run(b, Fx.day(0).atTime(8, 0)).state
        val result = automation.run(seeded, Fx.day(3).atTime(23, 0))
        assertTrue(result.state.tasks.all { it.status == TaskStatus.TODO })
    }

    @Test
    fun `series stats count streaks and completion`() {
        val s = series("daily", Fx.OWNER, AutoCompletePolicy.MANUAL)
        val tasks = RecurrenceMaterializer(ids).materialize(board(s), DateRange(Fx.day(0), Fx.day(4)), Fx.NOW).map {
            when (it.occurrence!!.date) {
                Fx.day(0) -> it.copy(status = TaskStatus.SKIPPED)
                Fx.day(1), Fx.day(2), Fx.day(3) -> it.copy(status = TaskStatus.DONE)
                else -> it
            }
        }
        val stats = SeriesAnalytics.stats(board(s).copy(tasks = tasks), s, Fx.day(4))
        assertEquals(3, stats.streak)
        assertEquals(0.75, stats.completionRate)
        assertEquals(Fx.day(4), stats.nextDate)
    }
}

class SuggestionTest {
    private val engine = TaskSuggestionEngine()

    private fun board(): BoardState {
        val s = RecurringSeries(
            SeriesId("nightly"), "Nightly regression sweep", assigneeId = Fx.AGENT, durationMinutes = 45,
            rule = RecurrenceRule.Daily(), startDate = Fx.MONDAY, autoComplete = AutoCompletePolicy.COMPLETE_AT_END,
            priority = Priority.P1,
        )
        val history = listOf(
            Fx.task("a", duration = 30).copy(title = "Write release notes"),
            Fx.task("b", duration = 30).copy(title = "Write release notes"),
            Fx.task("c", duration = 90).copy(title = "Write release notes"),
            Fx.task("d").copy(title = "Review pull requests"),
        )
        return Fx.board(listOf(Fx.owner(), Fx.agent(Fx.AGENT, "Sentinel")), history).copy(series = listOf(s))
    }

    @Test
    fun `prefix match brings series defaults`() {
        val top = engine.suggest(board(), "nig", Fx.NOW).first()
        assertEquals("Nightly regression sweep", top.title)
        assertEquals(SuggestionSource.SERIES, top.source)
        assertEquals(45, top.durationMinutes)
        assertEquals(Fx.AGENT, top.assigneeId)
        assertEquals(AutoCompletePolicy.COMPLETE_AT_END, top.autoComplete)
    }

    @Test
    fun `history suggestions use the most common duration`() {
        val top = engine.suggest(board(), "release", Fx.NOW).first()
        assertEquals("Write release notes", top.title)
        assertEquals(30, top.durationMinutes)
        assertEquals(3, top.uses)
    }

    @Test
    fun `fuzzy subsequence and ranking`() {
        assertTrue(TaskSuggestionEngine.matchScore("nrs", "nightly regression sweep") > 0)
        assertEquals(0.0, TaskSuggestionEngine.matchScore("xyz", "nightly regression sweep"))
        assertTrue(TaskSuggestionEngine.matchScore("night", "nightly sweep") > TaskSuggestionEngine.matchScore("sweep", "nightly sweep"))
        val titles = engine.suggest(board(), "r", Fx.NOW).map { it.title }
        assertEquals(titles.distinct(), titles)
        assertTrue(engine.suggest(board(), "", Fx.NOW, limit = 10).size == 3)
    }
}
