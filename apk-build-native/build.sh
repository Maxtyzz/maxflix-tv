#!/bin/bash
# Build do APK MaxFlix TV 1.1.1 (player nativo ExoPlayer).
# Reusa JDK/SDK locais de ../apk-build/tools e a MESMA chave de assinatura
# do 1.0.1 (instala por cima). Gradle baixa 1x pra ../apk-build/tools/gradle.
set -e
cd "$(dirname "$0")"
export JAVA_HOME=$PWD/../apk-build/tools/jdk
export ANDROID_HOME=$PWD/../apk-build/tools/sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
GRADLE_VERSION=8.14.3
GRADLE_HOME=$PWD/../apk-build/tools/gradle-$GRADLE_VERSION
if [ ! -x "$GRADLE_HOME/bin/gradle" ]; then
  echo "Baixando Gradle $GRADLE_VERSION (1x)..."
  curl -sL -o /tmp/gradle-$GRADLE_VERSION-bin.zip \
    https://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip
  (cd ../apk-build/tools && unzip -q -o /tmp/gradle-$GRADLE_VERSION-bin.zip)
fi
# Senha da chave: lida do arquivo guardado, nunca gravada no projeto.
MAXFLIX_KEY_PASS=$(grep '^senha:' ../apk-build/CHAVE-ASSINATURA.txt | cut -d' ' -f2)
export MAXFLIX_KEY_PASS
"$GRADLE_HOME/bin/gradle" --no-daemon assembleRelease
APK=app/build/outputs/apk/release/app-release.apk
mkdir -p ~/workspace/your_files
cp "$APK" ~/workspace/your_files/MaxFlix-TV-1.1.1.apk
BT=$ANDROID_HOME/build-tools/34.0.0
$JAVA_HOME/bin/java -jar $BT/lib/apksigner.jar verify --verbose ~/workspace/your_files/MaxFlix-TV-1.1.1.apk | head -8
$BT/aapt2 dump badging ~/workspace/your_files/MaxFlix-TV-1.1.1.apk | head -6
sha256sum ~/workspace/your_files/MaxFlix-TV-1.1.1.apk
ls -lh ~/workspace/your_files/MaxFlix-TV-1.1.1.apk
