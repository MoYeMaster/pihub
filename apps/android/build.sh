#!/usr/bin/env bash
# Build a disposable test APK with just the JDK and the Android SDK.
set -euo pipefail
cd "$(dirname "$0")"
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" build
# ZXing Core is Apache-2.0 and runs locally; no Android SDK framework beyond Camera/WebView.
decoder="$out/zxing-core.jar"
curl -fsSL --retry 3 https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar -o "$decoder"
echo "8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82  $decoder" | sha256sum -c
# Validate scanned URLs on the JDK before building Android bytecode.
java -m jdk.compiler/com.sun.tools.javac.Main -classpath "$decoder" -d "$out/classes" PairingLink.java PairingLinkTest.java
java -cp "$out/classes:$decoder" io.pighub.console.PairingLinkTest
rm "$out/classes/io/pighub/console/PairingLinkTest.class"
"$tools/aapt2" compile --dir res -o "$out/res.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -o "$out/app.apk" "$out/res.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -source 8 -target 8 -encoding UTF-8 \
    -bootclasspath "$tools/core-lambda-stubs.jar:$platform" -classpath "$decoder" -d "$out/classes" Console.java PairingScanner.java PairingLink.java
"$tools/d8" --lib "$platform" --min-api 26 --output "$out" "$out"/classes/io/pighub/console/*.class "$decoder"
zip -qj "$out/app.apk" "$out/classes.dex"
# Preserve the decoder license in the APK when distributed.
cp ZXing-LICENSE.txt ZXing-NOTICE.txt "$out/"
(cd "$out" && zip -q app.apk ZXing-LICENSE.txt ZXing-NOTICE.txt)
"$tools/zipalign" -p 4 "$out/app.apk" "$out/aligned.apk"
keytool -genkeypair -keystore "$out/test.p12" -alias test -storepass android -keypass android \
    -keyalg RSA -keysize 2048 -validity 365 -dname "CN=PigHub Test"
apk=build/PigHub-test.apk
"$tools/apksigner" sign --ks "$out/test.p12" --ks-pass pass:android --out "$apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$apk"
sha256sum "$apk"
