#!/bin/bash
# r4: Signiertes Update-Manifest bauen (und NUR mit --upload hochladen).
#   scripts/publish-update.sh --apk out/kallubi-1.0.6-arm64-v8a.apk --version-code 10600 --version-name 1.0.6 \
#       --notes-de "…" --notes-en "…" [--installed 10503] [--swap] [--upload]
# Standard = Trockenlauf: baut out/update/latest.json + latest.json.sig, prüft sie mit der App-Logik (verify-manifest.js).
# Der private Schlüssel bleibt außerhalb des Repos (KALLUBI_UPDATE_KEY, Standard ../../kallubi-keys, chmod 600), wird nie gedruckt oder kopiert.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=${KALLUBI_UPDATE_KEY:-../../kallubi-keys/update-signing-ed25519.pem}
ACC=${KALLUBI_CF_ACCOUNT_ID:-}; BUCKET=${KALLUBI_R2_BUCKET:-kallubi-wallet}  # Konto-ID nur aus der Umgebung (nicht im Repo)
BASE=${KALLUBI_UPDATE_BASE:-https://updates.kallubi-bsv-explorer.de}  # Karl-OK B4: gleiche Adresse wie src/config/update.ts
APK=""; VC=""; VN=""; DE=""; EN=""; INSTALLED=0; UPLOAD=0; SWAP=no
while [ $# -gt 0 ]; do case "$1" in
  --apk) APK="$2"; shift 2;; --version-code) VC="$2"; shift 2;; --version-name) VN="$2"; shift 2;;
  --notes-de) DE="$2"; shift 2;; --notes-en) EN="$2"; shift 2;; --installed) INSTALLED="$2"; shift 2;;
  --swap) SWAP=yes; shift;; --upload) UPLOAD=1; shift;; *) echo "unbekannte Option $1" >&2; exit 2;; esac; done
[ -f "$APK" ] && [ -n "$VC" ] && [ -n "$VN" ] && [ -n "$DE" ] && [ -n "$EN" ] || { echo "Pflicht: --apk --version-code --version-name --notes-de --notes-en" >&2; exit 2; }
[ -f "$KEY" ] || { echo "Signaturschlüssel fehlt: $KEY" >&2; exit 2; }
[ "$(stat -c %a "$KEY")" = "600" ] || { echo "Schlüsseldatei muss chmod 600 sein" >&2; exit 2; }
# Sicherheitsnetz: die APK muss zum angegebenen versionCode/-name passen und mit dem Upload-Zertifikat signiert sein
source "${KALLUBI_TOOLS_ENV:-../../tools/env.sh}" >/dev/null 2>&1 || true
python3 scripts/verify-release.py "$APK" --expect-swap "$SWAP" --cert-sha256 84c20351bcb594a5e8a1dbd88fca9e047c411aed1d355a879b3aa1aa9ce64194 | grep -q "FAIL" && { echo "verify-release.py meldet FAIL – Abbruch" >&2; exit 1; } || true
SHA=$(sha256sum "$APK" | cut -d' ' -f1); SIZE=$(stat -c %s "$APK")
RND=$(openssl rand -hex 32); NAME=$(basename "$APK")
OUT=out/update; mkdir -p "$OUT"
APKKEY="update/android/$RND/$NAME"
NODE_VC="$VC" NODE_VN="$VN" NODE_DE="$DE" NODE_EN="$EN" NODE_SHA="$SHA" NODE_SIZE="$SIZE" NODE_URL="$BASE/$APKKEY" node -e '
const e=process.env; const m={package:"de.kallubi.wallet",versionCode:Number(e.NODE_VC),versionName:e.NODE_VN,apkUrl:e.NODE_URL,sha256:e.NODE_SHA,size:Number(e.NODE_SIZE),issuedAt:new Date().toISOString().replace(/\.\d+Z$/,"Z"),notes:{de:e.NODE_DE,en:e.NODE_EN}};
require("fs").writeFileSync("out/update/latest.json", JSON.stringify(m,null,2)+"\n");'
# Ed25519 über die rohen Bytes von latest.json (detached, Base64)
openssl pkeyutl -sign -rawin -inkey "$KEY" -in "$OUT/latest.json" | base64 -w0 > "$OUT/latest.json.sig"
node scripts/verify-manifest.js "$OUT/latest.json" "$OUT/latest.json.sig" "$APK" "$INSTALLED"
echo "Manifest: $OUT/latest.json  Signatur: $OUT/latest.json.sig  APK-Ziel: $APKKEY"
if [ "$UPLOAD" != "1" ]; then echo "TROCKENLAUF – nichts hochgeladen (zum Hochladen --upload, nur nach Freigabe durch den Maintainer)."; exit 0; fi
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN fehlt}"
: "${ACC:?KALLUBI_CF_ACCOUNT_ID fehlt}"
put() { # key file type
  curl -fsS -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/r2/buckets/$BUCKET/objects/$1" \
    -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: $3" --data-binary "@$2" >/dev/null; }
# Reihenfolge: erst APK (neuer Zufallspfad, überschreibt nichts), dann Signatur-Datei, zuletzt das Manifest (damit nie ein Manifest auf eine fehlende APK zeigt)
put "$APKKEY" "$APK" application/vnd.android.package-archive
GOT=$(curl -fsS "$BASE/$APKKEY" | sha256sum | cut -d' ' -f1); [ "$GOT" = "$SHA" ] || { echo "APK-Prüfsumme nach Upload stimmt nicht – Manifest NICHT veröffentlicht" >&2; exit 1; }
put update/android/latest.json.sig "$OUT/latest.json.sig" text/plain
put update/android/latest.json "$OUT/latest.json" application/json
echo "Veröffentlicht: $BASE/update/android/latest.json"
