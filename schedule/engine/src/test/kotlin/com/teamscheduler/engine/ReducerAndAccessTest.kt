package com.teamscheduler.engine

import com.teamscheduler.engine.access.AccessPolicy
import com.teamscheduler.engine.access.AgentQueue
import com.teamscheduler.engine.access.LensInfo
import com.teamscheduler.engine.access.QueueState
import com.teamscheduler.engine.access.StatusMachine
import com.teamscheduler.engine.access.ViewProjection
import com.teamscheduler.engine.command.BoardReducer
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.command.History
import com.teamscheduler.engine.command.Outcome
import com.teamscheduler.engine.command.TaskDraft
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.SeriesId
import com.teamscheduler.engine.model.SequentialIdGenerator
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility
import com.teamscheduler.engine.priority.PriorityScorer
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.CustomPaletteSpec
import com.teamscheduler.engine.theme.PaletteGenerator
import com.teamscheduler.engine.theme.ThemeSelection
import com.teamscheduler.engine.time.SlotStart
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class BoardReducerTest {
    private val reducer = BoardReducer(SequentialIdGenerator()) { Fx.NOW }
    private val owner = Fx.owner()
    private val alice = Fx.human(Fx.ALICE, "Alice")
    private val theo = Fx.human(Fx.BOB, "Theo", role = Role.REVIEWER)
    private val forge = Fx.agent(Fx.AGENT, "Forge", requiresReview = true, supervisor = Fx.OWNER)
    private val members = listOf(owner, alice, theo, forge)

    private fun board(vararg tasks: com.teamscheduler.engine.model.Task) = Fx.board(members, tasks.toList())
    private fun ok(state: BoardState, cmd: Command, actor: Member = owner): BoardState {
        val out = reducer.reduce(state, cmd, actor)
        assertIs<Outcome.Applied>(out, "expected $cmd to apply but got $out")
        return out.state
    }
    private fun rejected(state: BoardState, cmd: Command, actor: Member = owner): String {
        val out = reducer.reduce(state, cmd, actor)
        assertIs<Outcome.Rejected>(out, "expected $cmd to be rejected")
        return out.reason
    }

    @Test
    fun `create, edit and delete with cleanup`() {
        var s = ok(board(), Command.CreateTask(TaskDraft("  Ship it ", resources = setOf(" GPU "), durationMinutes = 3)))
        val created = s.tasks.single()
        assertEquals("Ship it", created.title)
        assertEquals(setOf("gpu"), created.resources)
        assertEquals(5, created.durationMinutes)
        assertEquals(1L, s.revision)

        s = ok(s, Command.CreateTask(TaskDraft("Follow-up", dependsOn = setOf(created.id))))
        val follow = s.tasks.last()
        s = ok(s, Command.DeleteTask(created.id))
        assertTrue(s.task(follow.id)!!.dependsOn.isEmpty())
        assertTrue(rejected(s, Command.CreateTask(TaskDraft("  "))).contains("title"))
    }

    @Test
    fun `dependency loops are rejected`() {
        val s = board(Fx.task("a"), Fx.task("b", deps = setOf("a")))
        val reason = rejected(s, Command.UpdateTask(TaskId("a"), TaskDraft.from(s.task(TaskId("a"))!!).copy(dependsOn = setOf(TaskId("b")))))
        assertTrue(reason.contains("loop"))
    }

    @Test
    fun `placing respects midnight, permissions and closed state`() {
        val s = board(Fx.task("a", Fx.ALICE), Fx.task("done", status = TaskStatus.DONE, duration = 120))
        val moved = ok(s, Command.PlaceTask(TaskId("a"), Fx.at(1, 10)), alice)
        assertEquals(Fx.at(1, 10), moved.task(TaskId("a"))!!.start)
        rejected(s, Command.PlaceTask(TaskId("a"), Fx.at(1, 10)), theo)
        rejected(s, Command.PlaceTask(TaskId("a"), SlotStart(Fx.day(1), 23 * 60 + 30)))
        rejected(s, Command.PlaceTask(TaskId("done"), Fx.at(1, 10)))
        // Owner can hand the task to an agent while dropping it.
        val handed = ok(s, Command.PlaceTask(TaskId("a"), Fx.at(1, 10), Fx.AGENT))
        assertEquals(Fx.AGENT, handed.task(TaskId("a"))!!.assigneeId)
        // A collaborator cannot hand work to someone else.
        rejected(s, Command.PlaceTask(TaskId("a"), Fx.at(1, 10), Fx.AGENT), alice)
    }

    @Test
    fun `agent work routes through review and the reviewer approves`() {
        val s = board(Fx.task("job", Fx.AGENT, status = TaskStatus.IN_PROGRESS))
        val submitted = ok(s, Command.ChangeStatus(TaskId("job"), TaskStatus.DONE), forge)
        val job = submitted.task(TaskId("job"))!!
        assertEquals(TaskStatus.IN_REVIEW, job.status)
        assertEquals(Fx.OWNER, job.reviewerId)
        rejected(submitted, Command.ChangeStatus(TaskId("job"), TaskStatus.DONE), forge)
        val approved = ok(submitted, Command.ChangeStatus(TaskId("job"), TaskStatus.DONE), owner)
        assertEquals(TaskStatus.DONE, approved.task(TaskId("job"))!!.status)
        assertNotNull(approved.task(TaskId("job"))!!.completedAt)
        val reopened = ok(approved, Command.ChangeStatus(TaskId("job"), TaskStatus.TODO))
        assertNull(reopened.task(TaskId("job"))!!.completedAt)
    }

    @Test
    fun `reviewer can approve or return only what they review`() {
        val s = board(
            Fx.task("mine", Fx.ALICE, status = TaskStatus.IN_REVIEW).copy(reviewerId = Fx.BOB),
            Fx.task("other", Fx.ALICE, status = TaskStatus.IN_REVIEW).copy(reviewerId = Fx.OWNER),
        )
        val returned = ok(s, Command.ChangeStatus(TaskId("mine"), TaskStatus.IN_PROGRESS), theo)
        assertEquals("Changes requested", returned.task(TaskId("mine"))!!.statusNote)
        rejected(s, Command.ChangeStatus(TaskId("other"), TaskStatus.DONE), theo)
        rejected(s, Command.CreateTask(TaskDraft("x")), theo)
    }

    @Test
    fun `agents cannot create or edit others work`() {
        val s = board(Fx.task("ownerTask"))
        rejected(s, Command.CreateTask(TaskDraft("x")), forge)
        rejected(s, Command.ChangeStatus(TaskId("ownerTask"), TaskStatus.IN_PROGRESS), forge)
        rejected(s, Command.UpsertMember(alice.copy(name = "A")), forge)
    }

    @Test
    fun `collaborators create tasks for themselves`() {
        val s = ok(board(), Command.CreateTask(TaskDraft("Sketch")), alice)
        assertEquals(Fx.ALICE, s.tasks.single().assigneeId)
        rejected(board(), Command.CreateTask(TaskDraft("Sketch", assigneeId = Fx.AGENT)), alice)
    }

    @Test
    fun `member rules protect the owner and agent roles`() {
        val s = board(Fx.task("t", Fx.ALICE).copy(reviewerId = Fx.BOB))
        rejected(s, Command.SetMemberActive(Fx.OWNER, false))
        rejected(s, Command.RemoveMember(Fx.OWNER))
        rejected(s, Command.UpsertMember(forge.copy(role = Role.COLLABORATOR)))
        rejected(s, Command.UpsertMember(alice.copy(kind = MemberKind.HUMAN, role = Role.AGENT)))
        val removed = ok(s, Command.RemoveMember(Fx.ALICE))
        assertNull(removed.task(TaskId("t"))!!.assigneeId)
        val noReviewer = ok(removed, Command.RemoveMember(Fx.BOB))
        assertNull(noReviewer.task(TaskId("t"))!!.reviewerId)
        val human = ok(s, Command.UpsertMember(alice.copy(maxConcurrent = 4)))
        assertEquals(1, human.member(Fx.ALICE)!!.maxConcurrent)
    }

    @Test
    fun `series upsert materializes and deleting an instance skips that date`() {
        val series = RecurringSeries(SeriesId("s1"), "Standup", assigneeId = Fx.OWNER, durationMinutes = 15, startMinute = 9 * 60 + 30,
            rule = RecurrenceRule.Daily(weekdaysOnly = true), startDate = Fx.MONDAY)
        var s = ok(board(), Command.UpsertSeries(series))
        assertEquals(10, s.tasks.size, "two weeks of weekdays")
        val tuesday = s.tasks.single { it.occurrence!!.date == Fx.day(1) }
        s = ok(s, Command.DeleteTask(tuesday.id))
        assertTrue(Fx.day(1) in s.series.single().skippedDates)
        // Editing the series moves untouched future instances to the new time.
        s = ok(s, Command.UpsertSeries(s.series.single().copy(startMinute = 10 * 60, title = "Stand-up")))
        assertTrue(s.tasks.all { it.start!!.minute == 10 * 60 && it.title == "Stand-up" })
        assertEquals(9, s.tasks.size)
        // Switching to Mondays only drops the other untouched instances.
        s = ok(s, Command.UpsertSeries(s.series.single().copy(rule = RecurrenceRule.Weekly(days = setOf(1)))))
        assertEquals(2, s.tasks.size)
        s = ok(s, Command.DeleteSeries(SeriesId("s1")))
        assertTrue(s.tasks.isEmpty())
    }

    @Test
    fun `completing a recurring instance ensures the next one exists`() {
        val series = RecurringSeries(SeriesId("s1"), "Monthly report", assigneeId = Fx.OWNER, rule = RecurrenceRule.MonthlyByDay(dayOfMonth = 8), startDate = Fx.MONDAY)
        var s = ok(board(), Command.UpsertSeries(series))
        assertEquals(1, s.tasks.size)
        s = ok(s, Command.ChangeStatus(s.tasks.single().id, TaskStatus.DONE))
        assertEquals(2, s.tasks.size)
        assertEquals(Fx.MONDAY.plusMonths(1).withDayOfMonth(8), s.tasks.last().occurrence!!.date)
    }

    @Test
    fun `theme commands validate palettes`() {
        val custom = PaletteGenerator.generate("p1", "Ocean", CustomPaletteSpec(220.0, 30.0))
        var s = ok(board(), Command.SavePalette(custom))
        assertEquals("p1", s.settings.theme.paletteId)
        rejected(s, Command.SetTheme(ThemeSelection("nope")))
        rejected(s, Command.DeletePalette(BuiltInPalettes.DESERT_ID))
        s = ok(s, Command.DeletePalette("p1"))
        assertEquals(BuiltInPalettes.FOREST_ID, s.settings.theme.paletteId)
    }

    @Test
    fun `history undoes and redoes`() {
        val a = board()
        val b = ok(a, Command.CreateTask(TaskDraft("x")))
        var h = History().record(a, "Create task")
        assertTrue(h.canUndo)
        val (h2, undone) = h.undo(b)!!
        assertEquals(a, undone.state)
        assertTrue(h2.canRedo)
        val (h3, redone) = h2.redo(a)!!
        assertEquals(b, redone.state)
        h = h3
        assertEquals("Create task", h.undoLabel)
        repeat(60) { h = h.record(a, "n$it") }
        assertEquals(50, h.past.size)
    }
}

