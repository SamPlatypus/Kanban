package com.teamscheduler.engine

import com.teamscheduler.engine.conflict.ConflictDetector
import com.teamscheduler.engine.conflict.ConflictType
import com.teamscheduler.engine.conflict.Severity
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.SequentialIdGenerator
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.persist.IntegrityRepair
import com.teamscheduler.engine.persist.SnapshotCodec
import com.teamscheduler.engine.persist.SnapshotException
import com.teamscheduler.engine.reshuffle.ReshuffleOptions
import com.teamscheduler.engine.reshuffle.SmartReshuffler
import com.teamscheduler.engine.sample.SampleStudio
import com.teamscheduler.engine.theme.Argb
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.ColorMath
import com.teamscheduler.engine.theme.CustomPaletteSpec
import com.teamscheduler.engine.theme.Oklch
import com.teamscheduler.engine.theme.PaletteAudit
import com.teamscheduler.engine.theme.PaletteGenerator
import com.teamscheduler.engine.theme.UrgencyStyle
import com.teamscheduler.engine.time.WeekWindow
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.EnumSource
import java.time.LocalDateTime
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ColorMathTest {
    @Test
    fun `hex parsing and formatting`() {
        assertEquals("#2F5D3A", Argb.parse("#2f5d3a").toHex())
        assertEquals("#AABBCC", Argb.parse("abc").toHex())
        assertEquals(0x80, Argb.parse("#80112233").alpha)
        assertEquals(null, Argb.parseOrNull("#12"))
    }

    @Test
    fun `oklab round trips srgb`() {
        for (hex in listOf("#000000", "#FFFFFF", "#FF0000", "#2F5D3A", "#F5C431", "#5B35D5")) {
            val c = Argb.parse(hex)
            val back = c.toOklab().toArgb()
            assertTrue(abs(c.red - back.red) <= 1 && abs(c.green - back.green) <= 1 && abs(c.blue - back.blue) <= 1, "$hex → $back")
        }
    }

    @Test
    fun `contrast ratio matches WCAG reference values`() {
        assertEquals(21.0, ColorMath.contrast(Argb.BLACK, Argb.WHITE), 0.01)
        assertEquals(1.0, ColorMath.contrast(Argb.WHITE, Argb.WHITE), 0.0001)
        assertEquals(4.48, ColorMath.contrast(Argb.parse("#777777"), Argb.WHITE), 0.02)
    }

    @Test
    fun `ensure contrast reaches the target while keeping hue`() {
        val bg = Argb.parse("#FFFFFF")
        val fixed = ColorMath.ensureContrast(Argb.parse("#9FD3A0"), bg, 4.5)
        assertTrue(ColorMath.contrast(fixed, bg) >= 4.5)
        assertTrue(ColorMath.hueDistance(fixed.toOklch().h, Argb.parse("#9FD3A0").toOklch().h) < 15)
    }

    @Test
    fun `ramps interpolate between stops and gamut mapping stays valid`() {
        val stops = listOf(Argb.parse("#0000FF"), Argb.parse("#FF0000"))
        assertEquals(stops[0], ColorMath.sampleRamp(stops, 0.0))
        assertEquals(stops[1], ColorMath.sampleRamp(stops, 1.0))
        val wild = Oklch(0.7, 0.4, 145.0).toArgb()
        assertTrue(ColorMath.inGamut(wild.toOklab(), 0.01))
    }
}

class PaletteTest {
    @Test
    fun `built-in palettes pass the contrast audit`() {
        for (p in BuiltInPalettes.ALL) {
            val issues = PaletteAudit.audit(p)
            assertTrue(issues.isEmpty(), "${p.name}: $issues")
        }
    }

    @ParameterizedTest
    @EnumSource(UrgencyStyle::class)
    fun `generated palettes pass the audit across the hue wheel`(style: UrgencyStyle) {
        for (hue in 0 until 360 step 20) {
            for (vibrancy in listOf(0.0, 0.5, 1.0)) {
                val spec = CustomPaletteSpec(hue.toDouble(), ((hue + 140) % 360).toDouble(), vibrancy, tint = 0.8, urgencyStyle = style)
                val p = PaletteGenerator.generate("c", "Custom", spec)
                val issues = PaletteAudit.audit(p)
                assertTrue(issues.isEmpty(), "hue=$hue vib=$vibrancy $style: $issues")
            }
        }
    }

    @Test
    fun `urgency ramp rises in perceived heat`() {
        val p = PaletteGenerator.generate("c", "C", CustomPaletteSpec(200.0, 20.0, urgencyStyle = UrgencyStyle.MONO))
        val ls = p.light.urgency.map { it.toOklch().l }
        assertEquals(ls.sortedDescending(), ls, "light mono ramp darkens with urgency")
    }

    @Test
    fun `spec from seed recovers the hue`() {
        val seed = Argb.parse("#1E88E5")
        val spec = PaletteGenerator.specFromSeeds(seed)
        assertTrue(ColorMath.hueDistance(spec.primaryHue, seed.toOklch().h) < 0.5)
        assertTrue(abs(spec.accentHue - (spec.primaryHue + 150) % 360) < 0.5)
    }
}

