#!/bin/sh
# Builds dist/Dewdrop.apk with only Google's own tools: no Gradle and no libraries.
# Needs ANDROID_HOME and Java 17. To sign with your own key, set KEY_FILE, KEY_PASSWORD and KEY_ALIAS;
# without them a new test key is made. TEST=1 builds dist/Dewdrop-test.apk for test.mjs.
set -eu
out=../dist/Dewdrop${TEST:+-test}.apk
cd "$(dirname "$0")"
tools=$(ls -d "$ANDROID_HOME"/build-tools/3[4-9]* | sort -V | tail -1)
platform=$(ls -d "$ANDROID_HOME"/platforms/android-3[5-9] | sort -V | head -1)/android.jar
rm -rf build && mkdir -p build/res build/classes build/assets ../dist
cp -r res/. build/res/
mkdir -p build/res/drawable-nodpi
cp ../web/app/icons/512.png build/res/drawable-nodpi/icon_picture.png
cp -r ../web/app/. build/assets/
rm build/assets/sw.js build/assets/manifest.webmanifest

"$tools/aapt2" compile --dir build/res -o build/res.zip
"$tools/aapt2" link -o build/app.zip -I "$platform" --manifest AndroidManifest.xml -A build/assets \
  --min-sdk-version 26 --target-sdk-version 35 ${TEST:+--debug-mode} --version-code "${VERSION_CODE:-1}" --version-name "${VERSION_NAME:-0.1.0}" build/res.zip
javac -Xlint:all,-options,-deprecation,-classfile,-this-escape -Werror --release 11 -cp "$platform" -d build/classes src/app/dewdrop/*.java
"$tools/d8" --release --min-api 26 --lib "$platform" --output build $(find build/classes -name '*.class')
(cd build && zip -qj app.zip classes.dex)
"$tools/zipalign" -f -P 16 4 build/app.zip build/aligned.apk

if [ -z "${KEY_FILE:-}" ]; then
  KEY_FILE=build/test.keystore; KEY_PASSWORD=only-for-tests
  keytool -genkeypair -keystore $KEY_FILE -storepass $KEY_PASSWORD -alias dewdrop -keyalg RSA -keysize 2048 -validity 30 -dname CN=Dewdrop-Test >/dev/null 2>&1
fi
export KEY_PASSWORD
"$tools/apksigner" sign --ks "$KEY_FILE" ${KEY_ALIAS:+--ks-key-alias "$KEY_ALIAS"} --ks-pass env:KEY_PASSWORD --out $out build/aligned.apk
"$tools/apksigner" verify --verbose $out | head -4
ls -l $out
