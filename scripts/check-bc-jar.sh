#!/bin/bash
# Prüft, dass das in Gradle geladene Bouncy-Castle-JAR genau das feste, geprüfte ist (SHA-256 aus security/BC-JAR.sha256).
# 1.84 (Karl-OK 3.12.2026): SHA-1 2d5651789941d2f8ae9b8771f23356de6b61e96b und SHA-256 = Maven Central;
# PGP-Signatur gültig, Schlüssel 7B12 1B76 A7ED 6CE6 E60A D517 84E9 13A8 E3A7 48C0 („Legion of the Bouncy Castle … Maven Repository Artifact Signer“).
set -e
cd "$(dirname "$0")/.."
V=1.84
want=$(cut -d' ' -f1 security/BC-JAR.sha256)
grep -q "bcprov-jdk18on-$V.jar" security/BC-JAR.sha256 || { echo "Prüfsummen-Datei passt nicht zu $V"; exit 1; }
grep -q "org.bouncycastle:bcprov-jdk18on:$V'" modules/kallubi-kdf/android/build.gradle || { echo "BC-Version nicht fest auf $V"; exit 1; }
jars=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.bouncycastle/bcprov-jdk18on/$V" -name "bcprov-jdk18on-$V.jar")
[ -n "$jars" ] || { echo "BC-JAR nicht im Gradle-Cache"; exit 1; }
for j in $jars; do got=$(sha256sum "$j" | cut -d' ' -f1); [ "$got" = "$want" ] || { echo "BC-JAR Prüfsumme FALSCH: $j"; exit 1; }; done
# keine andere BC-Version darf im Bau landen
other=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.bouncycastle" -name '*.jar' 2>/dev/null | grep -v "/$V/" | grep -v "bcprov-jdk18on-$V" || true)
[ -n "$other" ] && echo "Hinweis: weitere BC-JARs im Gradle-Cache (alte Bauten): $(echo $other | wc -w)"
echo "BC-JAR OK ($V, $want)"
