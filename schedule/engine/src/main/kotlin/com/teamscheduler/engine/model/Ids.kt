package com.teamscheduler.engine.model

import kotlinx.serialization.Serializable
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

@Serializable
@JvmInline
value class MemberId(val value: String) {
    override fun toString(): String = value
}

@Serializable
@JvmInline
value class TaskId(val value: String) : Comparable<TaskId> {
    override fun compareTo(other: TaskId): Int = value.compareTo(other.value)
    override fun toString(): String = value
}

@Serializable
@JvmInline
value class SeriesId(val value: String) {
    override fun toString(): String = value
}

/** Source of fresh identifiers. Injected so tests and sample data stay deterministic. */
interface IdGenerator {
    fun next(prefix: String): String

    fun taskId(): TaskId = TaskId(next("t"))
    fun memberId(): MemberId = MemberId(next("m"))
    fun seriesId(): SeriesId = SeriesId(next("s"))
    fun paletteId(): String = next("p")
}

object RandomIdGenerator : IdGenerator {
    override fun next(prefix: String): String = "$prefix-" + UUID.randomUUID().toString().replace("-", "").take(12)
}

class SequentialIdGenerator(start: Long = 1) : IdGenerator {
    private val counter = AtomicLong(start)
    override fun next(prefix: String): String = "$prefix${counter.getAndIncrement()}"
}
