package com.teamscheduler.engine

import com.teamscheduler.engine.command.BoardReducer
import com.teamscheduler.engine.command.Command
import com.teamscheduler.engine.command.Outcome
import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.dispatch.Dispatcher
import com.teamscheduler.engine.model.AssigneeConstraint
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.SequentialIdGenerator
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.reshuffle.MoveReason
import com.teamscheduler.engine.reshuffle.ReshuffleOptions
import com.teamscheduler.engine.reshuffle.SmartReshuffler
import com.teamscheduler.engine.time.SlotStart
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SmartReshufflerTest {
    private val reshuffler = SmartReshuffler()
    private val detector = ConflictDetector()
    private val members = listOf(
        Fx.owner(),
        Fx.human(Fx.ALICE, "Alice", skills = setOf("design")),
        Fx.agent(Fx.AGENT, "Forge", parallel = 2, skills = setOf("kotlin")),
        Fx.agent(Fx.AGENT2, "Scout", parallel = 1, skills = setOf("kotlin", "research")),
    )

    private fun plan(board: BoardState, options: ReshuffleOptions = ReshuffleOptions(Fx.WEEK)) = reshuffler.plan(board, Fx.NOW, options)
    private fun errors(board: BoardState) = detector.detect(board, Fx.NOW).filter { it.severity == Severity.ERROR }
    private fun BoardState.start(id: String) = task(TaskId(id))!!.start

    @Test
    fun `valid schedule is left untouched`() {
        val board = Fx.board(members, listOf(Fx.task("a", start = Fx.at(0, 10)), Fx.task("b", start = Fx.at(0, 11))))
        val p = plan(board)
        assertTrue(p.isNoop)
        assertEquals(board.tasks, p.resultState.tasks)
    }

    @Test
    fun `double booking is resolved by moving the less urgent task the least`() {
        val board = Fx.board(
            members,
            listOf(
                Fx.task("urgent", start = Fx.at(0, 10), priority = Priority.P0),
                Fx.task("routine", start = Fx.at(0, 10), priority = Priority.P3),
            ),
        )
        val p = plan(board)
        assertEquals(Fx.at(0, 10), p.resultState.start("urgent"))
        // Nearest free slots are 09:00 and 11:00 (equal distance); the earlier one wins.
        assertEquals(Fx.at(0, 9), p.resultState.start("routine"))
        assertEquals(listOf(MoveReason.RESOLVED_CONFLICT), p.moves.single().reasons)
        assertTrue(errors(p.resultState).isEmpty())
        assertTrue(p.after.errors < p.before.errors)
        assertTrue(p.improved)
    }

    @Test
    fun `pinned, running and closed tasks never move`() {
        val now = Fx.NOW.withHour(10).withMinute(15)
        val board = Fx.board(
            members,
            listOf(
                Fx.task("pinned", start = Fx.at(0, 14), pinned = true, priority = Priority.P3),
                Fx.task("rival", start = Fx.at(0, 14), priority = Priority.P0),
                Fx.task("running", start = Fx.at(0, 10), status = TaskStatus.IN_PROGRESS),
                Fx.task("todoNow", start = Fx.at(0, 10)),
                Fx.task("done", start = Fx.at(0, 15), status = TaskStatus.DONE),
            ),
        )
        val p = reshuffler.plan(board, now, ReshuffleOptions(Fx.WEEK))
        assertEquals(Fx.at(0, 14), p.resultState.start("pinned"))
        assertEquals(Fx.at(0, 10), p.resultState.start("running"))
        assertEquals(Fx.at(0, 10), p.resultState.start("todoNow"), "a to-do whose slot is in progress is left alone")
        assertEquals(Fx.at(0, 15), p.resultState.start("done"))
        assertEquals(Fx.at(0, 13), p.resultState.start("rival"), "the P0 rival moves to the nearest free hour")
    }

    @Test
    fun `dependencies are placed after what they wait on`() {
        val board = Fx.board(
            members,
            listOf(
                Fx.task("build", Fx.AGENT, Fx.at(1, 10), 180),
                Fx.task("review", Fx.OWNER, Fx.at(1, 11), 60, deps = setOf("build")),
            ),
        )
        val p = plan(board)
        val review = p.resultState.task(TaskId("review"))!!.slot!!
        val build = p.resultState.task(TaskId("build"))!!.slot!!
        assertTrue(review.startAbs >= build.endAbs)
        assertTrue(MoveReason.DEPENDENCY in p.moves.single().reasons)
        assertTrue(errors(p.resultState).isEmpty())
    }

    @Test
    fun `backlog is placed by urgency into the earliest gaps`() {
        val board = Fx.board(
            members,
            listOf(
                Fx.task("busy", start = Fx.at(0, 9), duration = 60),
                Fx.task("low", priority = Priority.P3),
                Fx.task("high", priority = Priority.P0, due = Fx.day(0).atTime(12, 0)),
            ),
        )
        val p = plan(board)
        assertEquals(Fx.at(0, 10), p.resultState.start("high"))
        assertEquals(Fx.at(0, 11), p.resultState.start("low"))
        assertTrue(p.moves.all { MoveReason.PLACED_FROM_BACKLOG in it.reasons })
        assertEquals(0, p.after.backlog)
    }

    @Test
    fun `backlog stays put when disabled and unassigned work needs reassignment`() {
        val board = Fx.board(members, listOf(Fx.task("x"), Fx.task("orphan", assignee = null)))
        assertTrue(plan(board, ReshuffleOptions(Fx.WEEK, includeBacklog = false)).isNoop)
        val p = plan(board)
        assertNotNull(p.resultState.start("x"))
        assertNull(p.resultState.start("orphan"))
        assertTrue(p.notes.single().contains("1 unassigned"))
    }

    @Test
    fun `missed slots roll forward to the future`() {
        val board = Fx.board(members, listOf(Fx.task("missed", start = Fx.SlotStartYesterday)))
        val p = plan(board)
        assertEquals(Fx.at(0, 9), p.resultState.start("missed"))
        assertTrue(MoveReason.ROLLED_FORWARD in p.moves.single().reasons)
        assertTrue(plan(board, ReshuffleOptions(Fx.WEEK, rollForwardMissed = false)).isNoop)
    }

    @Test
    fun `repair pass makes room for urgent deadline work`() {
        // The urgent task only becomes ready after the agent's prep work, by which time the owner's
        // morning has been claimed by less urgent tasks that keep their slots. The repair pass
        // must lift one of them so the urgent work still lands before noon.
        val board = Fx.board(
            members,
            listOf(
                Fx.task("prep", Fx.AGENT, Fx.at(0, 9), 60, priority = Priority.P3),
                Fx.task("filler1", start = Fx.at(0, 10), duration = 60, priority = Priority.P1),
                Fx.task("filler2", start = Fx.at(0, 11), duration = 60, priority = Priority.P1),
                Fx.task("urgent", priority = Priority.P0, duration = 60, deps = setOf("prep"), due = Fx.day(0).atTime(12, 0)),
            ),
        )
        val p = plan(board)
        val urgent = p.resultState.task(TaskId("urgent"))!!.slot!!
        assertTrue(urgent.endAbs <= p.resultState.task(TaskId("urgent"))!!.dueAbs!!, "urgent work meets its deadline")
        assertTrue(p.moves.any { MoveReason.MAKE_ROOM in it.reasons })
        assertEquals(0L, p.after.latenessMinutes)
        assertTrue(errors(p.resultState).isEmpty())
    }

    @Test
    fun `reassignment hands late work to a free agent with the right skills`() {
        val board = Fx.board(
            members,
            listOf(
                // Forge is booked solid (and past its daily capacity) for Monday.
                Fx.task("f1", Fx.AGENT, Fx.at(0, 9), 13 * 60, priority = Priority.P0, pinned = true),
                Fx.task("f2", Fx.AGENT, Fx.at(0, 9), 13 * 60, priority = Priority.P0, pinned = true),
                Fx.task("hotfix", Fx.AGENT, null, 60, priority = Priority.P1, skills = setOf("kotlin"), due = Fx.day(0).atTime(12, 0)),
            ),
        )
        val stuck = plan(board)
        assertTrue(stuck.after.latenessMinutes > 0 || stuck.unplaced.isNotEmpty())
        val p = plan(board, ReshuffleOptions(Fx.WEEK, allowReassign = true))
        val hotfix = p.resultState.task(TaskId("hotfix"))!!
        assertEquals(Fx.AGENT2, hotfix.assigneeId)
        assertTrue(hotfix.slot!!.endAbs <= hotfix.dueAbs!!)
        assertTrue(MoveReason.REASSIGNED in p.moves.single { it.taskId == hotfix.id }.reasons)
    }

    @Test
    fun `scoped reshuffle only touches one member`() {
        val board = Fx.board(
            members,
            listOf(
                Fx.task("o1", Fx.OWNER, Fx.at(0, 10)),
                Fx.task("o2", Fx.OWNER, Fx.at(0, 10)),
                Fx.task("a1", Fx.ALICE, Fx.at(0, 10)),
                Fx.task("a2", Fx.ALICE, Fx.at(0, 10)),
            ),
        )
        val p = plan(board, ReshuffleOptions(Fx.WEEK, onlyMember = Fx.ALICE))
        assertTrue(p.moves.all { it.fromAssignee == Fx.ALICE })
        assertEquals(1, p.moves.size)
    }

    @Test
    fun `plans apply through the reducer and go stale safely`() {
        val board = Fx.board(members, listOf(Fx.task("a", start = Fx.at(0, 10)), Fx.task("b", start = Fx.at(0, 10), priority = Priority.P3)))
        val p = plan(board)
        val reducer = BoardReducer(SequentialIdGenerator()) { Fx.NOW }
        val applied = reducer.reduce(board, Command.ApplyReshuffle(p)) as Outcome.Applied
        assertEquals(p.resultState.tasks.map { it.start }, applied.state.tasks.map { it.start })
        val moved = (reducer.reduce(board, Command.PlaceTask(TaskId("b"), SlotStart(Fx.day(2), 600))) as Outcome.Applied).state
        assertTrue(reducer.reduce(moved, Command.ApplyReshuffle(p)) is Outcome.Rejected)
    }
}

