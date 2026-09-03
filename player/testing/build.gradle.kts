plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

// Pure JVM on purpose. Tests that drive this fake run in milliseconds; putting it behind
// Robolectric would make a simulated-month bandwidth test unaffordable, and that test is
// the build gate on the app's single most important requirement.
//
// It deliberately does NOT depend on :data:network. The fake emits handcrafted JSON rather
// than reusing production DTOs — if both sides shared a serializer, a bug in it would be
// invisible to every test that used the fake.
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    api(project(":core:time"))
    api(project(":core:common"))
    api(project(":data:media"))
    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.core)
    api(libs.okhttp.mockwebserver)
    implementation(libs.okhttp)
    implementation(libs.serialization.json)

    // The fake is depended on by every other module's tests, so it verifies itself.
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.okhttp)
}
