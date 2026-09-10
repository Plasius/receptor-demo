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
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "receptor-player"

include(":app")
include(":core:model")
include(":core:time")
include(":core:common")
include(":data:db")
include(":data:network")
include(":data:media")
include(":feature:playout")
include(":feature:sync")
include(":feature:update")
include(":testing")
