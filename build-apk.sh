#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
SDK_DIR="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK_DIR/build-tools/35.0.0"
PLATFORM="$SDK_DIR/platforms/android-35/android.jar"

SRC_MAIN="$PROJECT_DIR/app/src/main"
BUILD_DIR="$PROJECT_DIR/build-local"
GEN_DIR="$BUILD_DIR/gen"
OBJ_DIR="$BUILD_DIR/obj"
DEX_DIR="$BUILD_DIR/dex"
RES_ZIP="$BUILD_DIR/res.zip"
UNALIGNED_APK="$BUILD_DIR/baseer-unaligned.apk"
ALIGNED_APK="$BUILD_DIR/baseer-aligned.apk"
OUT_APK="$PROJECT_DIR/baseer.apk"
KEYSTORE="$BUILD_DIR/baseer-debug.jks"

rm -rf "$BUILD_DIR"
mkdir -p "$GEN_DIR" "$OBJ_DIR" "$DEX_DIR"

echo "1/6 Compiling Android resources (aapt2 compile)..."
"$BT/aapt2" compile --dir "$SRC_MAIN/res" -o "$RES_ZIP"

echo "2/6 Linking resources, manifest, and assets (aapt2 link)..."
"$BT/aapt2" link \
  -o "$UNALIGNED_APK" \
  -I "$PLATFORM" \
  --manifest "$SRC_MAIN/AndroidManifest.xml" \
  -A "$SRC_MAIN/assets" \
  --min-sdk-version 24 \
  --target-sdk-version 35 \
  --version-code 1 \
  --version-name "1.0.0" \
  --java "$GEN_DIR" \
  --auto-add-overlay \
  "$RES_ZIP"

echo "3/6 Compiling Java sources (javac)..."
find "$GEN_DIR" "$SRC_MAIN/java" -name "*.java" > "$BUILD_DIR/sources.list"
javac --release 17 -encoding UTF-8 -classpath "$PLATFORM" -d "$OBJ_DIR" @"$BUILD_DIR/sources.list" || \
javac -source 17 -target 17 -encoding UTF-8 -classpath "$PLATFORM" -d "$OBJ_DIR" @"$BUILD_DIR/sources.list"

echo "4/6 Converting bytecode to DEX (d8)..."
"$BT/d8" --lib "$PLATFORM" --min-api 24 --output "$DEX_DIR" $(find "$OBJ_DIR" -name "*.class")

echo "5/6 Packaging classes.dex and aligning APK (zipalign)..."
python3 - << PY
import zipfile
with zipfile.ZipFile("$UNALIGNED_APK", "a", compression=zipfile.ZIP_DEFLATED) as z:
    z.write("$DEX_DIR/classes.dex", "classes.dex")
PY
"$BT/zipalign" -f -p 4 "$UNALIGNED_APK" "$ALIGNED_APK"

echo "6/6 Signing APK with debug keystore (apksigner)..."
keytool -genkeypair -v \
  -keystore "$KEYSTORE" \
  -storepass android \
  -keypass android \
  -alias baseer \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname "CN=Baseer, O=Baseer App, C=DZ" >/dev/null 2>&1

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --ks-key-alias baseer \
  --out "$OUT_APK" \
  "$ALIGNED_APK"

echo "Verifying APK signature and metadata..."
"$BT/apksigner" verify --print-certs "$OUT_APK"
"$BT/aapt2" dump badging "$OUT_APK" | head -n 12 || true
ls -lh "$OUT_APK"
echo "APK_BUILD_SUCCESS"