class AccessAndViewsTest {
    private val owner = Fx.owner()
    private val alice = Fx.human(Fx.ALICE, "Alice")
    private val forge = Fx.agent(Fx.AGENT, "Forge")
    private val scout = Fx.agent(Fx.AGENT2, "Scout")
    private val board = Fx.board(
        listOf(owner, alice, forge, scout),
        listOf(
            Fx.task("forgeJob", Fx.AGENT, Fx.at(1, 10), resources = setOf("staging-db")),
            Fx.task("review", Fx.OWNER, Fx.at(1, 12), deps = setOf("forgeJob")),
            Fx.task("qa", Fx.ALICE, Fx.at(1, 10), resources = setOf("staging-db")),
            Fx.task("secret", Fx.OWNER, Fx.at(2, 10)).copy(visibility = Visibility.PRIVATE),
            Fx.task("scoutJob", Fx.AGENT2, Fx.at(2, 9)),
        ),
    )

    @Test
    fun `agent lens shows own queue, linked work and redacted resource holders`() {
        val views = ViewProjection.project(board, forge, focus = false).associateBy { it.task.id.value }
        assertEquals(setOf("forgeJob", "review", "qa"), views.keys)
        assertFalse(views.getValue("forgeJob").context)
        assertTrue(views.getValue("review").context)
        assertFalse(views.getValue("review").redacted)
        assertTrue(views.getValue("qa").redacted)
        assertEquals("Busy", views.getValue("qa").displayTitle)
        assertEquals("Forge's queue", LensInfo(forge, false).title)
    }

