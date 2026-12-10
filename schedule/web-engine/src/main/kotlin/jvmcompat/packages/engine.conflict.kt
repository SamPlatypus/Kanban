// toSortedMap() for the browser, in the scheduler package that uses them (see ../JvmCompat.kt).
@file:Suppress("PackageDirectoryMismatch")

package com.teamscheduler.engine.conflict

internal fun <K : Comparable<K>, V> Map<out K, V>.toSortedMap(): MutableMap<K, V> = jvmcompat.sortedMapOf(this)
