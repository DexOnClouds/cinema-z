# Keep UniFFI generated bindings and JNA native interop
-keep class com.cinemaz.app.core.** { *; }
-keep interface com.cinemaz.app.core.** { *; }

-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-dontwarn com.sun.jna.**
-dontwarn java.awt.**
