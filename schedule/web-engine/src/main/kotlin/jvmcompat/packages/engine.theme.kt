// Math, String.format, @JvmInline for the browser, in the scheduler package that uses them (see ../JvmCompat.kt).
@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.engine.theme

internal typealias Math = jvmcompat.JvmMath

internal fun String.format(vararg args: Any?): String = jvmcompat.jvmFormat(this, *args)

/** Value classes need no annotation outside the JVM; this keeps @JvmInline compiling. */
@Target(AnnotationTarget.CLASS)
internal annotation class JvmInline
