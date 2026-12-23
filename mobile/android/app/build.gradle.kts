import java.util.Base64
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Réglages passés à Flutter (`--dart-define`), pour que l'application et Android suivent les mêmes règles
val dartDefines = (project.findProperty("dart-defines") as String? ?: "").split(",").filter { it.isNotEmpty() }
    .map { String(Base64.getDecoder().decode(it)).split("=", limit = 2) }.associate { it[0] to it.getOrElse(1) { "" } }
val production = dartDefines["PRODUCTION"] == "true"

// Clé de signature de l'entreprise : android/key.properties, jamais dans Git (voir docs/DEPLOIEMENT.md, « L'application Android »)
val keyFile = rootProject.file("key.properties")
val key = Properties().apply { if (keyFile.exists()) keyFile.inputStream().use { load(it) } }
if (production) {
    require(dartDefines["API_URL"].orEmpty().startsWith("https://")) { "Production : API_URL doit commencer par https://" }
    require(keyFile.exists()) { "Production : clé de signature absente (mobile/android/key.properties)" }
}

android {
    namespace = "app.convoi.convoi_conducteur"
    compileSdk = maxOf(flutter.compileSdkVersion, 37) // exigé par permission_handler
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "app.convoi.convoi_conducteur"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        // En production, Android refuse toute connexion non chiffrée ; les versions d'essai parlent à un ordinateur du bureau, en http
        manifestPlaceholders["cleartext"] = (!production).toString()
    }

    signingConfigs {
        if (keyFile.exists()) {
            create("entreprise") {
                storeFile = file(key.getProperty("storeFile"))
                storePassword = key.getProperty("storePassword")
                keyAlias = key.getProperty("keyAlias")
                keyPassword = key.getProperty("keyPassword")
            }
        }
    }

    // Une extension apporte aussi des fichiers x86_64 (émulateur) : sans le moteur Flutter correspondant, l'application y planterait
    val platforms = project.findProperty("target-platform") as String? ?: ""
    if (platforms.isNotEmpty() && "x64" !in platforms) packaging { jniLibs { excludes += "lib/x86_64/**" } }

    buildTypes {
        release {
            // Version d'essai : clé de test, propre à ce poste
            signingConfig = signingConfigs.getByName(if (production) "entreprise" else "debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