    @Test
    fun `private tasks are redacted for collaborators but not the owner`() {
        val aliceView = ViewProjection.project(board, alice, focus = false).associateBy { it.task.id.value }
        assertTrue(aliceView.getValue("secret").redacted)
        assertFalse(aliceView.getValue("forgeJob").redacted)
        assertFalse(aliceView.getValue("forgeJob").canSchedule)
        assertTrue(aliceView.getValue("qa").canSchedule)
        val ownerView = ViewProjection.project(board, owner, focus = false)
        assertTrue(ownerView.none { it.redacted })
        assertEquals(board.tasks.size, ownerView.size)
    }

    @Test
    fun `focus mode narrows to own work plus context`() {
        val focus = ViewProjection.project(board, owner, focus = true).map { it.task.id.value }.toSet()
        assertEquals(setOf("review", "secret", "forgeJob"), focus)
    }

    @Test
    fun `agent queue orders running, ready, waiting, review`() {
        val tasks = listOf(
            Fx.task("w", Fx.AGENT, Fx.at(1, 9), deps = setOf("blocker")),
            Fx.task("blocker", Fx.OWNER),
            Fx.task("r2", Fx.AGENT, Fx.at(2, 9)),
            Fx.task("r1", Fx.AGENT, Fx.at(1, 9)),
            Fx.task("run", Fx.AGENT, Fx.at(0, 9), status = TaskStatus.IN_PROGRESS),
            Fx.task("rev", Fx.AGENT, Fx.at(0, 8), status = TaskStatus.IN_REVIEW).copy(reviewerId = Fx.OWNER),
        )
        val state = Fx.board(listOf(owner, forge), tasks)
        val scores = PriorityScorer().scoreAll(state, Fx.NOW)
        val queue = AgentQueue.build(state, Fx.AGENT, scores)
        assertEquals(listOf("run", "r1", "r2", "w", "rev"), queue.map { it.task.id.value })
        assertEquals(QueueState.WAITING, queue[3].state)
        assertEquals("blocker", queue[3].blockers.single().id.value)
        assertEquals(listOf("rev"), AgentQueue.reviewInbox(state, Fx.OWNER).map { it.id.value })
        val brief = AgentQueue.brief(state, Fx.AGENT, scores, Fx.NOW)
        assertTrue(brief.startsWith("# Forge — dispatch queue"))
        assertTrue(brief.contains("## Waiting"))
        assertTrue(brief.contains("Waiting on: Blocker (Owner, to do)"))
    }

    @Test
    fun `status machine guards transitions`() {
        assertTrue(StatusMachine.allowed(TaskStatus.TODO, TaskStatus.IN_PROGRESS))
        assertFalse(StatusMachine.allowed(TaskStatus.DONE, TaskStatus.IN_REVIEW))
        assertFalse(StatusMachine.allowed(TaskStatus.TODO, TaskStatus.TODO))
        assertEquals(TaskStatus.IN_REVIEW, StatusMachine.primaryAdvance(Fx.task("x", status = TaskStatus.IN_PROGRESS), needsReview = true))
        assertFalse(AccessPolicy.canChangeStatus(alice, Fx.task("x", Fx.ALICE, status = TaskStatus.DONE), TaskStatus.TODO))
        assertTrue(AccessPolicy.canChangeStatus(owner, Fx.task("x", Fx.ALICE, status = TaskStatus.DONE), TaskStatus.TODO))
    }
}
