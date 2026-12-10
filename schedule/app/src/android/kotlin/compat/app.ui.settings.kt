// String.format for the browser, in the scheduler package that uses them (see web-engine/src/main/kotlin/jvmcompat/JvmCompat.kt).
@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.app.ui.settings

internal fun String.format(vararg args: Any?): String = jvmcompat.jvmFormat(this, *args)
