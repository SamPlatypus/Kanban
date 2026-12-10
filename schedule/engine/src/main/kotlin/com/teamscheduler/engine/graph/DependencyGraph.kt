package com.teamscheduler.engine.graph

import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import java.util.PriorityQueue

/**
 * Directed "depends on" graph over tasks. Edges to tasks that do not exist are ignored, so the
 * graph is always safe to build from partially repaired data.
 */
class DependencyGraph(tasks: Collection<Task>) {
    private val ids: Set<TaskId> = tasks.mapTo(LinkedHashSet()) { it.id }

    val dependencies: Map<TaskId, Set<TaskId>> =
        tasks.associate { t -> t.id to t.dependsOn.filterTo(LinkedHashSet()) { it in ids } }

    val dependents: Map<TaskId, Set<TaskId>> = buildMap<TaskId, MutableSet<TaskId>> {
        for (id in ids) put(id, LinkedHashSet())
        for ((task, deps) in dependencies) for (d in deps) getValue(d).add(task)
    }

    fun dependenciesOf(id: TaskId): Set<TaskId> = dependencies[id].orEmpty()
    fun dependentsOf(id: TaskId): Set<TaskId> = dependents[id].orEmpty()

    fun transitiveDependents(id: TaskId): Set<TaskId> = reach(id) { dependentsOf(it) }
    fun transitiveDependencies(id: TaskId): Set<TaskId> = reach(id) { dependenciesOf(it) }

    private inline fun reach(start: TaskId, next: (TaskId) -> Set<TaskId>): Set<TaskId> {
        val seen = LinkedHashSet<TaskId>()
        val queue = ArrayDeque<TaskId>()
        queue.addAll(next(start))
        while (queue.isNotEmpty()) {
            val n = queue.removeFirst()
            if (n == start || !seen.add(n)) continue
            queue.addAll(next(n))
        }
        return seen
    }

    /** True if adding the edge "[task] depends on [dependency]" would close a cycle. */
    fun wouldCreateCycle(task: TaskId, dependency: TaskId): Boolean =
        task == dependency || task in transitiveDependencies(dependency)

    /** Strongly connected components (iterative Tarjan), in discovery order. */
    fun stronglyConnectedComponents(): List<List<TaskId>> {
        var counter = 0
        val index = HashMap<TaskId, Int>()
        val low = HashMap<TaskId, Int>()
        val onStack = HashSet<TaskId>()
        val stack = ArrayDeque<TaskId>()
        val components = mutableListOf<List<TaskId>>()

        for (root in ids.sorted()) {
            if (root in index) continue
            val work = ArrayDeque<Pair<TaskId, Iterator<TaskId>>>()
            fun visit(v: TaskId) {
                index[v] = counter
                low[v] = counter
                counter++
                stack.addLast(v)
                onStack += v
                work.addLast(v to dependenciesOf(v).sorted().iterator())
            }
            visit(root)
            while (work.isNotEmpty()) {
                val (v, it) = work.last()
                if (it.hasNext()) {
                    val w = it.next()
                    if (w !in index) {
                        visit(w)
                    } else if (w in onStack) {
                        low[v] = minOf(low.getValue(v), index.getValue(w))
                    }
                } else {
                    work.removeLast()
                    if (work.isNotEmpty()) {
                        val parent = work.last().first
                        low[parent] = minOf(low.getValue(parent), low.getValue(v))
                    }
                    if (low[v] == index[v]) {
                        val component = mutableListOf<TaskId>()
                        while (true) {
                            val w = stack.removeLast()
                            onStack -= w
                            component += w
                            if (w == v) break
                        }
                        components += component.sorted()
                    }
                }
            }
        }
        return components
    }

    /** Every dependency cycle, including self-loops. */
    fun cycles(): List<List<TaskId>> = stronglyConnectedComponents().filter { comp ->
        comp.size > 1 || (comp.size == 1 && comp[0] in dependenciesOf(comp[0]))
    }

    /**
     * Topological order of [subset] (dependencies first) using only edges inside the subset.
     * Among ready tasks, [tieBreak] decides. Tasks stuck in cycles are appended in tie-break order.
     */
    fun topologicalOrder(subset: Collection<TaskId>, tieBreak: Comparator<TaskId>): List<TaskId> {
        val members = subset.toSet()
        val inDegree = HashMap<TaskId, Int>()
        for (id in members) inDegree[id] = dependenciesOf(id).count { it in members }
        val ready = PriorityQueue(tieBreak)
        inDegree.filterValues { it == 0 }.keys.forEach { ready.add(it) }
        val order = ArrayList<TaskId>(members.size)
        val done = HashSet<TaskId>()
        while (ready.isNotEmpty()) {
            val n = ready.poll()
            if (!done.add(n)) continue
            order += n
            for (dep in dependentsOf(n)) {
                if (dep !in members) continue
                val d = inDegree.getValue(dep) - 1
                inDegree[dep] = d
                if (d == 0) ready.add(dep)
            }
        }
        if (order.size < members.size) {
            order += members.filter { it !in done }.sortedWith(tieBreak)
        }
        return order
    }
}
