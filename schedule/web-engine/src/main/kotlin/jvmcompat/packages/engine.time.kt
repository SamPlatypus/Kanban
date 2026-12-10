// Math, String.format for the browser, in the scheduler package that uses them (see ../JvmCompat.kt).
@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.engine.time

internal typealias Math = jvmcompat.JvmMath

internal fun String.format(vararg args: Any?): String = jvmcompat.jvmFormat(this, *args)
