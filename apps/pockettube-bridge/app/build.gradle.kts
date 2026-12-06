plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "fun.cheatlab.pockettube"
    compileSdk = 35

    defaultConfig {
        applicationId = "fun.cheatlab.pockettube"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}
