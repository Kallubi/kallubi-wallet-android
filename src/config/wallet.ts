/**
 * Zentrale Einstellungen der Wallet – alles an EINER Stelle.
 * Hier ändern statt Zahlen im Code zu verstreuen.
 */

/** Gap-Limit: so viele unbenutzte Adressen in Folge, bevor die Suche aufhört (Empfangs-Kette /0/i). */
export const GAP_LIMIT_RECEIVE = 20;
/** Gap-Limit für die Wechselgeld-Kette (/1/i). */
export const GAP_LIMIT_CHANGE = 20;
/** Auswählbare Werte für die "Tiefensuche" (Einstellungen / Import). */
export const DEEP_SCAN_OPTIONS = [100, 500, 1000] as const;
/** Harte Obergrenze, egal was eingestellt ist (schützt vor Endlos-Scans). */
export const MAX_SCAN_ADDRESSES = 1000;

/** Netzwerk */
export const FETCH_TIMEOUT_MS = 15_000;
/** Max. gleichzeitige Anfragen an den Datendienst (Free-Tier: 3 Anfragen/Sekunde). */
export const MAX_CONCURRENT_REQUESTS = 3;
/** Bulk-Endpunkte des Datendienstes erlauben max. 20 Einträge pro Anfrage. */
export const WOC_BULK_MAX = 20;
/** Nachtrag 9: Abstand zwischen zwei Anfragen an den Datendienst (≈ 2,9/s, unter dem Free-Tier-Limit 3/s) – gleich wie Desktop. */
export const WOC_MIN_INTERVAL_MS = 350;
/** Nachtrag 9: bei HTTP 429 warten (ohne Retry-After): 1 s, 2 s, 4 s, 8 s – danach Fehler. Gleich wie Desktop. */
export const RATE_BACKOFF_MS: readonly number[] = Object.freeze([1000, 2000, 4000, 8000]);
/** Nachtrag 9: Retry-After vom Server wird befolgt, aber höchstens so lange gewartet. */
export const RATE_RETRY_AFTER_MAX_MS = 30_000;

/** Senden */
/** Abbruch, wenn die tatsächliche Gebühr (Eingänge − Ausgänge) höher ist. */
export const MAX_FEE_SATS = 10_000;
/** Lokal als "ausgegeben" gemerkte UTXOs werden nach dieser Zeit vergessen. */
export const PENDING_SPENT_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * r2 – Gebühr nach Größe (wie Desktop-Wallet r4, wallet-config.cjs / wallet-fee.cjs).
 * Gebühr = aufrunden(Größe in Byte × Satz in sat/kB / 1000), mindestens MIN_FEE_SATS.
 * "Auto" = Mining-Policy 100 sat/kB + 10 % Sicherheitsaufschlag = 110 sat/kB (nie unter MIN_FEE_RATE).
 * Die App fragt dafür KEINEN Server ab.
 */
export const FEE_AUTO_POLICY_RATE = 100;
export const FEE_AUTO_MARGIN_PCT = 10;
// r20 (29.11.2026): gleiche Stufen wie Desktop – Sparsam 100 / Normal 110 (= auto, empfohlen) / Schnell 500; „normal“ war 150.
const FEE_AUTO_RATE = Math.max(100, FEE_AUTO_POLICY_RATE + Math.ceil((FEE_AUTO_POLICY_RATE * FEE_AUTO_MARGIN_PCT) / 100));
export const FEE_RATES = Object.freeze({
  auto: FEE_AUTO_RATE,
  low: 100,
  normal: FEE_AUTO_RATE,
  high: 500,
});
/** r4: Gebühren-Helfer (Sparsam/Normal/Schnell) siehe services/feeHelper.ts – Zahlen = low/auto/high (normal = auto). */
export type FeePreset = keyof typeof FEE_RATES;
export const FEE_RATE_DEFAULT = FEE_RATES.auto;
export const MIN_FEE_RATE = 100;
export const MAX_FEE_RATE = 5000;
export const MIN_FEE_SATS = 50;
export const TX_OVERHEAD_BYTES = 10;
export const TX_INPUT_BYTES = 148;
export const TX_OUTPUT_BYTES = 34;
/*
 * Staubgrenze (BSV, nicht BTC): 3 × (Eingang+Ausgang) × MIN_FEE_RATE / 1000.
 * Bei Bitcoins historischem 1000 sat/kB wäre das 546. Auf BSV mit 100 sat/kB
 * sind es 55. 300 und 500 sats sind damit gültige Zahlungsbeträge.
 * Wechselgeld unter dieser Grenze fällt der Gebühr zu.
 */
export const DUST_LIMIT_SATS = Math.max(1, Math.ceil(3 * (TX_INPUT_BYTES + TX_OUTPUT_BYTES) * MIN_FEE_RATE / 1000));

/** r2 – Sicherheit */
/** Automatisch sperren nach so vielen Minuten ohne Bedienung / im Hintergrund (Standard). */
export const AUTO_LOCK_DEFAULT_MIN = 5;
export const AUTO_LOCK_CHOICES = [1, 5, 15, 0] as const; // 0 = nur beim Verlassen der App sofort
/** Zwischenablage nach so vielen Millisekunden leeren (wenn sie noch unseren Text enthält). */
export const CLIPBOARD_CLEAR_MS = 60_000;
/** Angezeigte Seed-Wörter nach dieser Zeit automatisch wieder verbergen. */
export const SEED_AUTO_HIDE_MS = 60_000;
/** Adressbuch: max. Einträge (alles liegt verschlüsselt im SecureStore). */
export const ADDRESS_BOOK_MAX = 100;

/** r2 – Kallubi Explorer (Link auf der Erfolgsseite) */
export const EXPLORER_TX_URL = 'https://kallubi-bsv-explorer.de/?tx=';

/**
 * Datenquelle für Saldo/UTXO/Verlauf (ein Schalter, wie Desktop DATA_SOURCE).
 * 'kallubi' = eigene Explorer-API ({KALLUBI_API_BASE}/v1/bsv/main/...), ab 1.0.5 Standard, nur Mainnet.
 *             Fällt bei Fehler, Zeitüberschreitung oder unvollständiger Antwort automatisch auf DATA_FALLBACK zurück.
 * 'woc'     = öffentlicher Datendienst (Testnet immer; Mainnet nur noch als Rückfall)
 */
export type DataSource = 'woc' | 'kallubi';
export const DATA_SOURCE: DataSource = 'kallubi';
export const DATA_FALLBACK: DataSource = 'woc';
/** Öffentliche Explorer-API (nicht der loopback-Indexer :8791). Nur https://*.kallubi-bsv-explorer.de. */
export const KALLUBI_API_BASE = 'https://node.kallubi-bsv-explorer.de';

/** r3 – eigener Node (nur Senden, nur wenn „synchronisiert“; Schalter: config/features.ts). Wie Desktop wallet-config.cjs. */
export const NODE_STATUS_URL = 'https://status.kallubi-bsv-explorer.de/status';
export const NODE_BROADCAST_URL = 'https://status.kallubi-bsv-explorer.de/broadcast';
/** Node-Status so lange zwischenspeichern (ms). */
export const NODE_STATUS_CACHE_MS = 60 * 1000;

/** 1.0.5: light check of the shown receive address while the receive screen is open (Desktop: same 10 s) */
export const RECEIVE_CHECK_MS = 10_000;
