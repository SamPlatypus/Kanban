package com.teamscheduler.engine.theme

import kotlinx.serialization.Serializable

/** One complete colour scheme (light or dark) for the app. */
@Serializable
data class SchemeColors(
    val background: Argb,
    val onBackground: Argb,
    val surface: Argb,
    val onSurface: Argb,
    val surfaceVariant: Argb,
    val onSurfaceVariant: Argb,
    val primary: Argb,
    val onPrimary: Argb,
    val secondary: Argb,
    val onSecondary: Argb,
    val outline: Argb,
    val gridLine: Argb,
    val gridLineStrong: Argb,
    val todayHighlight: Argb,
    val error: Argb,
    val onError: Argb,
    val warning: Argb,
    val success: Argb,
    /** Five urgency stops from LOW to CRITICAL. */
    val urgency: List<Argb>,
    /** Categorical colours used to tell members apart. */
    val members: List<Argb>,
) {
    init {
        require(urgency.size == URGENCY_STOPS) { "urgency ramp needs $URGENCY_STOPS stops" }
        require(members.isNotEmpty()) { "need at least one member colour" }
    }

    fun memberColor(index: Int): Argb = members[Math.floorMod(index, members.size)]

    /** Continuous urgency colour for a 0..100 score. */
    fun urgencyColor(score: Double): Argb = ColorMath.sampleRamp(urgency, score / 100.0)

    fun onColor(background: Argb): Argb = ColorMath.readableOn(background)

    companion object {
        const val URGENCY_STOPS = 5
    }
}

@Serializable
enum class PaletteKind { BUILT_IN, CUSTOM }

@Serializable
enum class UrgencyStyle(val label: String) {
    /** Cool calm colours rising to hot alarm colours. */
    HEAT("Heat"),
    /** Full spectrum sweep from blue to red. */
    SPECTRUM("Spectrum"),
    /** A single hue that deepens and saturates with urgency. */
    MONO("Monochrome"),
}

/** The user's inputs for a generated palette, kept so it can be edited again later. */
@Serializable
data class CustomPaletteSpec(
    val primaryHue: Double,
    val accentHue: Double,
    /** 0..1: how saturated surfaces and accents are. */
    val vibrancy: Double = 0.6,
    /** 0..1: how strongly backgrounds are tinted with the primary hue. */
    val tint: Double = 0.4,
    val urgencyStyle: UrgencyStyle = UrgencyStyle.HEAT,
) {
    init {
        require(primaryHue in 0.0..360.0 && accentHue in 0.0..360.0) { "hues must be 0..360" }
        require(vibrancy in 0.0..1.0 && tint in 0.0..1.0) { "vibrancy and tint must be 0..1" }
    }
}

@Serializable
data class Palette(
    val id: String,
    val name: String,
    val kind: PaletteKind,
    val light: SchemeColors,
    val dark: SchemeColors,
    val spec: CustomPaletteSpec? = null,
) {
    fun scheme(dark: Boolean): SchemeColors = if (dark) this.dark else this.light
}

@Serializable
enum class DarkMode(val label: String) { SYSTEM("System"), LIGHT("Light"), DARK("Dark") }

@Serializable
data class ThemeSelection(
    val paletteId: String = BuiltInPalettes.FOREST_ID,
    val darkMode: DarkMode = DarkMode.SYSTEM,
) {
    fun isDark(systemDark: Boolean): Boolean = when (darkMode) {
        DarkMode.SYSTEM -> systemDark
        DarkMode.LIGHT -> false
        DarkMode.DARK -> true
    }
}
