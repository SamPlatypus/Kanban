// The engine's tests are written for JUnit 5 on the JVM. To run the same files in the browser's
// engine (Node.js), these names map them onto kotlin.test.
package org.junit.jupiter.api

typealias Test = kotlin.test.Test

inline fun <reified T : Throwable> assertThrows(noinline executable: () -> Unit): T = kotlin.test.assertFailsWith<T>(block = executable)
