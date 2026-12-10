package com.teamscheduler.engine.theme

/** The three shipped palettes. Every pair is checked for WCAG contrast in the test suite. */
object BuiltInPalettes {
    const val FOREST_ID = "forest"
    const val DESERT_ID = "desert"
    const val RAINBOW_ID = "rainbow"

    private fun c(hex: String) = Argb.parse(hex)
    private fun cs(vararg hex: String) = hex.map { Argb.parse(it) }

    val FOREST = Palette(
        id = FOREST_ID,
        name = "Forest",
        kind = PaletteKind.BUILT_IN,
        light = SchemeColors(
            background = c("#EEF2E8"), onBackground = c("#18241B"),
            surface = c("#F8FAF4"), onSurface = c("#1B261E"),
            surfaceVariant = c("#DCE5D4"), onSurfaceVariant = c("#3E4D40"),
            primary = c("#2F5D3A"), onPrimary = c("#FFFFFF"),
            secondary = c("#7B5B3A"), onSecondary = c("#FFFFFF"),
            outline = c("#6F806F"),
            gridLine = c("#DCE3D5"), gridLineStrong = c("#B8C5B3"),
            todayHighlight = c("#E1ECCF"),
            error = c("#B3261E"), onError = c("#FFFFFF"),
            warning = c("#9A6412"), success = c("#3B7A47"),
            urgency = cs("#A9C5A0", "#6E9F6A", "#D4A537", "#CF6A32", "#A3302A"),
            members = cs("#2E6B4F", "#55771F", "#8B5E3C", "#3F7E8C", "#7A6A2F", "#A0553A", "#5B6E9E", "#8E3B5E"),
        ),
        dark = SchemeColors(
            background = c("#0F1511"), onBackground = c("#DDE7DA"),
            surface = c("#161E18"), onSurface = c("#E1EADE"),
            surfaceVariant = c("#223026"), onSurfaceVariant = c("#B9C8B7"),
            primary = c("#8DCB98"), onPrimary = c("#0A2913"),
            secondary = c("#D6B48A"), onSecondary = c("#2E1E0B"),
            outline = c("#7A8B7B"),
            gridLine = c("#212B23"), gridLineStrong = c("#34433A"),
            todayHighlight = c("#1E3324"),
            error = c("#F2B8B5"), onError = c("#601410"),
            warning = c("#E8B45A"), success = c("#8DCB98"),
            urgency = cs("#4D6E52", "#5E9A69", "#C9A13A", "#D9733C", "#E04F45"),
            members = cs("#7FC79A", "#B5CF6B", "#D4A373", "#7CC0CF", "#D9C56E", "#E39A7A", "#9FB2E6", "#D98CB3"),
        ),
    )

    val DESERT = Palette(
        id = DESERT_ID,
        name = "Desert",
        kind = PaletteKind.BUILT_IN,
        light = SchemeColors(
            background = c("#F8F0E3"), onBackground = c("#2B1D12"),
            surface = c("#FFF9F0"), onSurface = c("#2E2015"),
            surfaceVariant = c("#EEDFC8"), onSurfaceVariant = c("#5A4532"),
            primary = c("#A64B24"), onPrimary = c("#FFFFFF"),
            secondary = c("#56704F"), onSecondary = c("#FFFFFF"),
            outline = c("#8E7860"),
            gridLine = c("#EADCC6"), gridLineStrong = c("#D4BF9F"),
            todayHighlight = c("#F6E3C3"),
            error = c("#A3261C"), onError = c("#FFFFFF"),
            warning = c("#9C5F12"), success = c("#56704F"),
            urgency = cs("#D8C7A6", "#DDA15E", "#E07B39", "#BC4B27", "#7E2618"),
            members = cs("#A64B24", "#56704F", "#6B5B95", "#3A779E", "#8A5F14", "#A8576A", "#6C7546", "#4E6E73"),
        ),
        dark = SchemeColors(
            background = c("#17110C"), onBackground = c("#F1E4D2"),
            surface = c("#201811"), onSurface = c("#F3E7D6"),
            surfaceVariant = c("#33271C"), onSurfaceVariant = c("#D5C2A8"),
            primary = c("#F2A477"), onPrimary = c("#4A1C05"),
            secondary = c("#AFC6A3"), onSecondary = c("#1E2E19"),
            outline = c("#8E7B66"),
            gridLine = c("#2B2118"), gridLineStrong = c("#44362A"),
            todayHighlight = c("#3A2A1A"),
            error = c("#F4B4A8"), onError = c("#5E140A"),
            warning = c("#F0B35E"), success = c("#AFC6A3"),
            urgency = cs("#6E5E48", "#B9894E", "#E08C45", "#E0603A", "#EF4A3C"),
            members = cs("#F2A477", "#AFC6A3", "#B8A6E0", "#8EC3E6", "#E8C374", "#E3A0AC", "#C7CF8E", "#8FBFC4"),
        ),
    )

    val RAINBOW = Palette(
        id = RAINBOW_ID,
        name = "Rainbow",
        kind = PaletteKind.BUILT_IN,
        light = SchemeColors(
            background = c("#F7F6FD"), onBackground = c("#1C1A2B"),
            surface = c("#FFFFFF"), onSurface = c("#1D1B29"),
            surfaceVariant = c("#ECE9F7"), onSurfaceVariant = c("#4A4660"),
            primary = c("#5B35D5"), onPrimary = c("#FFFFFF"),
            secondary = c("#00796B"), onSecondary = c("#FFFFFF"),
            outline = c("#7A7690"),
            gridLine = c("#E6E3F2"), gridLineStrong = c("#CBC6E0"),
            todayHighlight = c("#EDE7FF"),
            error = c("#C62828"), onError = c("#FFFFFF"),
            warning = c("#A86400"), success = c("#2E8A50"),
            urgency = cs("#5B8DEF", "#2DB37E", "#F5C431", "#F57F24", "#DC3048"),
            members = cs("#D62B42", "#D2651A", "#A87F00", "#2C844D", "#188C9A", "#3873CF", "#5B4BD6", "#A23CC4"),
        ),
        dark = SchemeColors(
            background = c("#12111A"), onBackground = c("#E7E4F5"),
            surface = c("#1A1925"), onSurface = c("#EAE7F7"),
            surfaceVariant = c("#292738"), onSurfaceVariant = c("#C6C1DC"),
            primary = c("#B9A4FF"), onPrimary = c("#26105E"),
            secondary = c("#5FD4C4"), onSecondary = c("#003731"),
            outline = c("#7E7998"),
            gridLine = c("#24222F"), gridLineStrong = c("#3A3750"),
            todayHighlight = c("#2A2544"),
            error = c("#FF8A80"), onError = c("#5C0B07"),
            warning = c("#FFC266"), success = c("#6FDC9A"),
            urgency = cs("#517DD7", "#27A372", "#E9BE2E", "#F08A3A", "#F0566A"),
            members = cs("#FF7A8A", "#FFA45C", "#F2D046", "#6FDC9A", "#4FD3E3", "#7FB0FF", "#A59BFF", "#E08CFF"),
        ),
    )

    val ALL: List<Palette> = listOf(FOREST, DESERT, RAINBOW)

    fun byId(id: String): Palette? = ALL.firstOrNull { it.id == id }
}
