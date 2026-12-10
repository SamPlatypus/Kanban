package org.junit.jupiter.params

/**
 * Parameterized tests are not run on Kotlin/Wasm: kotlin.test has no parameter sources. The one
 * parameterized engine test (palette audit across urgency styles) runs on the JVM in :engine:test.
 */
@Target(AnnotationTarget.FUNCTION)
annotation class ParameterizedTest
