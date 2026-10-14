plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "hu.receptor.player.feature.update"
    compileSdk = 34
    defaultConfig { minSdk = (project.findProperty("receptor.demoMinSdk") as String?)?.toInt() ?: 30 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    sourceSets["main"].java.srcDirs("src/main/kotlin")
    sourceSets["test"].java.srcDirs("src/test/kotlin")
}

// Pure logic: nothing here touches the Android package manager. The platform installer lives
// in :app behind ApkInstaller, so everything that decides *whether* to install runs on the JVM.
dependencies {
    api(project(":core:model"))
    api(project(":core:time"))
    api(project(":core:common"))
    api(libs.okhttp)

    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.core)
    implementation(libs.serialization.json)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
