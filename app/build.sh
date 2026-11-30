#!/bin/bash
# 萤光壳 · 手工出包（不用 Gradle、不用官方 SDK 的 x86 工具）
# 依赖：javac(17) + Debian 的 android-sdk-build-tools + r8.jar
set -e

ROOT=$(cd "$(dirname "$0")" && pwd)
OUT="$ROOT/build"
SDK=/usr/lib/android-sdk

AAPT=$(ls "$SDK"/build-tools/*/aapt 2>/dev/null | head -1)
APKSIGNER=$(ls "$SDK"/build-tools/*/apksigner 2>/dev/null | head -1)
ZIPALIGN=$(ls "$SDK"/build-tools/*/zipalign 2>/dev/null | head -1)
ANDROID_JAR=$(ls "$SDK"/platforms/android-*/android.jar 2>/dev/null | head -1)
R8="$ROOT/tools/r8.jar"

for f in "$AAPT" "$APKSIGNER" "$ZIPALIGN" "$ANDROID_JAR" "$R8"; do
  [ -n "$f" ] && [ -e "$f" ] || { echo "缺东西: ${f:-（空）}"; exit 1; }
done

echo "aapt      : $AAPT"
echo "android.jar: $ANDROID_JAR"
echo "r8.jar    : $R8"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex"

rm -rf "$OUT/gen"
mkdir -p "$OUT/gen"

echo "--- 1/5 打资源（顺便生成 R.java） ---"
"$AAPT" package -f -M "$ROOT/AndroidManifest.xml" \
  -S "$ROOT/res" -A "$ROOT/assets" \
  -I "$ANDROID_JAR" -J "$OUT/gen" -F "$OUT/base.apk"

echo "--- 2/5 编 Java ---"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$ANDROID_JAR" \
  -d "$OUT/classes" \
  $(find "$ROOT/src" "$OUT/gen" -name '*.java') 2>&1 | grep -v "^警告\|^warning" || true

echo "--- 3/5 class → dex ---"
java -cp "$R8" com.android.tools.r8.D8 \
  --min-api 21 --lib "$ANDROID_JAR" \
  --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

echo "--- 4/5 塞 dex ---"
(cd "$OUT/dex" && "$AAPT" add "$OUT/base.apk" classes.dex >/dev/null)

echo "--- 5/5 对齐 + 签名 ---"
"$ZIPALIGN" -f 4 "$OUT/base.apk" "$OUT/aligned.apk"

if [ ! -f "$ROOT/keystore.jks" ]; then
  echo "（第一次，生成签名密钥）"
  keytool -genkeypair -keystore "$ROOT/keystore.jks" -alias yg \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass yingguang -keypass yingguang \
    -dname "CN=Yingguang, OU=YG, O=YG, L=CN, ST=CN, C=CN" >/dev/null 2>&1
fi

"$APKSIGNER" sign --ks "$ROOT/keystore.jks" \
  --ks-pass pass:yingguang --key-pass pass:yingguang \
  --out "$ROOT/yingguang.apk" "$OUT/aligned.apk"

echo
echo "出包了：$ROOT/yingguang.apk"
ls -lh "$ROOT/yingguang.apk"
