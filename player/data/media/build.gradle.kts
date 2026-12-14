plugins {
    alias(libs.plugins.kotlin.jvm)
}

// Pure JVM, deliberately. Nothing here needs Android: OkHttp, java.io and MessageDigest
// are all JVM, and the storage root arrives as an injected File.
//
// That matters for one specific reason. The requirement this module exists to guarantee —
// never re-download a creative already held — is guarded by a simulated-month test that
// gates the build. Under Robolectric that test would be too slow to run on every commit,
// and a guard nobody runs is not a guard.
//
// The Room-backed MediaIndex adapter lives in :data:db; this module defines only the port.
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
    api(project(":core:model"))
    api(project(":core:common"))
    api(project(":core:time"))
    implementation(libs.kotlin.stdlib)
    implementation(libs.coroutines.core)
    // OkHttp directly, NOT :data:network. The authenticated client is injected from :app,
    // so this module carries no Retrofit interface that could grow a media endpoint.
    api(libs.okhttp)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.coroutines.test)
    testImplementation(project(":testing"))
}