class DispatcherTest {
    private val dispatcher = Dispatcher()
    private val members = listOf(
        Fx.owner(),
        Fx.human(Fx.ALICE, "Alice", skills = setOf("design", "ui")),
        Fx.agent(Fx.AGENT, "Forge", skills = setOf("kotlin", "tests")),
        Fx.agent(Fx.AGENT2, "Scout", skills = setOf("research", "docs")),
    )

    @Test
    fun `skills decide the best fit`() {
        val task = Fx.task("ui", assignee = null, skills = setOf("design"))
        val ranked = dispatcher.rank(task, Fx.board(members, listOf(task)), Fx.WEEK, Fx.NOW)
        assertEquals(Fx.ALICE, ranked.first().member.id)
        val scout = ranked.single { it.member.id == Fx.AGENT2 }
        assertTrue(!scout.eligible)
    }

    @Test
    fun `kind constraints and reviewers are respected`() {
        val task = Fx.task("t", assignee = null).copy(assigneeConstraint = AssigneeConstraint.AGENT_ONLY, reviewerId = Fx.AGENT)
        val ranked = dispatcher.rank(task, Fx.board(members, listOf(task)), Fx.WEEK, Fx.NOW)
        val eligible = ranked.filter { it.eligible }.map { it.member.id }
        assertEquals(listOf(Fx.AGENT2), eligible)
    }

    @Test
    fun `auto dispatch spreads equal work across matching agents`() {
        val multi = members + Fx.agent(com.teamscheduler.engine.model.MemberId("forge2"), "Forge II", skills = setOf("kotlin"))
        val tasks = (1..4).map { Fx.task("k$it", assignee = null, duration = 8 * 60, skills = setOf("kotlin")) }
        val plan = dispatcher.autoDispatch(Fx.board(multi, tasks), tasks.map { it.id }, Fx.WEEK, Fx.NOW)
        assertEquals(4, plan.assignments.size)
        val perMember = plan.assignments.groupingBy { it.memberId }.eachCount()
        assertTrue(perMember.values.all { it <= 2 }, "work is spread: $perMember")
        assertTrue(plan.unassignable.isEmpty())
    }

    @Test
    fun `capacity counts working windows and parallelism`() {
        val agent = members.single { it.id == Fx.AGENT }
        // 17h windows × 2 parallel = 34h, capped by 16h daily capacity, 7 days.
        assertEquals(7 * 16 * 60, dispatcher.capacity(agent, Fx.WEEK))
        assertEquals(5 * 8 * 60, dispatcher.capacity(members.first(), Fx.WEEK))
    }
}
