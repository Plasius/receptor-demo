plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

android {
    namespace = "hu.receptor.player"
    compileSdk = 34

    defaultConfig {
        applicationId = "hu.receptor.player"
        // minSdk == targetSdk == 30 is deliberate. See docs/decisions.md — there is no
        // Play Store in this deployment, so targeting 31+ only inherits exact-alarm gates,
        // FGS-launch-from-background restrictions and FGS type enforcement, all of which
        // are pure cost for a device-owner kiosk.
        minSdk = 30
        targetSdk = 30
        versionCode = 1
        versionName = "0.1.0-dev"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
        }
    }

    buildFeatures { buildConfig = true }

    lint {
        abortOnError = true
        warningsAsErrors = false
        // This app is sideloaded onto a device-owner kiosk fleet and is never published
        // to Google Play, so Play's minimum-target rule does not apply. Staying on 30 is
        // deliberate — see docs/decisions.md, D2.
        disable += "ExpiredTargetSdkVersion"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests { isIncludeAndroidResources = true } }
    sourceSets["main"].java.srcDirs("src/main/kotlin")
    sourceSets["debug"].java.srcDirs("src/debug/kotlin")
    sourceSets["test"].java.srcDirs("src/test/kotlin")
}

dependencies {
    implementation(project(":core:model"))
    implementation(project(":core:time"))
    implementation(project(":core:common"))
    implementation(project(":feature:sync"))
    implementation(project(":data:db"))
    implementation(project(":data:media"))
    implementation(project(":feature:playout"))

    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.android)
    implementation(libs.androidx.core)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.androidx.lifecycle.service)
    implementation(libs.androidx.lifecycle.runtime)

    implementation(libs.androidx.security.crypto)
    implementation(libs.androidx.work)
    implementation(libs.hilt.work)
    ksp(libs.hilt.work.compiler)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
}
