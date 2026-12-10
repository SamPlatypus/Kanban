package com.teamscheduler.engine.theme

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** An opaque sRGB colour packed as 0xAARRGGBB — the same layout Android and Compose use. */
@Serializable(with = ArgbSerializer::class)
@JvmInline
value class Argb(val value: Int) {
    val alpha: Int get() = (value ushr 24) and 0xFF
    val red: Int get() = (value ushr 16) and 0xFF
    val green: Int get() = (value ushr 8) and 0xFF
    val blue: Int get() = value and 0xFF

    fun toHex(): String = "#%02X%02X%02X".format(red, green, blue)

    /** WCAG 2.x relative luminance. */
    fun luminance(): Double =
        0.2126 * ColorMath.srgbToLinear(red / 255.0) +
            0.7152 * ColorMath.srgbToLinear(green / 255.0) +
            0.0722 * ColorMath.srgbToLinear(blue / 255.0)

    fun toOklab(): Oklab = ColorMath.srgbToOklab(this)
    fun toOklch(): Oklch = toOklab().toOklch()

    fun withAlpha(a: Int): Argb = Argb((a.coerceIn(0, 255) shl 24) or (value and 0x00FFFFFF))

    override fun toString(): String = toHex()

    companion object {
        fun rgb(r: Int, g: Int, b: Int): Argb =
            Argb((0xFF shl 24) or (r.coerceIn(0, 255) shl 16) or (g.coerceIn(0, 255) shl 8) or b.coerceIn(0, 255))

        /** Parses "#RGB", "#RRGGBB" or "#AARRGGBB" (leading # optional). */
        fun parse(hex: String): Argb {
            val clean = hex.trim().removePrefix("#")
            return when (clean.length) {
                3 -> rgb(
                    clean.substring(0, 1).repeat(2).toInt(16),
                    clean.substring(1, 2).repeat(2).toInt(16),
                    clean.substring(2, 3).repeat(2).toInt(16),
                )
                6 -> Argb((0xFF shl 24) or clean.toInt(16))
                8 -> Argb(clean.toLong(16).toInt())
                else -> throw IllegalArgumentException("Not a colour: $hex")
            }
        }

        fun parseOrNull(hex: String): Argb? = runCatching { parse(hex) }.getOrNull()

        val BLACK = rgb(0, 0, 0)
        val WHITE = rgb(255, 255, 255)
    }
}

data class Oklab(val l: Double, val a: Double, val b: Double) {
    fun toOklch(): Oklch {
        val c = sqrt(a * a + b * b)
        var h = Math.toDegrees(atan2(b, a))
        if (h < 0) h += 360.0
        return Oklch(l, c, if (c < 1e-6) 0.0 else h)
    }

    fun toArgb(): Argb = ColorMath.oklabToSrgb(this)
}

/** Polar OKLab: perceptual lightness (0..1), chroma (0..~0.37) and hue in degrees. */
data class Oklch(val l: Double, val c: Double, val h: Double) {
    fun toOklab(): Oklab {
        val rad = Math.toRadians(h)
        return Oklab(l, c * cos(rad), c * sin(rad))
    }

    /** Converts to sRGB, reducing chroma until the colour fits the sRGB gamut. */
    fun toArgb(): Argb = ColorMath.gamutMapped(this)
}

