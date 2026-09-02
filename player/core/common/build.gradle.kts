plugins {
    alias(libs.plugins.kotlin.jvm)
}

// Pure JVM by design. Everything here is an abstraction that lower layers depend on; the
// Android-backed implementations live in :app. That is what keeps :feature:* and :data:*
// unit-testable without Robolectric or mocked platform statics — which matters because
// `android.util.Log` throws in plain unit tests, and mocking it away would silently stub
// every other platform call too.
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
    api(libs.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.coroutines.test)
}
