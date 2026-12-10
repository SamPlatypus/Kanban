package com.teamscheduler.engine

import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.priority.PriorityScorer
import com.teamscheduler.engine.priority.UrgencyBand
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class PriorityScorerTest {
    private val scorer = PriorityScorer()
    private fun scores(vararg tasks: com.teamscheduler.engine.model.Task) =
        scorer.scoreAll(Fx.board(tasks = tasks.toList()), Fx.NOW)

    @Test
    fun `closed tasks score zero`() {
        val s = scores(Fx.task("done", status = TaskStatus.DONE, priority = Priority.P0))
        assertEquals(0.0, s.getValue(TaskId("done")).value)
        assertEquals(UrgencyBand.CLOSED, s.getValue(TaskId("done")).band)
    }

    @Test
    fun `priority orders otherwise identical tasks`() {
        val s = scores(
            Fx.task("p0", priority = Priority.P0),
            Fx.task("p1", priority = Priority.P1),
            Fx.task("p2", priority = Priority.P2),
            Fx.task("p3", priority = Priority.P3),
        )
        val ordered = listOf("p0", "p1", "p2", "p3").map { s.getValue(TaskId(it)).value }
        assertEquals(ordered.sortedDescending(), ordered)
        assertTrue(s.getValue(TaskId("p0")).value >= 65.0)
    }

    @Test
    fun `sooner deadlines are more urgent`() {
        val s = scores(
            Fx.task("tomorrow", due = Fx.NOW.plusDays(1)),
            Fx.task("nextweek", due = Fx.NOW.plusDays(7)),
            Fx.task("none"),
        )
        val t = s.getValue(TaskId("tomorrow")).value
        val w = s.getValue(TaskId("nextweek")).value
        val n = s.getValue(TaskId("none")).value
        assertTrue(t > w, "tomorrow ($t) should beat next week ($w)")
        assertTrue(w >= n)
    }

    @Test
    fun `overdue tasks are critical with an explanation`() {
        val s = scores(Fx.task("late", due = Fx.NOW.minusHours(5), priority = Priority.P3)).getValue(TaskId("late"))
        assertTrue(s.value >= 90.0)
        assertEquals(UrgencyBand.CRITICAL, s.band)
        assertTrue(s.reasons.first().startsWith("Overdue by 5h"))
    }

    @Test
    fun `blocking downstream work raises urgency`() {
        val s = scores(
            Fx.task("root"),
            Fx.task("a", deps = setOf("root")),
            Fx.task("b", deps = setOf("a")),
            Fx.task("lonely"),
        )
        assertTrue(s.getValue(TaskId("root")).value > s.getValue(TaskId("lonely")).value)
        assertTrue(s.getValue(TaskId("root")).reasons.any { it == "Blocks 2 tasks" })
    }

    @Test
    fun `slot after deadline is flagged as risk`() {
        val s = scores(Fx.task("risky", start = Fx.at(3, 10), due = Fx.day(2).atTime(17, 0))).getValue(TaskId("risky"))
        assertEquals(1.0, s.components.risk)
        assertTrue(s.value >= 75.0)
    }

    @Test
    fun `bands partition the score range`() {
        assertEquals(UrgencyBand.LOW, UrgencyBand.of(0.0))
        assertEquals(UrgencyBand.NORMAL, UrgencyBand.of(20.0))
        assertEquals(UrgencyBand.ELEVATED, UrgencyBand.of(59.9))
        assertEquals(UrgencyBand.HIGH, UrgencyBand.of(60.0))
        assertEquals(UrgencyBand.CRITICAL, UrgencyBand.of(100.0))
    }
}

class DependencyGraphTest {
    @Test
    fun `topological order respects edges and tie-break`() {
        val g = DependencyGraph(
            listOf(
                Fx.task("c", deps = setOf("a", "b")),
                Fx.task("b", deps = setOf("a")),
                Fx.task("a"),
                Fx.task("z"),
            ),
        )
        val order = g.topologicalOrder(listOf("a", "b", "c", "z").map(::TaskId), compareBy { it.value }).map { it.value }
        assertTrue(order.indexOf("a") < order.indexOf("b"))
        assertTrue(order.indexOf("b") < order.indexOf("c"))
        assertEquals(4, order.size)
    }

    @Test
    fun `cycles and would-create-cycle`() {
        val g = DependencyGraph(listOf(Fx.task("a", deps = setOf("b")), Fx.task("b"), Fx.task("c", deps = setOf("c"))))
        assertTrue(g.wouldCreateCycle(TaskId("b"), TaskId("a")))
        assertFalse(g.wouldCreateCycle(TaskId("a"), TaskId("b")))
        assertEquals(listOf(listOf(TaskId("c"))), g.cycles())
        val cyclic = DependencyGraph(listOf(Fx.task("a", deps = setOf("b")), Fx.task("b", deps = setOf("a"))))
        assertEquals(1, cyclic.cycles().size)
        // Cycle members still appear in a topological order.
        assertEquals(2, cyclic.topologicalOrder(listOf(TaskId("a"), TaskId("b")), compareBy { it.value }).size)
    }

    @Test
    fun `transitive dependents ignore missing tasks`() {
        val g = DependencyGraph(listOf(Fx.task("a"), Fx.task("b", deps = setOf("a", "ghost")), Fx.task("c", deps = setOf("b"))))
        assertEquals(setOf(TaskId("b"), TaskId("c")), g.transitiveDependents(TaskId("a")))
        assertEquals(setOf(TaskId("a")), g.dependenciesOf(TaskId("b")))
    }
}
