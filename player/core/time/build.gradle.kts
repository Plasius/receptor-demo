plugins {
    alias(libs.plugins.kotlin.jvm)
}

// Deliberately a pure-JVM module, not an Android library. Everything here is the contract
// and the pure logic; the two Android-backed implementations live in :core:common. That
// split is what lets :testing stay pure JVM and run 72 simulated hours in milliseconds
// instead of under Robolectric.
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
    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.coroutines.test)
}
