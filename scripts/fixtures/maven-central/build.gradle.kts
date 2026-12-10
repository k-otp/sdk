plugins { java }
repositories {
    providers.gradleProperty("sdkRepository").orNull?.let { staged ->
        exclusiveContent {
            forRepository { maven { url = uri(staged) } }
            filter { includeModule("dev.k-otp", "kotp-sdk") }
        }
    }
    mavenCentral()
}
dependencies {
    implementation("dev.k-otp:kotp-sdk:${providers.gradleProperty("sdkVersion").get()}")
}
tasks.register<JavaExec>("verifySdk") {
    dependsOn("classes")
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("Consumer")
}
