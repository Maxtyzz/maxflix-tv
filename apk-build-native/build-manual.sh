#!/bin/bash
# Build manual do APK 1.2.3 (player nativo) sem Gradle: aapt2 + javac + d8,
# igual ao build do 1.0.1. Dependencias Media3 resolvidas por resolve_deps.py
# direto do Maven (google + central) pra manual-deps/.
set -e
cd "$(dirname "$0")"
export JAVA_HOME=$PWD/../apk-build/tools/jdk
# 35.0.0: o d8 do 34 quebra (NPE) com os JARs atuais do Media3/kotlin.
BT=$PWD/../apk-build/tools/sdk/build-tools/35.0.0
if [ ! -f "$BT/lib/d8.jar" ]; then
  echo "Baixando build-tools 35.0.0 (1x)..."
  curl -sL -o /tmp/bt35.zip https://dl.google.com/android/repository/build-tools_r35_linux.zip
  mkdir -p "$BT" /tmp/bt35 && unzip -q -o /tmp/bt35.zip -d /tmp/bt35
  cp -r /tmp/bt35/android-15/* "$BT"/ && rm -rf /tmp/bt35 /tmp/bt35.zip
fi
AJAR=$PWD/../apk-build/tools/sdk/platforms/android-34/android.jar
MEDIA3=1.11.2

if [ ! -f manual-deps/deps.txt ]; then
  python3 resolve_deps.py manual-deps \
    androidx.media3:media3-exoplayer:$MEDIA3 \
    androidx.media3:media3-exoplayer-hls:$MEDIA3 \
    androidx.media3:media3-ui:$MEDIA3
fi

rm -rf out && mkdir -p out/classes out/dex out/compiled out/gen out/libs out/jni
CP="$AJAR"
EXTRA_PKGS=""
RES_ZIPS=""
# Extrai AARs (classes.jar sem R.class, res/, jni/) e junta JARs no classpath.
while read -r dep; do
  [ -z "$dep" ] && continue
  name=$(basename "$dep")
  case "$name" in
    *.aar)
      dir=out/libs/${name%.aar}
      mkdir -p "$dir"
      (cd "$dir" && unzip -q -o "$OLDPWD/$dep" 2>/dev/null || unzip -q -o "$dep")
      if [ -f "$dir/classes.jar" ]; then
        # R.class da lib sai: quem manda e o R.java gerado pelo aapt2 link.
        zip -q -d "$dir/classes.jar" '*/R.class' '*/R$*.class' 2>/dev/null || true
        CP="$CP:$PWD/$dir/classes.jar"
      fi
      for extra in "$dir"/libs/*.jar; do
        [ -f "$extra" ] && CP="$CP:$PWD/$extra"
      done
      if [ -d "$dir/res" ] && [ -n "$(find "$dir/res" -type f | head -1)" ]; then
        $BT/aapt2 compile --dir "$dir/res" -o "out/compiled/${name%.aar}.zip"
        RES_ZIPS="$RES_ZIPS out/compiled/${name%.aar}.zip"
      fi
      if [ -f "$dir/AndroidManifest.xml" ]; then
        pkg=$(grep -o 'package="[^"]*"' "$dir/AndroidManifest.xml" | head -1 | cut -d'"' -f2)
        [ -n "$pkg" ] && EXTRA_PKGS="${EXTRA_PKGS:+$EXTRA_PKGS:}$pkg"
      fi
      if [ -d "$dir/jni" ]; then cp -r "$dir/jni/"* out/jni/ 2>/dev/null || true; fi
      ;;
    *.jar)
      CP="$CP:$PWD/$dep"
      ;;
  esac
done < manual-deps/deps.txt

# Recursos do app + link (gera R.java do app e das libs)
$BT/aapt2 compile --dir app/src/main/res -o out/compiled/app.zip
$BT/aapt2 link -o out/unsigned.apk -I "$AJAR" \
  --manifest app/src/main/AndroidManifest.xml \
  --min-sdk-version 24 --target-sdk-version 34 \
  --auto-add-overlay \
  --extra-packages "$EXTRA_PKGS" \
  --java out/gen \
  out/compiled/app.zip $RES_ZIPS

# Java -> classes (app + R gerados)
find app/src/main/java out/gen -name '*.java' > out/sources.txt
set -o pipefail
# Sem -bootclasspath: lambda precisa do LambdaMetafactory do JDK pra compilar;
# o d8 faz o desugar pro Android depois.
$JAVA_HOME/bin/javac -encoding UTF-8 -source 8 -target 8 \
  -cp "$CP" -d out/classes @out/sources.txt 2>&1 | grep -v 'warning' || true
test -f out/classes/br/com/maxflix/tv/PlayerActivity.class

# Dex: app + todas as dependencias (multidex automatico do d8).
# Copias limpas sem module-info/multi-release: o d8 do build-tools 34
# quebra (NPE) com essas entradas dos JARs novos (guava/kotlin).
mkdir -p out/jars-clean
DEX_INPUTS="$(find out/classes -name '*.class')"
while read -r dep; do
  [ -z "$dep" ] && continue
  name=$(basename "$dep")
  case "$name" in
    *.aar) src="out/libs/${name%.aar}/classes.jar"; clean="out/jars-clean/${name%.aar}-classes.jar" ;;
    *.jar) src="$dep"; clean="out/jars-clean/$name" ;;
  esac
  cp "$src" "$clean"
  zip -q -d "$clean" 'module-info.class' 'META-INF/versions/*' \
    'META-INF/*.SF' 'META-INF/*.DSA' 'META-INF/*.RSA' 2>/dev/null || true
  DEX_INPUTS="$DEX_INPUTS $clean"
done < manual-deps/deps.txt
$JAVA_HOME/bin/java -Xmx768m -cp $BT/lib/d8.jar com.android.tools.r8.D8 \
  --release --min-api 24 --lib "$AJAR" --output out/dex $DEX_INPUTS

cd out && zip -q unsigned.apk -j dex/classes*.dex && cd ..
if [ -n "$(find out/jni -name '*.so' | head -1)" ]; then
  mkdir -p out/lib && cp -r out/jni/* out/lib/
  (cd out && zip -q -r unsigned.apk lib)
fi
$BT/zipalign -f -p 4 out/unsigned.apk out/aligned.apk

# Assina com a MESMA chave do 1.0.1 (instala por cima, mantem login).
PASS=$(grep '^senha:' ../apk-build/CHAVE-ASSINATURA.txt | cut -d' ' -f2)
mkdir -p ~/workspace/your_files
$JAVA_HOME/bin/java -jar $BT/lib/apksigner.jar sign \
  --ks ../apk-build/maxflix-release.keystore --ks-key-alias maxflix \
  --ks-pass pass:$PASS --key-pass pass:$PASS \
  --out ~/workspace/your_files/MaxFlix-TV-1.2.3.apk out/aligned.apk
$JAVA_HOME/bin/java -jar $BT/lib/apksigner.jar verify --verbose ~/workspace/your_files/MaxFlix-TV-1.2.3.apk | head -8
$BT/aapt2 dump badging ~/workspace/your_files/MaxFlix-TV-1.2.3.apk | head -6
sha256sum ~/workspace/your_files/MaxFlix-TV-1.2.3.apk
ls -lh ~/workspace/your_files/MaxFlix-TV-1.2.3.apk
