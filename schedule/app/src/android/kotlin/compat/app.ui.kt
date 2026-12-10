@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.app.ui

import jvmcompat.Charset
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers

/** The browser has one thread and no blocking I/O: storage calls run on the default dispatcher. */
internal val Dispatchers.IO: CoroutineDispatcher get() = Dispatchers.Default

/** Text is always UTF-8 here. */
internal object Charsets {
    val UTF_8 = Charset("UTF-8")
}

internal fun String.toByteArray(): ByteArray = encodeToByteArray()

internal fun ByteArray.toString(@Suppress("UNUSED_PARAMETER") charset: Charset): String = decodeToString()
