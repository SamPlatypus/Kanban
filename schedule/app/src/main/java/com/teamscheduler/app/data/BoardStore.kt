package com.teamscheduler.app.data

import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.persist.DecodedSnapshot
import com.teamscheduler.engine.persist.SnapshotCodec
import com.teamscheduler.engine.persist.SnapshotException

sealed interface LoadResult {
    /** No board saved yet: first launch. */
    data object Empty : LoadResult
    data class Loaded(val snapshot: DecodedSnapshot, val fromBackup: Boolean) : LoadResult
    data class Failed(val message: String) : LoadResult
}

/**
 * The board lives in Slipway's store, with Slipway's apps: there is no file of its own and no
 * sample data. Slipway (www/js/schedule.js, window.slipwaySchedule in the page around this one)
 * hands the board over in the snapshot format this app has always saved and backed up: Slipway's
 * apps are its tasks, Slipway's AI team its agents, and what only the scheduler knows (hours,
 * slots, recurring work, palettes) is kept in Slipway's store beside them (www/js/schedata.js).
 * Each save goes back the same way, so a change made here shows on Slipway's board and in its
 * backups, and a change made there shows here.
 */
class BoardStore {
    fun exists(): Boolean = hostReady()

    fun load(): LoadResult {
        if (!hostReady()) return LoadResult.Failed("Schedule opens inside Slipway")
        return try {
            LoadResult.Loaded(SnapshotCodec.decode(host { hostRead() }), fromBackup = false)
        } catch (e: SnapshotException) {
            LoadResult.Failed(e.message ?: "Could not read the board")
        } catch (e: Exception) {
            LoadResult.Failed(e.message ?: "Could not read the board")
        }
    }

    fun save(state: BoardState) {
        val json = SnapshotCodec.encode(state)
        host { hostWrite(json) }
    }

    /** A backup made by this app: it replaces what only the scheduler keeps; Slipway's apps stay as they are. */
    fun importBoard(state: BoardState): BoardState {
        val json = SnapshotCodec.encode(state)
        return SnapshotCodec.decode(host { hostImport(json) }).state
    }

    /** Starts over from Slipway's apps and team; [empty] leaves the apps off the schedule until they move on. */
    fun startOver(ownerName: String?, empty: Boolean): BoardState =
        SnapshotCodec.decode(host { hostReset(ownerName.orEmpty(), empty) }).state

    /** [listener] runs when the board changed in Slipway (another view, another tab, an import). */
    fun onExternalChange(listener: () -> Unit) {
        if (hostReady()) hostSubscribe(listener)
    }

    fun clear() = Unit

    /** Errors thrown by Slipway's side reach the caller as ordinary exceptions with their message. */
    private inline fun <T> host(block: () -> T): T = try {
        block()
    } catch (e: Exception) {
        throw e
    } catch (e: Throwable) {
        throw IllegalStateException(e.message ?: "Slipway could not save the board", e)
    }
}

private fun hostReady(): Boolean =
    js("(function () { try { return window.parent !== window && !!window.parent.slipwaySchedule; } catch (e) { return false; } })()")

private fun hostRead(): String = js("window.parent.slipwaySchedule.read()")

private fun hostWrite(json: String): Unit = js("void window.parent.slipwaySchedule.write(json)")

private fun hostImport(json: String): String = js("window.parent.slipwaySchedule.importBoard(json)")

private fun hostReset(ownerName: String, empty: Boolean): String = js("window.parent.slipwaySchedule.reset(ownerName, empty)")

private fun hostSubscribe(listener: () -> Unit): Unit = js("void window.parent.slipwaySchedule.subscribe(listener)")
