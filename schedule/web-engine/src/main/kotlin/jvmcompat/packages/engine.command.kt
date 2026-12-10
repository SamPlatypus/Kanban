// toSortedSet() for the browser, in the scheduler package that uses them (see ../JvmCompat.kt).
@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.engine.command

internal fun <T : Comparable<T>> Iterable<T>.toSortedSet(): MutableSet<T> = jvmcompat.sortedSetOf(this)
