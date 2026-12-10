package com.teamscheduler.engine.theme

/**
 * Builds a complete, contrast-checked light + dark palette from a few user choices
 * (primary hue, accent hue, vibrancy, tint, urgency style). All maths happens in OKLCH so
 * that equal steps look equal, and every text/background pair is pushed to WCAG AA.
 */
object PaletteGenerator {

    const val TEXT_MIN = 4.5
    const val BODY_MIN = 7.0
    const val GRAPHIC_MIN = 3.0

    fun generate(id: String, name: String, spec: CustomPaletteSpec): Palette = Palette(
        id = id,
        name = name.ifBlank { "Custom" },
        kind = PaletteKind.CUSTOM,
        light = scheme(spec, dark = false),
        dark = scheme(spec, dark = true),
        spec = spec,
    )

    /** Derives a spec from seed colours, e.g. from a hex code the user typed. */
    fun specFromSeeds(primary: Argb, accent: Argb? = null, urgencyStyle: UrgencyStyle = UrgencyStyle.HEAT): CustomPaletteSpec {
        val p = primary.toOklch()
        val accentHue = accent?.toOklch()?.h ?: ((p.h + 150.0) % 360.0)
        val vibrancy = (p.c / 0.2).coerceIn(0.15, 1.0)
        return CustomPaletteSpec(
            primaryHue = p.h.coerceIn(0.0, 360.0),
            accentHue = accentHue.coerceIn(0.0, 360.0),
            vibrancy = vibrancy,
            tint = 0.4,
            urgencyStyle = urgencyStyle,
        )
    }

    fun scheme(spec: CustomPaletteSpec, dark: Boolean): SchemeColors {
        val ph = spec.primaryHue
        val ah = spec.accentHue
        val v = spec.vibrancy
        val bgC = 0.004 + 0.03 * spec.tint

        val background: Argb
        val surface: Argb
        val surfaceVariant: Argb
        val primaryRaw: Argb
        val secondaryRaw: Argb
        val outlineRaw: Argb
        val gridLine: Argb
        val gridLineStrong: Argb
        val today: Argb
        val errorRaw: Argb
        val warningRaw: Argb
        val successRaw: Argb

        if (!dark) {
            background = Oklch(0.965, bgC, ph).toArgb()
            surface = Oklch(0.99, bgC * 0.5, ph).toArgb()
            surfaceVariant = Oklch(0.92, bgC * 1.5, ph).toArgb()
            primaryRaw = Oklch(0.46, 0.06 + 0.12 * v, ph).toArgb()
            secondaryRaw = Oklch(0.50, 0.05 + 0.10 * v, ah).toArgb()
            outlineRaw = Oklch(0.58, 0.02 + 0.02 * v, ph).toArgb()
            gridLine = Oklch(0.91, bgC * 1.2, ph).toArgb()
            gridLineStrong = Oklch(0.82, bgC * 1.6, ph).toArgb()
            today = Oklch(0.93, 0.02 + 0.03 * v, ph).toArgb()
            errorRaw = Oklch(0.50, 0.17, 27.0).toArgb()
            warningRaw = Oklch(0.55, 0.12, 65.0).toArgb()
            successRaw = Oklch(0.52, 0.12, 150.0).toArgb()
        } else {
            background = Oklch(0.17, bgC, ph).toArgb()
            surface = Oklch(0.21, bgC, ph).toArgb()
            surfaceVariant = Oklch(0.28, bgC * 1.5, ph).toArgb()
            primaryRaw = Oklch(0.80, 0.05 + 0.10 * v, ph).toArgb()
            secondaryRaw = Oklch(0.80, 0.04 + 0.08 * v, ah).toArgb()
            outlineRaw = Oklch(0.58, 0.02 + 0.02 * v, ph).toArgb()
            gridLine = Oklch(0.25, bgC, ph).toArgb()
            gridLineStrong = Oklch(0.33, bgC * 1.4, ph).toArgb()
            today = Oklch(0.27, 0.02 + 0.03 * v, ph).toArgb()
            errorRaw = Oklch(0.80, 0.10, 27.0).toArgb()
            warningRaw = Oklch(0.82, 0.11, 75.0).toArgb()
            successRaw = Oklch(0.80, 0.11, 150.0).toArgb()
        }

        val onBackground = textOn(background, ph, dark, BODY_MIN)
        val onSurface = textOn(surface, ph, dark, BODY_MIN)
        val onSurfaceVariant = ColorMath.ensureContrast(
            Oklch(if (dark) 0.82 else 0.38, 0.03, ph).toArgb(), surfaceVariant, TEXT_MIN,
        )
        val (primary, onPrimary) = filledPair(primaryRaw)
        val (secondary, onSecondary) = filledPair(secondaryRaw)
        val (error, onError) = filledPair(errorRaw)
        val outline = ColorMath.ensureContrast(outlineRaw, surface, GRAPHIC_MIN)
        val warning = ColorMath.ensureContrast(warningRaw, surface, GRAPHIC_MIN)
        val success = ColorMath.ensureContrast(successRaw, surface, GRAPHIC_MIN)

        return SchemeColors(
            background = background, onBackground = onBackground,
            surface = surface, onSurface = onSurface,
            surfaceVariant = surfaceVariant, onSurfaceVariant = onSurfaceVariant,
            primary = primary, onPrimary = onPrimary,
            secondary = secondary, onSecondary = onSecondary,
            outline = outline,
            gridLine = gridLine, gridLineStrong = gridLineStrong,
            todayHighlight = today,
            error = error, onError = onError,
            warning = warning, success = success,
            urgency = urgencyRamp(spec, dark),
            members = memberColors(spec, dark, surface),
        )
    }

