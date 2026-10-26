plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

// Android only replaces an app with a higher versionCode, and the self-updater (D40) depends on
// every build being installable over the last one. The commit count only rises on main;
// -PversionCode overrides it for a CI build number or a hand-built test release.
val gitCommitCount: Int = providers.exec {
    commandLine("git", "rev-list", "--count", "HEAD")
    isIgnoreExitValue = true
}.standardOutput.asText.get().trim().toIntOrNull() ?: 1
val appVersionCode: Int = (project.findProperty("versionCode") as String?)?.toInt() ?: gitCommitCount

// Where builds look for updates (D40): Receptor's own host, which every unit already trusts and
// reaches. Baked in at build time rather than provisioned, so nothing can repoint a unit's update
// source from outside.
//
// Release builds always have it: a fleet build without an update source could never be updated
// again without a site visit. Debug builds have none unless one is passed — they are debug-signed,
// so they could never install a release build anyway, only fail at it three times.
val releaseUpdateManifestUrl = "https://receptor.example.com/player-updates/manifest.json"
// Video on the SurfaceView's hardware layer by default: on the shipping RK3566 units it plays
// portrait 4K, honours rotation flags and is visible to screenshots, at no GPU cost (D50).
// -Preceptor.videoTextureView=true routes video through a TextureView (GPU) instead — needed
// only on chips whose hardware layer screenshots cannot see, like the Amlogic demo panel.
val videoTextureView: Boolean = project.findProperty("receptor.videoTextureView") == "true"
val updateManifestUrlOverride: String? = project.findProperty("receptor.updateManifestUrl") as String?

android {
    namespace = "hu.receptor.player"
    compileSdk = 34

    defaultConfig {
        applicationId = "hu.receptor.player"
        // minSdk == targetSdk == 30 is deliberate. See docs/decisions.md — there is no
        // Play Store in this deployment, so targeting 31+ only inherits exact-alarm gates,
        // FGS-launch-from-background restrictions and FGS type enforcement, all of which
        // are pure cost for a device-owner kiosk.
        // 30 for everything that ships. -Preceptor.demoMinSdk=28 makes a rehearsal build for
        // the supplier's Android 9 demo panel; release tasks refuse to run with it set.
        minSdk = (project.findProperty("receptor.demoMinSdk") as String?)?.toInt() ?: 30
        targetSdk = 30
        versionCode = appVersionCode
        versionName = "0.2.$appVersionCode"
    }

    signingConfigs {
        // The release key never lives in the repository: set these in
        // ~/.gradle/gradle.properties on the machine that builds releases. Every future build
        // must be signed with the same key — Android refuses to replace an app signed by
        // another, and a device-owner app cannot be uninstalled, so losing this key means a
        // factory reset per screen.
        val storeFilePath = project.findProperty("receptor.signing.storeFile") as String?
        if (storeFilePath != null) {
            create("release") {
                storeFile = file(storeFilePath)
                storePassword = project.findProperty("receptor.signing.storePassword") as String?
                keyAlias = project.findProperty("receptor.signing.keyAlias") as String?
                keyPassword = project.findProperty("receptor.signing.keyPassword") as String?
                // v3 carries a key-rotation lineage: if this key ever has to be replaced, a
                // build signed with the new key and a lineage from the old one still updates
                // every unit in place. Costs nothing now; impossible to retrofit onto v2-only
                // installs without the old key, which we would still need anyway.
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = signingConfigs.findByName("release")
            buildConfigField(
                "String", "UPDATE_MANIFEST_URL",
                "\"${updateManifestUrlOverride ?: releaseUpdateManifestUrl}\"",
            )
            buildConfigField("boolean", "VIDEO_TEXTURE_VIEW", "$videoTextureView")
        }
        debug {
            buildConfigField("String", "UPDATE_MANIFEST_URL", "\"${updateManifestUrlOverride ?: ""}\"")
            buildConfigField("boolean", "VIDEO_TEXTURE_VIEW", "$videoTextureView")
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
    implementation(project(":feature:update"))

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

// A demo build exists to rehearse provisioning on the supplier's Android 9 panel. It must
// never become a release: the fleet runs Android 11+, and D2 records why 30 is the floor.
if (project.findProperty("receptor.demoMinSdk") != null) {
    tasks.matching { it.name.contains("Release") }.configureEach {
        doFirst { throw GradleException("receptor.demoMinSdk is for rehearsal builds only; refusing a release build") }
    }
}
