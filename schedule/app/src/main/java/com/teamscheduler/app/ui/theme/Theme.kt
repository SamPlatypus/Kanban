package com.teamscheduler.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.teamscheduler.engine.priority.UrgencyBand
import com.teamscheduler.engine.theme.Argb
import com.teamscheduler.engine.theme.BuiltInPalettes
import com.teamscheduler.engine.theme.ColorMath
import com.teamscheduler.engine.theme.Palette
import com.teamscheduler.engine.theme.SchemeColors
import com.teamscheduler.engine.theme.ThemeSelection

fun Argb.toColor(): Color = Color(value)

/** Colours the scheduler needs beyond Material's scheme: urgency ramp, member colours, grid lines. */
@Immutable
class StudioColors(val scheme: SchemeColors, val isDark: Boolean) {
    val gridLine: Color = scheme.gridLine.toColor()
    val gridLineStrong: Color = scheme.gridLineStrong.toColor()
    val today: Color = scheme.todayHighlight.toColor()
    val warning: Color = scheme.warning.toColor()
    val success: Color = scheme.success.toColor()
    val error: Color = scheme.error.toColor()
    val urgencyStops: List<Color> = scheme.urgency.map { it.toColor() }

    /** Card fill for a task with this urgency score (0..100). */
    fun urgency(score: Double): Color = scheme.urgencyColor(score).toColor()

    fun urgencyArgb(score: Double): Argb = scheme.urgencyColor(score)

    fun band(band: UrgencyBand): Color =
        if (band == UrgencyBand.CLOSED) scheme.surfaceVariant.toColor() else scheme.urgency[band.rampIndex].toColor()

    fun member(index: Int): Color = scheme.memberColor(index).toColor()

    fun memberArgb(index: Int): Argb = scheme.memberColor(index)

    /** Black or white text, whichever reads better on [background]. */
    fun onColor(background: Argb): Color = ColorMath.readableOn(background).toColor()

    fun onColor(background: Color): Color = onColor(Argb(background.toArgbInt()))
}

private fun Color.toArgbInt(): Int {
    val a = (alpha * 255f + 0.5f).toInt()
    val r = (red * 255f + 0.5f).toInt()
    val g = (green * 255f + 0.5f).toInt()
    val b = (blue * 255f + 0.5f).toInt()
    return (a shl 24) or (r shl 16) or (g shl 8) or b
}

val LocalStudioColors = staticCompositionLocalOf { StudioColors(BuiltInPalettes.FOREST.light, isDark = false) }

fun SchemeColors.toColorScheme(dark: Boolean): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val primaryContainer = ColorMath.mix(surface, primary, if (dark) 0.35 else 0.2)
    val secondaryContainer = ColorMath.mix(surface, secondary, if (dark) 0.35 else 0.2)
    val errorContainer = ColorMath.mix(surface, error, if (dark) 0.35 else 0.18)
    return base.copy(
        primary = primary.toColor(),
        onPrimary = onPrimary.toColor(),
        primaryContainer = primaryContainer.toColor(),
        onPrimaryContainer = ColorMath.readableOn(primaryContainer).toColor(),
        inversePrimary = ColorMath.mix(primary, onPrimary, 0.5).toColor(),
        secondary = secondary.toColor(),
        onSecondary = onSecondary.toColor(),
        secondaryContainer = secondaryContainer.toColor(),
        onSecondaryContainer = ColorMath.readableOn(secondaryContainer).toColor(),
        tertiary = secondary.toColor(),
        onTertiary = onSecondary.toColor(),
        tertiaryContainer = secondaryContainer.toColor(),
        onTertiaryContainer = ColorMath.readableOn(secondaryContainer).toColor(),
        background = background.toColor(),
        onBackground = onBackground.toColor(),
        surface = surface.toColor(),
        onSurface = onSurface.toColor(),
        surfaceVariant = surfaceVariant.toColor(),
        onSurfaceVariant = onSurfaceVariant.toColor(),
        surfaceTint = primary.toColor(),
        inverseSurface = onSurface.toColor(),
        inverseOnSurface = surface.toColor(),
        error = error.toColor(),
        onError = onError.toColor(),
        errorContainer = errorContainer.toColor(),
        onErrorContainer = ColorMath.readableOn(errorContainer).toColor(),
        outline = outline.toColor(),
        outlineVariant = gridLineStrong.toColor(),
        scrim = Color.Black,
        surfaceBright = surface.toColor(),
        surfaceDim = surfaceVariant.toColor(),
        surfaceContainerLowest = surface.toColor(),
        surfaceContainerLow = ColorMath.mix(surface, surfaceVariant, 0.25).toColor(),
        surfaceContainer = ColorMath.mix(surface, surfaceVariant, 0.5).toColor(),
        surfaceContainerHigh = ColorMath.mix(surface, surfaceVariant, 0.75).toColor(),
        surfaceContainerHighest = surfaceVariant.toColor(),
    )
}

private val AppTypography = Typography().let { t ->
    t.copy(
        titleLarge = t.titleLarge.copy(fontWeight = FontWeight.SemiBold),
        titleMedium = t.titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelSmall = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.2.sp),
    )
}

/**
 * Applies the selected palette (built-in or custom) to Material 3 and exposes the scheduler's
 * extra colours through [LocalStudioColors].
 */
@Composable
fun TeamSchedulerTheme(
    selection: ThemeSelection,
    palettes: List<Palette>,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val dark = selection.isDark(systemDark)
    val palette = palettes.firstOrNull { it.id == selection.paletteId } ?: BuiltInPalettes.FOREST
    val scheme = palette.scheme(dark)
    val colorScheme = remember(scheme, dark) { scheme.toColorScheme(dark) }
    val studio = remember(scheme, dark) { StudioColors(scheme, dark) }
    CompositionLocalProvider(LocalStudioColors provides studio) {
        MaterialTheme(colorScheme = colorScheme, typography = AppTypography, content = content)
    }
}
