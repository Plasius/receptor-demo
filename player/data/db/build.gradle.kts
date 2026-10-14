plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.ksp)
}

android {
    namespace = "hu.receptor.player.data.db"
    compileSdk = 34
    defaultConfig {
        minSdk = (project.findProperty("receptor.demoMinSdk") as String?)?.toInt() ?: 30
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    sourceSets["main"].java.srcDirs("src/main/kotlin")
    sourceSets["test"].java.srcDirs("src/test/kotlin")
    testOptions { unitTests { isIncludeAndroidResources = true } }
}

// Schemas are committed so migrations can be written and tested against real prior
// versions. Losing them would mean losing the ability to migrate a fleet in the field.
ksp { arg("room.schemaLocation", "$projectDir/schemas") }

dependencies {
    api(project(":core:model"))
    api(project(":data:media"))

    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.core)
    // api, not implementation: PlayerDatabase is a RoomDatabase and appears in this
    // module's public surface, so consumers need Room on their compile classpath.
    api(libs.room.runtime)
    implementation(libs.room.ktx)
    ksp(libs.room.compiler)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.room.testing)
}
