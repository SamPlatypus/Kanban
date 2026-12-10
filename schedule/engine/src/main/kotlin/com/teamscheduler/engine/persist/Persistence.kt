package com.teamscheduler.engine.persist

import com.teamscheduler.engine.graph.DependencyGraph
import com.teamscheduler.engine.model.Availability
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.time.MINUTES_PER_DAY
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class SnapshotException(message: String, cause: Throwable? = null) : Exception(message, cause)

data class DecodedSnapshot(val state: BoardState, val repairs: List<String>)

/**
 * JSON snapshot format for the whole board. Older schema versions are upgraded step by step
 * through [migrations] before decoding; every load is followed by an integrity repair so a
 * hand-edited or partially corrupted backup still opens.
 */
object SnapshotCodec {
    val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
        classDiscriminator = "type"
        prettyPrint = false
    }

    private val pretty: Json = Json(json) { prettyPrint = true }

    /** Upgrade steps keyed by the version they upgrade *from*. */
    val migrations: Map<Int, (JsonObject) -> JsonObject> = emptyMap()

    fun encode(state: BoardState, prettyPrint: Boolean = false): String =
        (if (prettyPrint) pretty else json).encodeToString(BoardState.serializer(), state)

    fun decode(text: String): DecodedSnapshot {
        val root = try {
            json.parseToJsonElement(text).jsonObject
        } catch (e: Exception) {
            throw SnapshotException("Not a Team Scheduler backup (invalid JSON).", e)
        }
        var version = try {
            root["schemaVersion"]?.jsonPrimitive?.int ?: 1
        } catch (e: Exception) {
            throw SnapshotException("Backup has an unreadable schema version.", e)
        }
        if (version > BoardState.CURRENT_SCHEMA) {
            throw SnapshotException("Backup was written by a newer version of the app (schema $version).")
        }
        var upgraded = root
        while (version < BoardState.CURRENT_SCHEMA) {
            val step = migrations[version] ?: throw SnapshotException("No upgrade path from schema $version.")
            upgraded = step(upgraded)
            version++
        }
        val state = try {
            json.decodeFromJsonElement(BoardState.serializer(), upgraded)
        } catch (e: SerializationException) {
            throw SnapshotException("Backup is damaged: ${e.message}", e)
        } catch (e: IllegalArgumentException) {
            throw SnapshotException("Backup contains invalid values: ${e.message}", e)
        }
        val repaired = IntegrityRepair.repair(state.copy(schemaVersion = BoardState.CURRENT_SCHEMA))
        return DecodedSnapshot(repaired.first, repaired.second)
    }
}

/** Fixes referential problems so the rest of the engine can assume a consistent board. */
object IntegrityRepair {

