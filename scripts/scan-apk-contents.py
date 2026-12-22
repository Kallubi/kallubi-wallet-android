#!/usr/bin/env python3
"""
Stray-file scan of a finished APK (wallet or signer). No network. Never prints file contents, only paths and rule names.
  python3 scripts/scan-apk-contents.py <app.apk>      → exit 1 on any finding
Same idea as the desktop `scripts/check-asar.js` (SEC-07 of the security review): the build must not carry anything that is not
meant to ship. Checks, each on its own:
  1. names: *.enc*, *seed*, wallet*.json, .env*, key/keystore files, *.bak*, dev scripts (*.mjs, *.sh, *.py, step*, apply-sweep*,
     test-core*), source maps, tests/docs/scripts folders, package.json/README, TypeScript sources
  2. content (every small text-like file, and the JS bundle as bytes): encrypted wallet blob (salt+iv+tag+data JSON under any name),
     PEM private key, extended private key (xprv), WIF-looking string in a file that is not the JS bundle/dex
Also importable: scan(path) -> list of (path, rule).
"""
import re
import sys
import zipfile

NAME_RULES = [
    (r'\.enc(\.|$)', 'encrypted wallet file (*.enc*)'),
    (r'seed', 'name contains "seed"'),
    (r'(^|/)wallet[^/]*\.json', 'wallet*.json'),
    (r'(^|/)\.env(\.|$)', '.env'),
    (r'\.(pem|key|p12|pfx|jks|keystore|ppk|wif|mnemonic|asc|gpg)$', 'key/keystore file'),
    (r'(^|/)(id_rsa|id_ed25519)', 'ssh key'),
    (r'\.bak([-._][^/]*)?$', 'backup copy (*.bak*)'),
    (r'\.(mjs|sh|py|bat|ps1|orig|rej|swp|log)$', 'developer script / leftover'),
    (r'(^|/)(step\d|test-core|apply-sweep|testnet-wallet|timelocks|wallets-index)', 'developer script / test data'),
    (r'\.(map)$', 'source map'),
    (r'\.(ts|tsx)$', 'TypeScript source'),
    (r'(^|/)(tests?|__tests__|docs?|scripts|screens[^/]*)/', 'folder that does not belong in a package'),
    (r'(^|/)(package(-lock)?\.json|README[^/]*)$', 'project file'),
]
# genuine third-party notices that ship legitimately
NAME_ALLOW = re.compile(r'^META-INF/(NOTICE|LICENSE|DEPENDENCIES)(\.md|\.txt)?$')
WIF_RE = re.compile(rb'(?<![1-9A-HJ-NP-Za-km-z])[5KLc][1-9A-HJ-NP-Za-km-z]{50,51}(?![1-9A-HJ-NP-Za-km-z])')
PEM_RE = re.compile(rb'-----BEGIN [A-Z ]*PRIVATE KEY-----')
XPRV_RE = re.compile(rb'xprv[1-9A-HJ-NP-Za-km-z]{100,}')
TEXT_EXT = re.compile(r'\.(json|txt|xml|html|js|css|properties|yml|yaml|md|cfg|ini)$', re.I)
MAX_FILE = 4 * 1024 * 1024


def is_blob(b):
    t = b.strip()
    if not t.startswith(b'{') or len(t) > 200000:
        return False
    try:
        import json
        o = json.loads(t)
        return isinstance(o, dict) and all(k in o for k in ('salt', 'iv', 'tag', 'data'))
    except Exception:
        return False


def scan(apk):
    out = []
    z = zipfile.ZipFile(apk)
    for n in z.namelist():
        if n.endswith('/') or NAME_ALLOW.match(n):
            continue
        # 'seed' in a native-library or dex name would be a false alarm only if a library is called so; none today -> fail loudly, allow-list by hand
        for pat, label in NAME_RULES:
            if re.search(pat, n, re.I):
                out.append((n, 'name: ' + label))
    for info in z.infolist():
        n = info.filename
        if n.endswith('/') or info.file_size > MAX_FILE or NAME_ALLOW.match(n):
            continue
        is_bundle = n == 'assets/index.android.bundle' or re.match(r'classes\d*\.dex$', n) or n.endswith('.so')
        if not (TEXT_EXT.search(n) or info.file_size < 100000 or is_bundle):
            continue
        b = z.read(n)
        if not is_bundle and is_blob(b):
            out.append((n, 'content: encrypted wallet blob (salt/iv/tag/data)'))
        if PEM_RE.search(b):
            out.append((n, 'content: private PEM key'))
        if XPRV_RE.search(b):
            out.append((n, 'content: extended private key (xprv)'))
        if not is_bundle and TEXT_EXT.search(n) and WIF_RE.search(b):
            out.append((n, 'content: looks like a WIF key'))
    return out


if __name__ == '__main__':
    if len(sys.argv) != 2:
        print('usage: scan-apk-contents.py <app.apk>', file=sys.stderr)
        sys.exit(2)
    try:
        res = scan(sys.argv[1])
        total = len(zipfile.ZipFile(sys.argv[1]).namelist())
    except Exception as e:
        print('ERROR: ' + str(e), file=sys.stderr)
        sys.exit(1)
    if res:
        print('FAIL: %d finding(s) in %s' % (len(res), sys.argv[1]), file=sys.stderr)
        for n, r in res:
            print('  %s  <-  %s' % (n, r), file=sys.stderr)
        sys.exit(1)
    print('OK: %s - %d entries, no stray files, no secret-looking content' % (sys.argv[1], total))
