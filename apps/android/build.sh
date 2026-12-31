#!/usr/bin/env bash
# Build a disposable test APK with just the JDK and the Android SDK.
set -euo pipefail
cd "$(dirname "$0")"
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" build
"$tools/aapt2" compile --dir res -o "$out/res.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -o "$out/app.apk" "$out/res.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -source 8 -target 8 -encoding UTF-8 \
    -bootclasspath "$tools/core-lambda-stubs.jar:$platform" -d "$out/classes" Console.java
"$tools/d8" --lib "$platform" --min-api 26 --output "$out" "$out"/classes/io/pighub/console/*.class
zip -qj "$out/app.apk" "$out/classes.dex"
"$tools/zipalign" -p 4 "$out/app.apk" "$out/aligned.apk"
keytool -genkeypair -keystore "$out/test.p12" -alias test -storepass android -keypass android \
    -keyalg RSA -keysize 2048 -validity 365 -dname "CN=PigHub Test"
apk=build/PigHub-test.apk
"$tools/apksigner" sign --ks "$out/test.p12" --ks-pass pass:android --out "$apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$apk"
sha256sum "$apk"
