package androidx.compose.ui.platform

import android.content.Context
import androidx.compose.runtime.staticCompositionLocalOf

/** The browser's [Context]: file access and sharing (see android.content). */
val LocalContext = staticCompositionLocalOf { Context() }