object ColorMath {
    fun srgbToLinear(c: Double): Double = if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    fun linearToSrgb(c: Double): Double = if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1.0 / 2.4) - 0.055

    fun srgbToOklab(color: Argb): Oklab {
        val r = srgbToLinear(color.red / 255.0)
        val g = srgbToLinear(color.green / 255.0)
        val b = srgbToLinear(color.blue / 255.0)
        val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return Oklab(
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
        )
    }

    /** Linear sRGB components for an OKLab colour; may fall outside 0..1 when out of gamut. */
    fun oklabToLinear(lab: Oklab): DoubleArray {
        val l = (lab.l + 0.3963377774 * lab.a + 0.2158037573 * lab.b).pow(3)
        val m = (lab.l - 0.1055613458 * lab.a - 0.0638541728 * lab.b).pow(3)
        val s = (lab.l - 0.0894841775 * lab.a - 1.2914855480 * lab.b).pow(3)
        return doubleArrayOf(
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
        )
    }

    fun inGamut(lab: Oklab, epsilon: Double = 1e-4): Boolean =
        oklabToLinear(lab).all { it >= -epsilon && it <= 1 + epsilon }

    fun oklabToSrgb(lab: Oklab): Argb {
        val lin = oklabToLinear(lab)
        fun ch(v: Double) = (linearToSrgb(v.coerceIn(0.0, 1.0)) * 255.0).roundToInt().coerceIn(0, 255)
        return Argb.rgb(ch(lin[0]), ch(lin[1]), ch(lin[2]))
    }

    fun gamutMapped(lch: Oklch): Argb {
        val l = lch.l.coerceIn(0.0, 1.0)
        if (inGamut(Oklch(l, lch.c, lch.h).toOklab())) return Oklch(l, lch.c, lch.h).toOklab().toArgb()
        var lo = 0.0
        var hi = lch.c
        repeat(24) {
            val mid = (lo + hi) / 2
            if (inGamut(Oklch(l, mid, lch.h).toOklab())) lo = mid else hi = mid
        }
        return Oklch(l, lo, lch.h).toOklab().toArgb()
    }

    /** WCAG contrast ratio between two colours (1..21). */
    fun contrast(a: Argb, b: Argb): Double {
        val la = a.luminance()
        val lb = b.luminance()
        val hi = maxOf(la, lb)
        val lo = minOf(la, lb)
        return (hi + 0.05) / (lo + 0.05)
    }

    /** Perceptual interpolation between two colours in OKLab, t in 0..1. */
    fun mix(from: Argb, to: Argb, t: Double): Argb {
        val f = t.coerceIn(0.0, 1.0)
        val a = from.toOklab()
        val b = to.toOklab()
        return Oklab(a.l + (b.l - a.l) * f, a.a + (b.a - a.a) * f, a.b + (b.b - a.b) * f).toArgb()
    }

    /** Samples a multi-stop ramp at position t in 0..1 (stops evenly spaced). */
    fun sampleRamp(stops: List<Argb>, t: Double): Argb {
        require(stops.isNotEmpty()) { "ramp needs at least one stop" }
        if (stops.size == 1) return stops[0]
        val pos = t.coerceIn(0.0, 1.0) * (stops.size - 1)
        val i = pos.toInt().coerceAtMost(stops.size - 2)
        return mix(stops[i], stops[i + 1], pos - i)
    }

    /** Text colour (near-black or white) with the best contrast on [background]. */
    fun readableOn(background: Argb, dark: Argb = Argb.rgb(0x14, 0x14, 0x14), light: Argb = Argb.WHITE): Argb =
        if (contrast(dark, background) >= contrast(light, background)) dark else light

    /**
     * Shifts the lightness of [foreground] away from [background] until the pair reaches
     * [minRatio], keeping hue and as much chroma as the gamut allows.
     */
    fun ensureContrast(foreground: Argb, background: Argb, minRatio: Double): Argb {
        if (contrast(foreground, background) >= minRatio) return foreground
        val fg = foreground.toOklch()
        val goDarker = contrast(Argb.BLACK, background) >= contrast(Argb.WHITE, background)
        var lo = if (goDarker) 0.0 else fg.l
        var hi = if (goDarker) fg.l else 1.0
        var best: Argb = if (goDarker) Argb.BLACK else Argb.WHITE
        repeat(28) {
            val mid = (lo + hi) / 2
            val candidate = Oklch(mid, fg.c, fg.h).toArgb()
            if (contrast(candidate, background) >= minRatio) {
                best = candidate
                // Move back toward the original lightness to stay as close as possible to it.
                if (goDarker) lo = mid else hi = mid
            } else {
                if (goDarker) hi = mid else lo = mid
            }
        }
        return best
    }

    fun hueDistance(a: Double, b: Double): Double {
        val d = abs(a - b) % 360.0
        return if (d > 180) 360 - d else d
    }
}

object ArgbSerializer : KSerializer<Argb> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("Argb", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: Argb) = encoder.encodeString(value.toHex())
    override fun deserialize(decoder: Decoder): Argb = Argb.parse(decoder.decodeString())
}
