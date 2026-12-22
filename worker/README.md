# kallubi-swap-proxy (Cloudflare Worker)

Kleiner Vermittler zwischen der Kallubi-Wallet-App und den Tausch-Diensten **ChangeNOW** (Kauf: X → BSV) und **Exolix** (Verkauf: BSV → X, standardmäßig AUS).
Der Worker hält die API-Schlüssel als **Worker-Secrets** (nie in der App, nie im Repo) und gibt nur feste Endpunkte frei.
**Er besitzt keine Wallet-Schlüssel und kein Guthaben und kann kein Geld bewegen.**

## Endpunkte (JSON)
| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/v1/health` | läuft + ChangeNOW-Secret gesetzt? |
| GET | `/v1/capabilities` | Anbieter (Kauf: ChangeNOW, Verkauf: Exolix) + ob Verkauf aktiv ist |
| GET | `/v1/currencies` | unsere Coins + kaufen/verkaufen laut ChangeNOW |
| GET | `/v1/min-amount?from=btc&to=bsv` | Mindestbetrag; inaktives Paar → `active:false` |
| GET | `/v1/estimate?from=btc&to=bsv&amount=0.001` | Schätzung (Richtung X→BSV = ChangeNOW, BSV→X = Exolix, nur wenn aktiv) |
| POST | `/v1/exchange` | Austausch anlegen (`from,to,amount,address,refundAddress?`) |
| GET | `/v1/exchange/status?id=…&provider=changenow\|exolix` | Status |

Sicherheit: feste Upstream-Pfade, eine Seite jedes Paares muss BSV sein, strenge Prüfung von Beträgen/Adressen/IDs, die Auszahlungsadresse der Antwort muss exakt der Anfrage entsprechen,
keine `console`-Ausgaben, CORS nur für `ALLOWED_ORIGINS`, Ratelimit je Besucher (Speicher je Worker-Instanz – eine einfache Bremse; für harte Limits später Cloudflare Rate Limiting Rules am Dashboard ergänzen).

## Lokal testen (ohne Deploy)
```bash
cd worker
npm install
npm test                       # 20 Unit-Tests (Fake-Upstream, kein Netz, kein Schlüssel)
printf 'CHANGENOW_API_KEY=FAKE\n' > .dev.vars   # nur Fake-Wert; .dev.vars ist in .gitignore
npx wrangler dev --local --port 8787
curl localhost:8787/v1/health
node test/live-smoke.mjs       # liest CHANGENOW_API_KEY aus der Umgebung, gibt ihn NIE aus, legt keinen Austausch an
```

## DEPLOY – nur nach ausdrücklichem OK des Maintainers
```bash
cd /workspace/android-redesign/r4/worker
export CLOUDFLARE_API_TOKEN="$CLOUDFLARE_WORKERS_TOKEN"        # Workers-Token aus der Umgebung
npx wrangler deploy                                            # Worker kallubi-swap-proxy; öffentlich: https://swap.kallubi-bsv-explorer.de
# Schlüssel als Secret hinterlegen (Wert kommt aus der Umgebung, wird nicht angezeigt):
printf %s "$CHANGENOW_API_KEY" | npx wrangler secret put CHANGENOW_API_KEY
npx wrangler deploy --dry-run --outdir dist                    # (optional) Vorab-Check ohne Hochladen
curl https://swap.kallubi-bsv-explorer.de/v1/health   # erwartet {"ok":true,"configured":true}
```
Danach die App mit der echten URL bauen (siehe NACHT-BERICHT.md):
`EXPO_PUBLIC_KALLUBI_SWAP=1 EXPO_PUBLIC_KALLUBI_SWAP_URL=https://swap.kallubi-bsv-explorer.de/v1`

### Verkauf (Exolix) später einschalten
```bash
printf %s "<EXOLIX_API_KEY>" | npx wrangler secret put EXOLIX_API_KEY
# in wrangler.toml:  EXOLIX_ENABLED = "1"   → npx wrangler deploy
# App-Build: zusätzlich EXPO_PUBLIC_KALLUBI_SELL=1
```
Ohne Secret ODER ohne Flag bleibt der Verkauf in Worker und App aus.

### Notausschalter
`SWAP_ENABLED = "0"` in `wrangler.toml` + `npx wrangler deploy` schaltet alle Endpunkte ab.
