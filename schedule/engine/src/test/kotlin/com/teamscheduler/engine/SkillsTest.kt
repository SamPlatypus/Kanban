package com.teamscheduler.engine

import com.teamscheduler.engine.command.BoardReducer
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.command.Outcome
import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.ConflictType
import com.teamscheduler.engine.dispatch.Dispatcher
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.SequentialIdGenerator
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.Skills
import com.teamscheduler.engine.model.TaskId
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class SkillsTest {
    @Test
    fun `the preset skills, in picker order`() {
        assertEquals(
            listOf("coding", "design", "creative", "images", "research", "audio", "prompt engineering", "project management", "beta testing", "other"),
            Skills.PRESET,
        )
    }

    @Test
    fun `tags are stored in one form and shown with a capital`() {
        assertEquals("prompt engineering", Skills.normalize("  Prompt   Engineering "))
        assertEquals("Prompt engineering", Skills.label("prompt engineering"))
        assertEquals(setOf("video editing", "voice acting"), Skills.parse(" Video Editing, voice acting; ,"))
        assertTrue(Skills.parse(" , ;").isEmpty())
        assertTrue(Skills.isPreset("Beta Testing"))
        assertFalse(Skills.isPreset("video editing"))
    }

    @Test
    fun `presets keep their order, custom skills follow A to Z`() {
        assertEquals(
            listOf("Coding", "Audio", "Other", "Mixing", "Voice acting"),
            Skills.labels(setOf("voice acting", "other", "MIXING", "audio", "Coding")),
        )
    }

    @Test
    fun `pickers offer the presets, then every custom skill the board uses`() {
        val board = Fx.board(
            listOf(Fx.human(Fx.ALICE, "Alice", skills = setOf("Coding", "Voice Acting"))),
            listOf(Fx.task("mix", null, skills = setOf("mixing", "audio"))),
        ).copy(
            series = listOf(
                RecurringSeries(
                    SeriesId("s"), "Weekly", assigneeId = Fx.ALICE, durationMinutes = 60, startMinute = 9 * 60,
                    rule = RecurrenceRule.Daily(), startDate = Fx.MONDAY, autoComplete = AutoCompletePolicy.MANUAL,
                    requiredSkills = setOf("localisation"),
                ),
            ),
        )
        assertEquals(listOf("localisation", "mixing", "voice acting"), Skills.custom(board))
        assertEquals(Skills.PRESET + listOf("localisation", "mixing", "voice acting"), Skills.options(board))
    }

    @Test
    fun `coverage and missing compare by tag`() {
        assertEquals(1.0, Skills.coverage(emptySet(), emptySet()))
        assertEquals(0.5, Skills.coverage(setOf("coding", "Research"), setOf("research ")))
        assertEquals(listOf("coding"), Skills.missing(setOf("coding", "research"), setOf("Research")))
    }

    @Test
    fun `saved members and tasks keep their skills as tags`() {
        val reducer = BoardReducer(SequentialIdGenerator()) { Fx.NOW }
        val agent = Fx.agent(Fx.AGENT, "Pixel", skills = setOf(" Images", "Prompt  Engineering", "Video Editing"))
        val out = reducer.reduce(Fx.board(), Command.UpsertMember(agent))
        assertIs<Outcome.Applied>(out)
        assertEquals(setOf("images", "prompt engineering", "video editing"), out.state.member(Fx.AGENT)!!.skills)
    }
}

/** The scheduler hands each task to the person or agent tagged with the skills it needs. */
class SkillMatchingTest {
    private val dispatcher = Dispatcher()
    private val pixel = Fx.agent(MemberId("pixel"), "Pixel", skills = setOf("images", "design"))
    private val coder = Fx.agent(MemberId("coder"), "Coder", skills = setOf("coding"))
    private val echo = Fx.agent(MemberId("echo"), "Echo", skills = setOf("audio", "voice acting"))
    private val scout = Fx.agent(MemberId("scout"), "Scout", skills = setOf("research", "coding"))
    private val members = listOf(Fx.owner(), pixel, coder, echo, scout)

    @Test
    fun `each task goes to an agent with its skill tag`() {
        val tasks = listOf(
            Fx.task("icons", assignee = null, skills = setOf("images")),
            Fx.task("sfx", assignee = null, skills = setOf("audio")),
            Fx.task("voice", assignee = null, skills = setOf("Voice Acting")),
            Fx.task("market", assignee = null, skills = setOf("research")),
        )
        val plan = dispatcher.autoDispatch(Fx.board(members, tasks), tasks.map { it.id }, Fx.WEEK, Fx.NOW)
        val byTask = plan.assignments.associate { it.taskId.value to it.memberId }
        assertEquals(mapOf("icons" to pixel.id, "sfx" to echo.id, "voice" to echo.id, "market" to scout.id), byTask)
        assertTrue(plan.unassignable.isEmpty())
    }

    @Test
    fun `nobody with the tag means nobody gets the task`() {
        val task = Fx.task("beta", assignee = null, skills = setOf("beta testing"))
        val plan = dispatcher.autoDispatch(Fx.board(members, listOf(task)), listOf(task.id), Fx.WEEK, Fx.NOW)
        assertTrue(plan.assignments.isEmpty())
        assertEquals(listOf(TaskId("beta")), plan.unassignable.map { it.first })
        assertTrue(dispatcher.rank(task, Fx.board(members, listOf(task)), Fx.WEEK, Fx.NOW).none { it.eligible })
    }

    @Test
    fun `an agent with every tag ranks above one with some`() {
        val task = Fx.task("prototype", assignee = null, skills = setOf("coding", "research"))
        val ranked = dispatcher.rank(task, Fx.board(members, listOf(task)), Fx.WEEK, Fx.NOW)
        assertEquals(scout.id, ranked.first().member.id)
        val partial = ranked.single { it.member.id == coder.id }
        assertTrue(partial.eligible)
        assertEquals(0.5, partial.skillCoverage)
        assertTrue("lacks Research" in partial.reasons, partial.reasons.toString())
        assertFalse(ranked.single { it.member.id == pixel.id }.eligible)
    }

    @Test
    fun `a task without tags can go to anyone`() {
        val task = Fx.task("anything", assignee = null)
        val ranked = dispatcher.rank(task, Fx.board(members, listOf(task)), Fx.WEEK, Fx.NOW)
        assertTrue(ranked.all { it.eligible && it.skillCoverage == 1.0 })
    }

    @Test
    fun `an assignee without the tags is flagged with the missing ones`() {
        val task = Fx.task("jingle", coder.id, Fx.at(1, 10), skills = setOf("audio", "prompt engineering"))
        val gap = ConflictDetector().detect(Fx.board(members, listOf(task)), Fx.NOW).single { it.type == ConflictType.SKILL_GAP }
        assertEquals("Missing: Audio, Prompt engineering.", gap.detail)
    }
}
