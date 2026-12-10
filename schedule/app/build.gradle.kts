import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

// Team Scheduler's Compose UI, built for the browser (Kotlin/Wasm) as Slipway's Schedule view.
// The sources are compiled as they are in the Android app:
//   src/main/java       the Compose screens (ui/) and the data layer (data/, rewired to Slipway's store)
//   src/android/kotlin  the few Android APIs those screens use, for the browser
//   src/web/kotlin      the browser entry point (MainActivity's job)
// on top of the engine (:web-engine). `npm run build:schedule` copies the build to www/schedule/.
plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.compose.multiplatform)
}

kotlin {
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        outputModuleName.set("schedule")
        browser {
            commonWebpackConfig {
                outputFileName = "schedule.js"
            }
        }
        binaries.executable()
    }

    sourceSets {
        wasmJsMain {
            kotlin.srcDir("src/main/java")
            kotlin.srcDir("src/android/kotlin")
            kotlin.srcDir("src/web/kotlin")
            resources.srcDir("src/web/resources")
            dependencies {
                implementation(project(":web-engine"))
                implementation(libs.compose.runtime)
                implementation(libs.compose.foundation)
                implementation(libs.compose.ui)
                implementation(libs.compose.ui.backhandler)
                implementation(libs.navigationevent.compose)
                implementation(libs.compose.material3)
                implementation(libs.compose.material.icons.core)
                implementation(libs.androidx.lifecycle.viewmodel.compose)
                implementation(libs.androidx.lifecycle.runtime.compose)
                implementation(libs.kotlinx.coroutines.core)
                implementation(libs.kotlinx.serialization.json)
            }
        }
    }
}