    fun repair(input: BoardState): Pair<BoardState, List<String>> {
        val fixes = mutableListOf<String>()
        var state = input

        // Unique member ids; agents must have the AGENT role and people must not.
        val members = state.members.distinctBy { it.id }.map { m ->
            when {
                m.kind == MemberKind.AI_AGENT && m.role != Role.AGENT -> {
                    fixes += "${m.name}: agents always use the agent role"
                    m.copy(role = Role.AGENT)
                }
                m.kind == MemberKind.HUMAN && m.role == Role.AGENT -> {
                    fixes += "${m.name}: people cannot use the agent role"
                    m.copy(role = Role.COLLABORATOR)
                }
                else -> m
            }
        }.map { m ->
            m.copy(
                maxConcurrent = m.maxConcurrent.coerceIn(1, 32),
                dailyCapacityMinutes = m.dailyCapacityMinutes.coerceIn(15, MINUTES_PER_DAY * 32),
                availability = m.availability.normalized(),
            )
        }.toMutableList()
        if (members.size != state.members.size) fixes += "Removed duplicate members"

        if (members.none { it.role == Role.OWNER }) {
            val promoted = members.indexOfFirst { it.kind == MemberKind.HUMAN }
            if (promoted >= 0) {
                members[promoted] = members[promoted].copy(role = Role.OWNER, active = true)
                fixes += "${members[promoted].name} promoted to owner"
            } else {
                members.add(0, defaultOwner())
                fixes += "Added a studio owner"
            }
        }
        val memberIds = members.map { it.id }.toSet()

        val seriesIds = state.series.map { it.id }.toSet()
        val tasks = state.tasks.distinctBy { it.id }
        if (tasks.size != state.tasks.size) fixes += "Removed duplicate tasks"
        val taskIds = tasks.map { it.id }.toSet()

        val cleaned = tasks.map { t ->
            var x = t
            if (x.assigneeId != null && x.assigneeId !in memberIds) {
                x = x.copy(assigneeId = null); fixes += "'${t.title}': assignee no longer exists"
            }
            if (x.reviewerId != null && x.reviewerId !in memberIds) {
                x = x.copy(reviewerId = null); fixes += "'${t.title}': reviewer no longer exists"
            }
            val deps = x.dependsOn.filter { it in taskIds && it != x.id }.toSet()
            if (deps != x.dependsOn) {
                x = x.copy(dependsOn = deps); fixes += "'${t.title}': dropped broken dependencies"
            }
            val duration = Task.clampDuration(x.durationMinutes)
            if (duration != x.durationMinutes) x = x.copy(durationMinutes = duration)
            val start = x.start
            if (start != null && start.minute + x.durationMinutes > MINUTES_PER_DAY) {
                x = x.copy(durationMinutes = MINUTES_PER_DAY - start.minute)
                fixes += "'${t.title}': trimmed to end by midnight"
            }
            if (x.occurrence != null && x.occurrence!!.seriesId !in seriesIds) {
                x = x.copy(occurrence = null)
            }
            if (x.title.isBlank()) x = x.copy(title = "Untitled task")
            x
        }

        // Break dependency cycles by dropping the edge into the smallest id of each cycle.
        var current = cleaned
        repeat(10) {
            val cycles = DependencyGraph(current).cycles()
            if (cycles.isEmpty()) return@repeat
            val toFix = cycles.associate { cycle -> cycle.first() to cycle.toSet() }
            current = current.map { t ->
                val cycle = toFix[t.id] ?: return@map t
                fixes += "'${t.title}': broke a dependency cycle"
                t.copy(dependsOn = t.dependsOn - cycle)
            }
        }

        val series = state.series.distinctBy { it.id }.map { s ->
            var x = s
            if (x.assigneeId != null && x.assigneeId !in memberIds) x = x.copy(assigneeId = null)
            if (x.reviewerId != null && x.reviewerId !in memberIds) x = x.copy(reviewerId = null)
            x
        }

        var settings = state.settings
        if (settings.viewerId !in memberIds) {
            settings = settings.copy(viewerId = members.first { it.role == Role.OWNER }.id)
            fixes += "View reset to the owner"
        }
        val paletteIds = BuiltInPalettes.ALL.map { it.id } + state.customPalettes.map { it.id }
        if (settings.theme.paletteId !in paletteIds) {
            settings = settings.copy(theme = settings.theme.copy(paletteId = BuiltInPalettes.FOREST_ID))
            fixes += "Theme reset to Forest"
        }

        state = state.copy(
            members = members,
            tasks = current,
            series = series,
            customPalettes = state.customPalettes.distinctBy { it.id },
            settings = settings,
        )
        return state to fixes.distinct()
    }

    fun defaultOwner(): Member = Member(
        id = MemberId("owner"),
        name = "You",
        kind = MemberKind.HUMAN,
        role = Role.OWNER,
        skills = setOf("planning", "review"),
        availability = Availability.weekdays(9 * 60, 18 * 60),
        dailyCapacityMinutes = 8 * 60,
        colorIndex = 0,
    )
}