class PersistenceTest {
    private val now = LocalDateTime.of(2026, 12, 10, 9, 15)

    @Test
    fun `sample studio round trips through json`() {
        val state = SampleStudio.create(now, SequentialIdGenerator())
        val text = SnapshotCodec.encode(state)
        val decoded = SnapshotCodec.decode(text)
        assertEquals(state, decoded.state)
        assertTrue(decoded.repairs.isEmpty(), "unexpected repairs: ${decoded.repairs}")
        assertTrue(text.contains("\"type\":\"weekly\""))
    }

    @Test
    fun `custom palettes survive serialization`() {
        val p = PaletteGenerator.generate("p9", "Lagoon", CustomPaletteSpec(190.0, 330.0, urgencyStyle = UrgencyStyle.SPECTRUM))
        val state = SampleStudio.empty().copy(customPalettes = listOf(p))
        val decoded = SnapshotCodec.decode(SnapshotCodec.encode(state, prettyPrint = true)).state
        assertEquals(p, decoded.customPalettes.single())
    }

    @Test
    fun `bad input is rejected with a readable message`() {
        assertTrue(assertThrows<SnapshotException> { SnapshotCodec.decode("not json") }.message!!.contains("invalid JSON"))
        val future = SnapshotCodec.encode(SampleStudio.empty()).replace("\"schemaVersion\":1", "\"schemaVersion\":99")
        assertTrue(assertThrows<SnapshotException> { SnapshotCodec.decode(future) }.message!!.contains("newer version"))
        assertThrows<SnapshotException> { SnapshotCodec.decode("{\"schemaVersion\":1,\"members\":\"oops\"}") }
    }

    @Test
    fun `integrity repair fixes dangling references`() {
        val broken = Fx.board(
            listOf(Fx.agent(Fx.AGENT, "Bot").copy(role = Role.COLLABORATOR)),
            listOf(
                Fx.task("a", assignee = MemberId("ghost"), deps = setOf("b", "missing", "a")),
                Fx.task("b", deps = setOf("a")),
                Fx.task("b"),
            ),
        ).let { it.copy(settings = it.settings.copy(viewerId = MemberId("nobody"))) }
        val (fixed, notes) = IntegrityRepair.repair(broken)
        assertEquals(Role.AGENT, fixed.member(Fx.AGENT)!!.role)
        assertTrue(fixed.members.any { it.role == Role.OWNER && it.kind == MemberKind.HUMAN })
        assertEquals(2, fixed.tasks.size)
        assertEquals(null, fixed.task(TaskId("a"))!!.assigneeId)
        assertTrue(ConflictDetector().detect(fixed).none { it.type == ConflictType.DEPENDENCY_CYCLE })
        assertTrue(fixed.member(fixed.settings.viewerId) != null)
        assertTrue(notes.isNotEmpty())
    }
}

class SampleStudioTest {
    private val now = LocalDateTime.of(2026, 12, 10, 9, 15)
    private val state: BoardState = SampleStudio.create(now, SequentialIdGenerator())

    @Test
    fun `sample showcases cross team conflicts`() {
        val conflicts = ConflictDetector().detect(state, now)
        val types = conflicts.map { it.type }.toSet()
        val expected = setOf(
            ConflictType.ASSIGNEE_OVERLAP,
            ConflictType.AGENT_CAPACITY,
            ConflictType.RESOURCE_CLASH,
            ConflictType.DEPENDENCY_ORDER,
            ConflictType.DEADLINE_MISS,
            ConflictType.OUTSIDE_AVAILABILITY,
            ConflictType.SUPERVISION_GAP,
        )
        assertTrue(types.containsAll(expected), "missing ${expected - types}")
        assertTrue(conflicts.single { it.type == ConflictType.RESOURCE_CLASH }.crossKind)
        assertTrue(state.tasks.any { it.occurrence != null }, "recurring work is materialized")
    }

    @Test
    fun `reshuffle clears the sample's hard conflicts`() {
        val week = WeekWindow.containing(SampleStudio.workdays(now.toLocalDate(), 4)[1])
        val plan = SmartReshuffler().plan(state, now, ReshuffleOptions(week, allowReassign = true))
        assertTrue(plan.after.errors < plan.before.errors, "before=${plan.before} after=${plan.after}")
        val remaining = ConflictDetector().detect(plan.resultState, now).filter { it.severity == Severity.ERROR }
        // Only conflicts involving fixed work (pinned call) or other weeks may remain.
        assertTrue(remaining.all { c -> c.taskIds.any { id -> plan.resultState.task(id)!!.let { it.pinned || it.slot?.date?.let { d -> d in week } != true } } }, "$remaining")
        assertTrue(plan.moves.isNotEmpty())
    }

    @Test
    fun `workdays skip weekends`() {
        val sat = LocalDateTime.of(2026, 12, 12, 10, 0).toLocalDate()
        val days = SampleStudio.workdays(sat, 3)
        assertEquals(listOf(14, 15, 16), days.map { it.dayOfMonth })
    }
}
