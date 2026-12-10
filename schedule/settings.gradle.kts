pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    // Not FAIL_ON_PROJECT_REPOS: the Kotlin/Wasm plugin adds its own repositories for Node.js and Binaryen.
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "SlipwaySchedule"
include(":engine", ":web-engine", ":app")
