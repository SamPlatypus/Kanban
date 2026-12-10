package com.teamscheduler.engine

import com.teamscheduler.engine.analysis.PlacementProbe
import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.ConflictIndex
import com.teamscheduler.engine.conflict.ConflictType
import com.teamscheduler.engine.conflict.HeldInterval
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.conflict.findOverloads
import com.teamscheduler.engine.model.AssigneeConstraint
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ConflictDetectorTest {
    private val detector = ConflictDetector()
    private val members = listOf(
        Fx.owner(),
        Fx.human(Fx.ALICE, "Alice", skills = setOf("design")),
        Fx.agent(Fx.AGENT, "Forge", parallel = 2),
    )

    private fun detect(vararg tasks: com.teamscheduler.engine.model.Task) =
        detector.detect(Fx.board(members, tasks.toList()), Fx.NOW)

    @Test
    fun `sweep line merges touching overload periods`() {
        val iv = listOf(
            HeldInterval(TaskId("a"), 0, 60),
            HeldInterval(TaskId("b"), 30, 90),
            HeldInterval(TaskId("c"), 60, 120),
        )
        val clusters = findOverloads(iv, 1)
        assertEquals(1, clusters.size)
        assertEquals(30L, clusters[0].range.start)
        assertEquals(90L, clusters[0].range.end)
        assertEquals(listOf("a", "b", "c"), clusters[0].taskIds.map { it.value })
    }

    @Test
    fun `back to back tasks do not overlap`() {
        val c = detect(
            Fx.task("a", start = Fx.at(0, 10), duration = 60),
            Fx.task("b", start = Fx.at(0, 11), duration = 60),
        )
        assertTrue(c.none { it.type == ConflictType.ASSIGNEE_OVERLAP })
    }

    @Test
    fun `person double booking is an error`() {
        val c = detect(
            Fx.task("a", start = Fx.at(0, 10), duration = 90),
            Fx.task("b", start = Fx.at(0, 11), duration = 60),
        )
        val overlap = c.single { it.type == ConflictType.ASSIGNEE_OVERLAP }
        assertEquals(Severity.ERROR, overlap.severity)
        assertEquals(setOf("a", "b"), overlap.taskIds.map { it.value }.toSet())
    }

    @Test
    fun `agents may run in parallel up to their limit`() {
        val two = detect(
            Fx.task("a", Fx.AGENT, Fx.at(0, 10), 120),
            Fx.task("b", Fx.AGENT, Fx.at(0, 10), 60),
        )
        assertTrue(two.none { it.type == ConflictType.AGENT_CAPACITY })
        val three = detect(
            Fx.task("a", Fx.AGENT, Fx.at(0, 10), 120),
            Fx.task("b", Fx.AGENT, Fx.at(0, 10), 60),
            Fx.task("c", Fx.AGENT, Fx.at(0, 10, 30), 30),
        )
        val cap = three.single { it.type == ConflictType.AGENT_CAPACITY }
        assertEquals(3, cap.taskIds.size)
        assertTrue(cap.title.contains("limit 2"))
    }

    @Test
    fun `exclusive resource shared by an agent and a person is a cross-kind clash`() {
        val c = detect(
            Fx.task("migrate", Fx.AGENT, Fx.at(1, 13), 180, resources = setOf("Staging-DB")),
            Fx.task("qa", Fx.ALICE, Fx.at(1, 14), 60, resources = setOf("staging-db ")),
        )
        val clash = c.single { it.type == ConflictType.RESOURCE_CLASH }
        assertTrue(clash.crossKind)
        assertEquals("staging-db", clash.resource)
        assertEquals(setOf(Fx.AGENT, Fx.ALICE), clash.memberIds.toSet())
    }

    @Test
    fun `dependency hand-off out of order`() {
        val c = detect(
            Fx.task("design", Fx.ALICE, Fx.at(1, 10), 120),
            Fx.task("review", Fx.OWNER, Fx.at(1, 11), 60, deps = setOf("design")),
        )
        val dep = c.single { it.type == ConflictType.DEPENDENCY_ORDER }
        assertEquals(Severity.ERROR, dep.severity)
        assertTrue(dep.title.startsWith("Hand-off"))
    }

    @Test
    fun `waiting on unscheduled dependency is a warning and closed dependencies are fine`() {
        val warn = detect(Fx.task("dep", Fx.ALICE), Fx.task("b", start = Fx.at(1, 10), deps = setOf("dep")))
        assertEquals(Severity.WARNING, warn.single { it.type == ConflictType.DEPENDENCY_ORDER }.severity)
        val ok = detect(
            Fx.task("dep", Fx.ALICE, Fx.at(1, 10), 120, status = TaskStatus.DONE),
            Fx.task("b", start = Fx.at(1, 10), deps = setOf("dep")),
        )
        assertTrue(ok.none { it.type == ConflictType.DEPENDENCY_ORDER })
    }

    @Test
    fun `dependency cycles are reported once`() {
        val c = detect(
            Fx.task("a", deps = setOf("b")),
            Fx.task("b", deps = setOf("c")),
            Fx.task("c", deps = setOf("a")),
        )
        val cycle = c.single { it.type == ConflictType.DEPENDENCY_CYCLE }
        assertEquals(3, cycle.taskIds.size)
    }

    @Test
    fun `deadline miss, overdue and passed slot`() {
        val c = detect(
            Fx.task("late", start = Fx.at(2, 15), due = Fx.day(2).atTime(15, 30)),
            Fx.task("overdue", due = Fx.NOW.minusHours(3)),
            Fx.task("missed", start = Fx.SlotStartYesterday),
        )
        assertEquals(Severity.ERROR, c.single { it.type == ConflictType.DEADLINE_MISS }.severity)
        assertEquals(Severity.WARNING, c.single { it.type == ConflictType.OVERDUE }.severity)
        assertEquals("missed", c.single { it.type == ConflictType.SLOT_PASSED }.taskIds.single().value)
    }

    @Test
    fun `outside hours, daily overload and supervision gap`() {
        val supervised = Fx.agent(Fx.AGENT2, "Relay", parallel = 1, supervisor = Fx.OWNER, requiresSupervision = true)
        val board = Fx.board(
            members + supervised,
            listOf(
                Fx.task("evening", Fx.ALICE, Fx.at(0, 19), 60),
                Fx.task("long1", Fx.OWNER, Fx.at(0, 9), 300),
                Fx.task("long2", Fx.OWNER, Fx.at(0, 14), 240),
                Fx.task("deploy", Fx.AGENT2, Fx.at(0, 20), 30),
            ),
        )
        val c = detector.detect(board, Fx.NOW)
        assertTrue(c.any { it.type == ConflictType.OUTSIDE_AVAILABILITY && it.taskIds.single().value == "evening" })
        assertTrue(c.any { it.type == ConflictType.DAILY_OVERLOAD && Fx.OWNER in it.memberIds })
        val gap = c.single { it.type == ConflictType.SUPERVISION_GAP }
        assertTrue(gap.crossKind)
        assertTrue(gap.detail.contains("off shift"))
    }

    @Test
    fun `assignment problems`() {
        val inactive = Fx.human(Fx.BOB, "Bob").copy(active = false)
        val board = Fx.board(
            members + inactive,
            listOf(
                Fx.task("skill", Fx.ALICE, skills = setOf("kotlin")),
                Fx.task("kind", Fx.AGENT).copy(assigneeConstraint = AssigneeConstraint.HUMAN_ONLY),
                Fx.task("gone", Fx.BOB),
                Fx.task("nobody", null, Fx.at(1, 10)),
            ),
        )
        val types = detector.detect(board, Fx.NOW).map { it.type }.toSet()
        assertTrue(ConflictType.SKILL_GAP in types)
        assertTrue(ConflictType.ASSIGNEE_MISMATCH in types)
        assertTrue(ConflictType.INACTIVE_ASSIGNEE in types)
        assertTrue(ConflictType.UNASSIGNED in types)
    }

    @Test
    fun `tasks in review no longer occupy the calendar`() {
        val c = detect(
            Fx.task("a", start = Fx.at(0, 10), status = TaskStatus.IN_REVIEW),
            Fx.task("b", start = Fx.at(0, 10)),
        )
        assertTrue(c.none { it.type == ConflictType.ASSIGNEE_OVERLAP })
    }

    @Test
    fun `conflict index aggregates by task and member`() {
        val c = detect(
            Fx.task("a", start = Fx.at(0, 10)),
            Fx.task("b", start = Fx.at(0, 10)),
            Fx.task("c", Fx.ALICE, start = Fx.at(0, 20)),
        )
        val index = ConflictIndex(c)
        assertEquals(Severity.ERROR, index.severityOf(TaskId("a")))
        assertEquals(Severity.WARNING, index.severityOf(TaskId("c")))
        assertEquals(1, index.errorCount)
        assertTrue(TaskId("a") in index.conflictedTaskIds)
        assertFalse(TaskId("c") in index.conflictedTaskIds)
    }

    @Test
    fun `probe previews a drop without touching the board`() {
        val board = Fx.board(members, listOf(Fx.task("a", start = Fx.at(0, 10)), Fx.task("b", start = Fx.at(0, 14))))
        val probe = PlacementProbe()
        val clash = probe.probe(board, TaskId("b"), Fx.at(0, 10, 30), null, Fx.NOW)
        assertEquals(Severity.ERROR, clash.severity)
        assertFalse(clash.clear)
        val free = probe.probe(board, TaskId("b"), Fx.at(0, 12), null, Fx.NOW)
        assertTrue(free.clear)
        val toAgent = probe.probe(board, TaskId("b"), Fx.at(0, 10), Fx.AGENT, Fx.NOW)
        assertTrue(toAgent.clear)
        assertEquals(Fx.at(0, 14), board.task(TaskId("b"))!!.start)
    }

    @Test
    fun `reviewer role does not change detection`() {
        val reviewer = Fx.human(Fx.BOB, "Bob", role = Role.REVIEWER)
        val c = detector.detect(Fx.board(members + reviewer, listOf(Fx.task("x", Fx.BOB, Fx.at(0, 10)))), Fx.NOW)
        assertTrue(c.isEmpty())
    }
}
