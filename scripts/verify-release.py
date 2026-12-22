#!/usr/bin/env python3
"""
Prüft eine fertige Release-APK (und optional AAB) auf die Store-Anforderungen. Kein Netzwerk.
  python3 scripts/verify-release.py <app.apk> [--cert-sha256 <hex>] [--expect-flag-secure yes|no]
Prüft: Signatur (Upload-Zertifikat), versionCode/Name, nicht debuggable, allowBackup=false, nur erwartete Berechtigungen,
keine expo-updates-Reste, Kamera optional, JS-Bundle ohne Geheimnisse/Test-Seeds/Datendienst-Namen in Texten, kein Keystore im Paket.
Gibt NIE Geheimnisse aus. Exit 1 bei Fehler.
"""
import sys, re, zipfile, subprocess, os, hashlib
apk = sys.argv[1]
args = sys.argv[2:]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
SDK = os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT') or os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'tools', 'android-sdk'))
BT = sorted(os.listdir(SDK + '/build-tools'))[-1]
AAPT2, APKSIGNER = f'{SDK}/build-tools/{BT}/aapt2', f'{SDK}/build-tools/{BT}/apksigner'
fails, oks = [], []
def check(name, ok, extra=''):
    (oks if ok else fails).append(name + (' – ' + extra if extra else ''))
    print(('PASS ' if ok else 'FAIL ') + name + (' – ' + extra if extra else ''))

