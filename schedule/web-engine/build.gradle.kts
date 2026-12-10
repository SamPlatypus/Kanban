// Team Scheduler's engine for the browser: ../engine/src/main/kotlin as it is, compiled to
// Kotlin/Wasm with the few JVM APIs it uses (java.time, java.util, Math, String.format) written
// for the browser in src/main/kotlin. The engine's own test suite runs here too, on Node.js
// (./gradlew :web-engine:wasmJsNodeTest), against those browser versions; :engine runs it on
// the JVM. The Schedule view (:app) is built on this module.
plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    @OptIn(org.jetbrains.kotlin.gradle.ExperimentalWasmDsl::class)
    wasmJs {
        nodejs()
    }

    sourceSets {
        wasmJsMain {
            kotlin.srcDir("../engine/src/main/kotlin")
            kotlin.srcDir("src/main/kotlin")
            dependencies {
                api(libs.kotlinx.serialization.json)
            }
        }
        wasmJsTest {
            kotlin.srcDir("../engine/src/test/kotlin")
            kotlin.srcDir("src/test/kotlin")
            dependencies {
                implementation(kotlin("test"))
            }
        }
    }
}