    /** Urgency stops LOW → CRITICAL, each adjusted so card text on it stays readable. */
    fun urgencyRamp(spec: CustomPaletteSpec, dark: Boolean): List<Argb> {
        val v = 0.55 + 0.45 * spec.vibrancy
        val stops: List<Oklch> = when (spec.urgencyStyle) {
            UrgencyStyle.HEAT -> {
                val calmHue = spec.primaryHue
                val midHue = interpolateHue(calmHue, 85.0, 0.5)
                val hues = listOf(calmHue, midHue, 85.0, 50.0, 27.0)
                val ls = if (dark) listOf(0.50, 0.62, 0.78, 0.70, 0.64) else listOf(0.84, 0.72, 0.80, 0.68, 0.52)
                val cs = listOf(0.05, 0.09, 0.15, 0.17, 0.19)
                hues.indices.map { Oklch(ls[it], cs[it] * v, hues[it]) }
            }
            UrgencyStyle.SPECTRUM -> {
                val hues = listOf(255.0, 155.0, 95.0, 55.0, 25.0)
                val ls = if (dark) listOf(0.62, 0.68, 0.82, 0.72, 0.66) else listOf(0.66, 0.70, 0.85, 0.72, 0.60)
                hues.indices.map { Oklch(ls[it], 0.16 * v, hues[it]) }
            }
            UrgencyStyle.MONO -> {
                val ls = if (dark) listOf(0.40, 0.52, 0.64, 0.74, 0.84) else listOf(0.90, 0.78, 0.66, 0.54, 0.42)
                val cs = listOf(0.03, 0.07, 0.11, 0.14, 0.17)
                ls.indices.map { Oklch(ls[it], cs[it] * v, spec.primaryHue) }
            }
        }
        return stops.map { stop ->
            val color = stop.toArgb()
            val text = ColorMath.readableOn(color)
            ColorMath.ensureContrast(color, text, TEXT_MIN)
        }
    }

    /** Eight categorical member colours spread evenly around the hue wheel from the primary hue. */
    fun memberColors(spec: CustomPaletteSpec, dark: Boolean, surface: Argb): List<Argb> {
        val chroma = 0.08 + 0.08 * spec.vibrancy
        return (0 until 8).map { i ->
            val hue = (spec.primaryHue + i * 45.0) % 360.0
            var color = Oklch(if (dark) 0.76 else 0.52, chroma, hue).toArgb()
            color = ColorMath.ensureContrast(color, surface, GRAPHIC_MIN)
            val text = ColorMath.readableOn(color)
            ColorMath.ensureContrast(color, text, TEXT_MIN)
        }
    }

    private fun textOn(background: Argb, hue: Double, dark: Boolean, min: Double): Argb =
        ColorMath.ensureContrast(Oklch(if (dark) 0.93 else 0.22, 0.015, hue).toArgb(), background, min)

    /** A filled container colour and the text colour that sits on it, guaranteed AA. */
    private fun filledPair(fill: Argb): Pair<Argb, Argb> {
        val on = ColorMath.readableOn(fill)
        val adjusted = ColorMath.ensureContrast(fill, on, TEXT_MIN)
        return adjusted to on
    }

    /** Interpolates hue along the shorter arc. */
    fun interpolateHue(from: Double, to: Double, t: Double): Double {
        var delta = (to - from) % 360.0
        if (delta > 180) delta -= 360.0
        if (delta < -180) delta += 360.0
        val h = from + delta * t
        return ((h % 360.0) + 360.0) % 360.0
    }
}

/** A single failed contrast check in a palette. */
data class ContrastIssue(val scheme: String, val pair: String, val ratio: Double, val required: Double)

object PaletteAudit {
    /** Checks every text/background and graphic pair that the UI relies on. */
    fun audit(palette: Palette): List<ContrastIssue> =
        auditScheme("light", palette.light) + auditScheme("dark", palette.dark)

    fun auditScheme(name: String, s: SchemeColors): List<ContrastIssue> {
        val issues = mutableListOf<ContrastIssue>()
        fun check(label: String, a: Argb, b: Argb, min: Double) {
            val r = ColorMath.contrast(a, b)
            if (r + 1e-9 < min) issues += ContrastIssue(name, label, r, min)
        }
        check("onBackground/background", s.onBackground, s.background, PaletteGenerator.TEXT_MIN)
        check("onSurface/surface", s.onSurface, s.surface, PaletteGenerator.TEXT_MIN)
        check("onSurfaceVariant/surfaceVariant", s.onSurfaceVariant, s.surfaceVariant, PaletteGenerator.TEXT_MIN)
        check("onPrimary/primary", s.onPrimary, s.primary, PaletteGenerator.TEXT_MIN)
        check("onSecondary/secondary", s.onSecondary, s.secondary, PaletteGenerator.TEXT_MIN)
        check("onError/error", s.onError, s.error, PaletteGenerator.TEXT_MIN)
        check("outline/surface", s.outline, s.surface, PaletteGenerator.GRAPHIC_MIN)
        s.urgency.forEachIndexed { i, u -> check("text/urgency[$i]", ColorMath.readableOn(u), u, PaletteGenerator.TEXT_MIN) }
        s.members.forEachIndexed { i, m ->
            check("member[$i]/surface", m, s.surface, PaletteGenerator.GRAPHIC_MIN)
            check("text/member[$i]", ColorMath.readableOn(m), m, PaletteGenerator.TEXT_MIN)
        }
        return issues
    }
}