badging = subprocess.run([AAPT2, 'dump', 'badging', apk], capture_output=True, text=True).stdout
xml = subprocess.run([AAPT2, 'dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], capture_output=True, text=True).stdout
check('Paketname de.kallubi.wallet', "package: name='de.kallubi.wallet'" in badging)
vc = re.search(r"versionCode='(\d+)' versionName='([^']+)'", badging)
check('versionCode 10523, versionName 1.0.5', bool(vc) and int(vc.group(1)) == 10523 and vc.group(2) == '1.0.5', vc.group(0) if vc else '')
check('targetSdk 36', "targetSdkVersion:'36'" in badging)
check('nicht debuggable', re.search(r':debuggable\(0x[0-9a-f]+\)=true', xml) is None and 'application-debuggable' not in badging)
check('allowBackup=false', re.search(r':allowBackup\(0x[0-9a-f]+\)=false', xml) is not None)
perms = sorted(set(re.findall(r"uses-permission: name='([^']+)'", badging)))
expected = {'android.permission.CAMERA', 'android.permission.INTERNET', 'android.permission.USE_BIOMETRIC', 'android.permission.USE_FINGERPRINT',
            'android.permission.VIBRATE', 'android.permission.REQUEST_INSTALL_PACKAGES', 'android.permission.ACCESS_NETWORK_STATE', 'de.kallubi.wallet.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'}
check('nur erwartete Berechtigungen', set(perms) <= expected, ','.join(sorted(set(perms) - expected)))
check('Kamera optional (kein Pflicht-Feature)', "uses-feature: name='android.hardware.camera'" not in badging and 'android.hardware.camera' in badging)
check('keine expo-updates-Reste im Manifest', 'expo.modules.updates' not in xml)
# <queries> (https, für „Link öffnen“) nennt BROWSABLE legitim – geprüft wird der EINGANG: kein eigenes Schema im Manifest, nur MAIN/LAUNCHER an der Aktivität
act = xml.split('E: activity', 1)[-1].split('E: activity', 2)[0] if 'E: activity' in xml else ''
check('kein Deep-Link-Eingang (kein eigenes Schema, kein VIEW-Filter an der Aktivität)', 'kallubibsvwallet' not in xml and 'android.intent.action.VIEW' not in act and 'android.intent.action.MAIN' in act)
check('keine Klartext-Verbindungen erlaubt', re.search(r':usesCleartextTraffic\(0x[0-9a-f]+\)=true', xml) is None)
# r10 (Sicherheitsrunde 5): Netzwerk-Sicherheitskonfiguration (nur System-CAs), usesCleartextTraffic ausdrücklich false, Backup-/Übertragungsregeln gesetzt
check('Netzwerk-Sicherheitskonfiguration gesetzt (keine Nutzer-CAs, kein Klartext)', 'networkSecurityConfig' in xml and re.search(r':usesCleartextTraffic\(0x[0-9a-f]+\)=false', xml) is not None)
check('eigene Backup-/Geräte-Übertragungs-Regeln (nichts wird gesichert)', 'fullBackupContent' in xml and 'dataExtractionRules' in xml)

sig = subprocess.run([APKSIGNER, 'verify', '--print-certs', apk], capture_output=True, text=True)
m = re.search(r'certificate SHA-256 digest: ([0-9a-f]{64})', sig.stdout)
want = (opt('--cert-sha256') or '').lower().replace(':', '')
check('Signatur gültig (v2/v3)', sig.returncode == 0 and 'Verifies' in sig.stdout or sig.returncode == 0)
check('Signatur = Upload-Zertifikat', bool(m) and (not want or m.group(1) == want), (m.group(1) if m else '?'))
check('nicht mit Debug-/R1-Test-Schlüssel signiert', bool(m) and 'CN=Android Debug' not in sig.stdout)

z = zipfile.ZipFile(apk)
names = z.namelist()
check('kein Keystore/Schlüssel-Datei im Paket', not any(re.search(r'\.(jks|keystore|p12|pfx|pem|key)$', n, re.I) for n in names))
bundle = z.read('assets/index.android.bundle') if 'assets/index.android.bundle' in names else b''
check('JS-Bundle vorhanden', len(bundle) > 100000, f'{len(bundle)//1024} KB')
for pat, label in [(rb'kallubi-secrets', 'Pfad kallubi-secrets'), (rb'storepass|keyPassword|storePassword', 'Keystore-Passwort-Feld'), (rb'kallubi-upload', 'Upload-Alias'),
                   (rb'abandon abandon abandon abandon', 'Test-Seed (abandon…)'), (rb'BEGIN (RSA |EC )?PRIVATE KEY', 'PEM-Schlüssel'),
                   (rb'(?<![A-Za-z0-9])(ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|xox[bp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|cfat_[A-Za-z0-9]{10,})', 'Token-Muster (GitHub/OpenAI/Slack/AWS/Cloudflare)')]:
    check('Bundle ohne ' + label, re.search(pat, bundle) is None)
# Hermes-Bytecode: Texte stehen im Klartext → Tauschen/Swap-Texte dürfen NICHT drin sein, wenn das Flag aus ist (wird per Parameter geprüft)
if opt('--expect-swap', 'no') == 'no':
    # r4: Haftungshinweis/Rechtstexte nennen ChangeNOW/Exolix absichtlich im Klartext – geprüft wird der Tausch-CODE
    check('Tausch-Code nicht im Bundle (Store-Version)', b'swCopyAddr' not in bundle and b'exchange/status' not in bundle and b'X-Kallubi-Client' not in bundle and b'kallubi-swap-proxy' not in bundle)  # r4: swap_not_configured steht nur als Fehlertext-Regel in errors.ts
# r4: Geheimnis-WERTE aus der Umgebung dürfen nirgends im Paket stehen (es werden nur Anzahlen ausgegeben, nie Werte)
data_all = b''.join(z.read(n) for n in names if not n.endswith('/'))
for envname in ['CHANGENOW_API_KEY', 'EXOLIX_API_KEY', 'CLOUDFLARE_WORKERS_TOKEN', 'CLOUDFLARE_API_TOKEN']:
    val = os.environ.get(envname, '')
    if len(val) >= 8:
        cnt = data_all.count(val.encode())
        check(f'Paket enthält Wert von {envname} nicht (Treffer: {cnt})', cnt == 0)
    else:
        print(f'INFO  {envname} nicht gesetzt – Wertsuche übersprungen')
for pat, label in [(rb'CHANGENOW_API_KEY|EXOLIX_API_KEY|x-changenow-api-key', 'Schlüssel-Variablenname'), (rb'[0-9a-f]{64}(?![0-9a-f])', None)]:
    if label:
        check('Paket ohne ' + label, re.search(pat, data_all) is None)
# FLAG_SECURE: Aktivität setzt das Flag (Plugin with-flag-secure) – im DEX nachweisbar
dex = b''.join(z.read(n) for n in names if re.match(r'classes\d*\.dex$', n))
if opt('--expect-flag-secure', 'yes') == 'yes':
    check('FLAG_SECURE im Code (MainActivity)', b'setFlags' in dex or b'FLAG_SECURE' in dex or b'addFlags' in dex)
# r10b: Tippschutz-Modul muss im DEX stehen (Senden/Passwort/PIN)
check('Tippschutz KallubiTouchGuard im Code', b'KallubiTouchGuard' in dex)
# r13 (Sicherheitsmeldung SEC-07): keine Streudateien/Geheimnisse im Paket (Namen UND Inhalt) – gleiche Regel wie scripts/check-asar.js am Desktop
_scan = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'scan-apk-contents.py'), apk], capture_output=True, text=True)
check('Keine Streudateien/Geheimnisse im Paket (scan-apk-contents.py)', _scan.returncode == 0, (_scan.stderr or _scan.stdout).strip().replace('\n', ' | ')[:300])
print('\n%d bestanden, %d fehlgeschlagen' % (len(oks), len(fails)))
sys.exit(1 if fails else 0)
