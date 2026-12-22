/**
 * r4 – „Wallet wiederherstellen“: automatische Erkennung + HD-Scan über ALLE gängigen Ableitungen.
 *
 * Der Nutzer wählt nichts. Es werden gescannt (je Empfangs- UND Wechselgeld-Kette, Gap 200 bei Konto 0):
 *   m/44'/0'/0'      BIP44 coin 0   (Centi, ElectrumSV-BIP44, Money Button, Kallubi-Standard)
 *   m/44'/236'/0'    BIP44 coin 236 (BSV; Exodus, RelayX, Yours, Ellipal, Keevo)
 *   m/44'/145'/0'    BIP44 coin 145 (simply.cash / BCH-Stil)
 *   m/0'             HandCash 1.x / RockWallet (m/0'/0/i, m/0'/1/i)
 *   m/44'/0          Centbee (m/44'/0/0/i, m/44'/0/1/i)
 *   Konten 1 und 2 von coin 0 und 236 (Gap 20)
 * Einzel-Adressen: Kallubi-Original (sha256 des Seeds), m/44'/0'/0'/0'/0', m/0'/0'/0', m/0', m/44'/0'/0', m/44'/236'/0'.
 * Exodus: Exodus-Hilfe „Derivation paths in Exodus“ (Stand 22.09.2026) nennt für Bitcoin SV m/44'/236'/0'/0/0 (nicht als „nicht-standard“ markiert);
 * weitere Adressen/Wechselgeld/Portfolios folgen BIP44 (Index, Kette 1, Konto 1+) → alles durch die Familien oben mit Gap 200 abgedeckt.
 * (Quelle der Pfade/Gap-Logik: Desktop-Wallet 1.0.3 wallet-derive.cjs / wallet-hd.cjs / wallet-scan.cjs.)
 */
import { HD, Mnemonic, PrivateKey } from '@bsv/sdk';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { normalizeMnemonic, validateMnemonic, seedBytes, DEFAULT_PATH } from './wallet';
import { ELECTRUM_PREFIX, electrumVersion, isElectrumSecret } from './electrum';
import { Net, sdkNetName } from './network';
import { withRateRetry } from './rateLimit';
import { hmac } from '@noble/hashes/hmac.js';

export const RESTORE_GAP = 200;
export const RESTORE_GAP_EXTRA_ACCOUNTS = 20;
export const BULK = 20;
/** Obergrenze importierter Adressen pro Wiederherstellung (größte Guthaben zuerst). */
export const MAX_IMPORTED_ADDRESSES = 25;

/**
 * r22 (Freigabe Kallubi 29.11. 11:00): DIESELBEN Pfade wie Desktop wallet-paths.cjs TEMPLATES, in DERSELBEN Reihenfolge (die Reihenfolge
 * entscheidet bei Gleichstand, welche Wallet-Art die Empfangsadresse stellt – wie Desktop pickBest). Neu hier: m/44'/236'/0'/2 (RelayX-Ordinals),
 * m/0'/236'/0'/0 (Yours-Identität), m/0 + m/1 (Twetch). Gap: Haupt-Konten (Kette 0/1) 200, Zusatz-Konten (extra) und Kette 2: 20 (gapFor).
 */
export type Family = { id: string; label: string; labelEn?: string; base: string; chains: (0 | 1 | 2)[]; gap: number; extra?: boolean; seed?: 'electrum' };
/** r23: Centbee-Tiefensuche – Lücke wie das offizielle Centbee-Werkzeug (3500), höchstens 10 000 Adressen je Kette (wie Desktop). */
export const CENTBEE_DEEP_GAP = 3500;
export const CENTBEE_DEEP_MAX = 10000;
export const FAMILIES: Family[] = [
  { id: 'bip44-0', label: "BIP44 – Centi, Bitcoin.com, Money Button u. a. (m/44'/0'/0')", labelEn: "BIP44 – Centi, Bitcoin.com, Money Button and others (m/44'/0'/0')", base: "m/44'/0'/0'", chains: [0, 1], gap: RESTORE_GAP },
  { id: 'bip44-236', label: "BIP44 BSV – Exodus, ElectrumSV, RelayX, Yours u. a. (m/44'/236'/0')", labelEn: "BIP44 BSV – Exodus, ElectrumSV, RelayX, Yours and others (m/44'/236'/0')", base: "m/44'/236'/0'", chains: [0, 1, 2], gap: RESTORE_GAP },
  { id: 'bip44-236-a1', label: "Yours-Ordinals / BSV Konto 2 (Exodus-Portfolio 2)", labelEn: "Yours ordinals / BSV account 2 (Exodus portfolio 2)", base: "m/44'/236'/1'", chains: [0, 1], gap: RESTORE_GAP_EXTRA_ACCOUNTS, extra: true },
  { id: 'yours-id', label: "Yours / Panda Identität (m/0'/236'/0')", labelEn: "Yours / Panda identity (m/0'/236'/0')", base: "m/0'/236'/0'", chains: [0], gap: RESTORE_GAP_EXTRA_ACCOUNTS, extra: true },
  { id: 'bip44-145', label: "BIP44 (m/44'/145'/0')", base: "m/44'/145'/0'", chains: [0, 1], gap: RESTORE_GAP },
  { id: 'centbee', label: "Centbee (m/44'/0)", base: "m/44'/0", chains: [0, 1], gap: RESTORE_GAP },
  { id: 'bip44-0-a1', label: "BIP44 Konto 2 (Centbee-Wechselgeld)", labelEn: "BIP44 account 2 (Centbee change)", base: "m/44'/0'/1'", chains: [0, 1], gap: RESTORE_GAP_EXTRA_ACCOUNTS, extra: true },
  { id: 'rock', label: "HandCash 1.x / RockWallet (m/0')", base: "m/0'", chains: [0, 1], gap: RESTORE_GAP },
  { id: 'twetch', label: "Twetch / Aym (m/0/i)", base: 'm', chains: [0, 1], gap: RESTORE_GAP },
  // r23: ElectrumSV-„Standard“-Seed (kein BIP39) – Electrum-Seed-Rechnung, m/0/i + m/1/i; Platz in der Tabelle wie Desktop electrumStd
  { id: 'electrum-std', label: 'ElectrumSV „Standard“-Seed (kein BIP39) · m/0/i', labelEn: "ElectrumSV “standard” seed (not BIP39) · m/0/i", base: 'm', chains: [0, 1], gap: RESTORE_GAP, seed: 'electrum' },
  { id: 'bip44-236-a2', label: "BSV Konto 3 (Exodus-Portfolio 3)", labelEn: "BSV account 3 (Exodus portfolio 3)", base: "m/44'/236'/2'", chains: [0, 1], gap: RESTORE_GAP_EXTRA_ACCOUNTS, extra: true },
  { id: 'bip44-0-a2', label: "BIP44 Konto 3", labelEn: "BIP44 account 3", base: "m/44'/0'/2'", chains: [0, 1], gap: RESTORE_GAP_EXTRA_ACCOUNTS, extra: true },
];
/** Einzel-Pfade (eine Adresse je Pfad), Reihenfolge wie Desktop. 'kallubi' = alte Kallubi-Ableitung. */
export const SINGLE_PATHS = ['kallubi', "m/0'", "m/44'/0'/0'", "m/44'/236'/0'", "m/44'/0'/0'/0'/0'", "m/0'/0'/0'"];
/** r22: Gap je Kette – gleiche Regel wie Desktop wallet-paths.cjs gapFor(). */
export function gapFor(f: Family, chain: number): number {
  return f.extra || chain === 2 ? Math.min(RESTORE_GAP_EXTRA_ACCOUNTS, f.gap) : f.gap;
}

/** Schlüssel-Ableitung mit Zwischenspeicher: Seed (PBKDF2) und Konto-Knoten nur EINMAL berechnen. */
export class HdDeriver {
  private root: HD;
  private seed: Uint8Array;
  private cache = new Map<string, HD>();
  constructor(mnemonic: string, passphrase: string, private net: Net) {
    // r23: seedBytes nimmt bei „electrum:“ die Electrum-Rechnung, sonst BIP39
    this.seed = seedBytes(mnemonic, passphrase ?? '');
    this.root = HD.fromSeed(Array.from(this.seed));
  }
  private node(path: string): HD {
    if (path === 'm') return this.root;
    const hit = this.cache.get(path);
    if (hit) return hit;
    const cut = path.lastIndexOf('/');
    const parent = this.node(path.slice(0, cut));
    const seg = path.slice(cut + 1);
    const hardened = seg.endsWith("'");
    const idx = parseInt(hardened ? seg.slice(0, -1) : seg, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= 0x80000000) throw new Error('bad path ' + path);
    const child = parent.deriveChild(hardened ? idx + 0x80000000 : idx);
    this.cache.set(path, child);
    return child;
  }
  privateKey(path: string): PrivateKey {
    if (path === 'kallubi') return PrivateKey.fromHex(bytesToHex(sha256(this.seed)));
    const k = this.node(path).privKey;
    if (!k) throw new Error('no private key for ' + path);
    return k as PrivateKey;
  }
  /** 1.0.5 Leistung: Adresse je Pfad merken (gleiche Eingabe = gleiche Adresse). Spart beim wiederholten Laden die teure Schlüssel-/Adressrechnung auf dem JS-Thread. */
  private addrCache = new Map<string, string>();
  address(path: string): string {
    const hit = this.addrCache.get(path);
    if (hit !== undefined) return hit;
    const a = this.privateKey(path).toPublicKey().toAddress(sdkNetName(this.net));
    this.addrCache.set(path, a);
    return a;
  }
}

export type RestoreHit = {
  path: string;
  address: string;
  /** Familie (id) bzw. 'single' */
  family: string;
  label: string;
  /** Englische Anzeige (fehlt = gleich wie label) */
  labelEn?: string;
  txCount: number;
  sats: number | null;
};

export type RestoreProgress = { checked: number; estimatedTotal: number; found: number; phase: 'scan' | 'balance' | 'done' };
export type IsUsed = (addresses: string[]) => Promise<Map<string, number>>;
export type GetBalances = (addresses: string[]) => Promise<Map<string, number>>;

/** Kleine Wiederholung bei Netzwerkfehlern (Fehler werden NIE als „leer“ gewertet). */
export async function withRetry<T>(fn: () => Promise<T>, tries = 4, waitMs = 700): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw last;
}

/** Eine Kette (Basis/Kette/i) laufen lassen, bis `gap` unbenutzte Adressen in Folge kamen. */
export async function scanStream(
  d: HdDeriver,
  family: Family,
  chain: number,
  isUsed: IsUsed,
  onBatch: (n: number, hits: number) => void,
  max = 1000
): Promise<RestoreHit[]> {
  const hits: RestoreHit[] = [];
  let unused = 0;
  let i = 0;
  while (unused < family.gap && i < max) {
    const n = Math.min(BULK, max - i);
    const batch = Array.from({ length: n }, (_, k) => {
      const path = `${family.base}/${chain}/${i + k}`;
      return { path, address: d.address(path) };
    });
    const used = await isUsed(batch.map((b) => b.address));
    let found = 0;
    for (const b of batch) {
      if (unused >= family.gap) break;
      const c = used.get(b.address);
      if (c == null) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
      if (c > 0) {
        hits.push({ ...b, family: family.id, label: family.label, labelEn: family.labelEn, txCount: c, sats: null });
        unused = 0;
        found++;
      } else unused++;
    }
    i += n;
    onBatch(n, found);
  }
  return hits;
}

/**
 * Alles scannen. `concurrency` Ketten gleichzeitig (der Netzwerk-Layer begrenzt zusätzlich auf 3 Anfragen parallel).
 */
export async function scanAll(opts: {
  mnemonic: string;
  passphrase?: string;
  net: Net;
  isUsed: IsUsed;
  getBalances: GetBalances;
  onProgress?: (p: RestoreProgress) => void;
  concurrency?: number;
  families?: Family[];
  /** r22: Wartezeiten bei 429 (Tests: kurz) */
  rateWaits?: readonly number[];
  /** r23: Centbee-Tiefensuche – nur Familie centbee, Lücke 3500 (wie Desktop centbeeDeep) */
  centbeeDeep?: boolean;
}): Promise<{ hits: RestoreHit[]; checked: number; seedType: SeedType; centbeeDeep: boolean }> {
  const mn = normalizeMnemonic(opts.mnemonic);
  // r23: BIP39 und/oder ElectrumSV-Standard – wie Desktop scanAllTemplates (beide Rechnungen, wenn der Seed beides ist)
  const seedType = seedTypeOf(mn);
  if (!seedType) throw new Error('Invalid mnemonic');
  const bipOk = seedType !== 'electrum';
  const elOk = seedType !== 'bip39';
  const dBip = bipOk ? new HdDeriver(mn, opts.passphrase ?? '', opts.net) : null;
  const dEl = elOk ? new HdDeriver(ELECTRUM_PREFIX + mn, opts.passphrase ?? '', opts.net) : null;
  const deep = opts.centbeeDeep === true;
  const base = (opts.families ?? FAMILIES).filter((f) => (f.seed === 'electrum' ? elOk : bipOk));
  const fams = deep ? base.filter((f) => f.id === 'centbee').map((f) => ({ ...f, gap: CENTBEE_DEEP_GAP })) : base;
  const singlePaths = deep || !bipOk ? [] : SINGLE_PATHS;
  const maxPerChain = deep ? CENTBEE_DEEP_MAX : 1000;
  // r22: bei Server-Limit (429) länger warten, danach RATE_LIMITED (wie Desktop)
  const isUsed: IsUsed = (a) => withRateRetry(() => withRetry(() => opts.isUsed(a)), opts.rateWaits);
  const streams = fams.flatMap((f) => f.chains.map((c) => ({ f: { ...f, gap: gapFor(f, c) }, c })));
  let estimated = streams.reduce((s, x) => s + x.f.gap, 0) + singlePaths.length;
  let checked = 0;
  let found = 0;
  const report = (phase: RestoreProgress['phase'] = 'scan') => opts.onProgress?.({ checked, estimatedTotal: Math.max(estimated, checked), found, phase });
  report();
  const all: RestoreHit[] = [];
  const jobs: (() => Promise<void>)[] = streams.map(({ f, c }) => async () => {
    const hs = await scanStream((f.seed === 'electrum' ? dEl : dBip) as HdDeriver, f, c, isUsed, (n, hf) => {
      checked += n;
      found += hf;
      if (hf) estimated += f.gap; // nach einem Treffer läuft das Gap weiter → mehr Arbeit
      report();
    }, maxPerChain);
    all.push(...hs);
  });
  if (singlePaths.length) jobs.push(async () => {
    const singles = singlePaths.map((p) => ({ path: p, address: (dBip as HdDeriver).address(p) }));
    const used = await isUsed(singles.map((s) => s.address));
    for (const s of singles) {
      const c = used.get(s.address);
      if (c == null) throw new Error('Verlauf unbekannt (Antwort unvollständig)');
      if (c > 0) {
        all.push({ ...s, family: 'single', label: s.path === 'kallubi' ? 'Kallubi (original)' : s.path, txCount: c, sats: null });
        found++;
      }
    }
    checked += singles.length;
    report();
  });
  // einfache Warteschlange mit begrenzter Parallelität
  let next = 0;
  const workers = Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      await j();
    }
  });
  await Promise.all(workers);
  // Duplikate (gleiche Adresse über mehrere Pfade, z. B. m/44'/0'/0' einzeln) entfernen – spezifischster Pfad zuerst
  const seen = new Set<string>();
  const uniq: RestoreHit[] = [];
  for (const h of all.sort((a, b) => (a.family === 'single' ? 1 : 0) - (b.family === 'single' ? 1 : 0))) {
    if (seen.has(h.address)) continue;
    seen.add(h.address);
    uniq.push(h);
  }
  report('balance');
  const bal = uniq.length ? await withRateRetry(() => withRetry(() => opts.getBalances(uniq.map((h) => h.address))), opts.rateWaits) : new Map<string, number>();
  const withBal = uniq.map((h) => ({ ...h, sats: bal.get(h.address) ?? null }));
  withBal.sort((a, b) => (b.sats ?? 0) - (a.sats ?? 0) || b.txCount - a.txCount);
  report('done');
  return { hits: withBal, checked, seedType, centbeeDeep: deep };
}

/** r23: Seed-Art der Eingabe – 'bip39', 'electrum' (ElectrumSV-Standard), 'both' oder null (weder noch). */
export type SeedType = 'bip39' | 'electrum' | 'both';
export function seedTypeOf(words: string): SeedType | null {
  const n = normalizeMnemonic(words);
  if (!n || isElectrumSecret(n)) return null;
  const b = validateMnemonic(n);
  // wie Desktop checkSeed: Electrum nur, wenn ALLE Wörter in der englischen Liste stehen
  const e = n.split(' ').every((w) => bip39Words().has(w)) && electrumVersion(n) === 'standard';
  return b && e ? 'both' : b ? 'bip39' : e ? 'electrum' : null;
}
/** r23: gehört der Treffer zur Electrum-Rechnung? */
export function isElectrumHit(h: RestoreHit): boolean {
  return FAMILIES.some((f) => f.id === h.family && f.seed === 'electrum');
}

/**
 * r22 (Freigabe Kallubi 29.11. 11:00 – Vorschlag 3 + Prio-Prüfung „Alles senden nach Wiederherstellen“):
 * EIN Wiederherstellen = EINE Wallet, wie Desktop. Vorher legte Android bis zu 25 Wallets an (je gefundene Adresse eine) – „Alles senden“
 * in einer davon nahm nur deren Münzen, der Rest lag in den anderen Einträgen.
 * Jetzt:
 *  - Empfangsadresse = erste Adresse (…/0/0 bzw. Einzelpfad) der Wallet-Art mit dem meisten Guthaben, sonst den meisten TX
 *    (gleiche Regel und Reihenfolge wie Desktop pickBest/receivePath),
 *  - ALLE gefundenen Pfade (alle Arten, Empfang, Wechselgeld, Kette 2, Einzelpfade) werden als knownPaths gemerkt → Saldo, „Alles senden“
 *    und Verlauf zählen jede gefundene Adresse (walletFunds.collectFunds). Adressen werden immer neu aus dem Seed abgeleitet.
 *  - ohne jede Nutzung: Standardadresse m/44'/0'/0'/0/0.
 */
export type ImportPlan = { paths: RestoreHit[]; knownPaths: string[]; extraFundedNotImported: number; totalSats: number; usedButEmpty: number; empty: boolean; templateId: string | null; secret: string; electrum: boolean };
export const MAX_KNOWN_PATHS = 2000;

/** Schlüssel der Wallet-Art eines Treffers (Familien-Basis bzw. Einzelpfad). */
function templateKey(h: RestoreHit): string | null {
  if (h.family === 'single') return SINGLE_PATHS.includes(h.path) ? 'single:' + h.path : null;
  const f = FAMILIES.find((x) => x.id === h.family);
  return f ? 'fam:' + f.id : null; // r23: nach id (Twetch und ElectrumSV haben beide Basis m)
}
/** Reihenfolge wie Desktop TEMPLATES: erst Konten (FAMILIES), dann Einzelpfade. */
const TEMPLATE_ORDER: { key: string; receivePath: string; id: string }[] = [
  ...FAMILIES.map((f) => ({ key: 'fam:' + f.id, receivePath: f.base + '/0/0', id: f.id })),
  ...SINGLE_PATHS.map((p) => ({ key: 'single:' + p, receivePath: p, id: 'single:' + p })),
];

/** Wie Desktop pickBest: meistes Guthaben, sonst meiste TX; Gleichstand → frühere Art in der Tabelle. null = nichts benutzt. */
export function pickPrimary(hits: RestoreHit[]): { receivePath: string; id: string } | null {
  const sum = new Map<string, { total: number; tx: number }>();
  for (const h of hits) {
    const k = templateKey(h);
    if (!k) continue;
    const c = sum.get(k) ?? { total: 0, tx: 0 };
    c.total += h.sats ?? 0;
    c.tx += h.txCount;
    sum.set(k, c);
  }
  let best: { receivePath: string; id: string; total: number; tx: number } | null = null;
  for (const t of TEMPLATE_ORDER) {
    const c = sum.get(t.key);
    if (!c || !c.tx) continue;
    if (!best || c.total > best.total || (c.total === best.total && c.tx > best.tx)) best = { ...t, ...c };
  }
  return best ? { receivePath: best.receivePath, id: best.id } : null;
}

export function planImport(rawHits: RestoreHit[], net: Net, mnemonic: string, passphrase: string): ImportPlan {
  const mn = normalizeMnemonic(mnemonic);
  const seen = new Set<string>();
  const all = rawHits.filter((h) => (seen.has(h.address) ? false : (seen.add(h.address), true)));
  // r23: EINE Wallet = EINE Seed-Rechnung. ElectrumSV-Wallet, wenn die Electrum-Art gewinnt oder der Seed nur Electrum ist;
  // Treffer der anderen Rechnung werden nicht gemerkt (Desktop: rememberFound prüft jede Adresse gegen den Wallet-Seed).
  const st = seedTypeOf(mn);
  const prim0 = pickPrimary(all);
  const electrum = st === 'electrum' || (st === 'both' && !!prim0 && FAMILIES.some((f) => f.id === prim0.id && f.seed === 'electrum'));
  const hits = all.filter((h) => isElectrumHit(h) === electrum);
  const secret = electrum ? ELECTRUM_PREFIX + mn : mn;
  const d = new HdDeriver(secret, passphrase, net);
  const totalSats = hits.reduce((s, h) => s + (h.sats ?? 0), 0);
  const prim = pickPrimary(hits);
  const elFam = FAMILIES.find((f) => f.seed === 'electrum') as Family;
  const path = prim ? prim.receivePath : electrum ? elFam.base + '/0/0' : DEFAULT_PATH;
  const fam = prim ? FAMILIES.find((f) => f.id === prim.id) : electrum ? elFam : FAMILIES[0];
  const own = hits.find((h) => h.path === path);
  const primary: RestoreHit = own ?? { path, address: d.address(path), family: fam ? fam.id : 'single', label: fam ? fam.label : path, labelEn: fam?.labelEn, txCount: 0, sats: 0 };
  const knownPaths = hits.map((h) => h.path).filter((p) => p !== path).slice(0, MAX_KNOWN_PATHS);
  return {
    paths: [primary],
    knownPaths,
    extraFundedNotImported: all.filter((h) => isElectrumHit(h) !== electrum && (h.sats ?? 0) > 0).length,
    totalSats,
    usedButEmpty: hits.filter((h) => !(h.sats ?? 0)).length,
    empty: hits.length === 0,
    templateId: prim ? prim.id : electrum ? elFam.id : null,
    secret,
    electrum,
  };
}

/** r22 (Vorschlag 8): Electrum-eigener Seed? Gleiche Regel wie Desktop wallet-seedcheck.cjs isElectrumSeed (HMAC-SHA512 „Seed version“). */
export function isElectrumSeed(normalized: string): boolean {
  if (!normalized) return false;
  const h = bytesToHex(hmac(sha512, new TextEncoder().encode('Seed version'), new TextEncoder().encode(normalized.normalize('NFKD'))));
  return h.startsWith('01') || h.startsWith('100') || h.startsWith('101') || h.startsWith('102');
}

export type InputKind = 'seed' | 'wif' | 'hex' | 'backup' | 'electrum' | 'unknown';
// r23: kind 'seed' auch für ElectrumSV-Standard-Seeds (seedType sagt welche Rechnung); 'electrum' nur noch SegWit/2FA (nicht für BSV)
/** Eingabe erkennen: Seed-Wörter (auch mit Nummern/Kommas), WIF, 64-hex oder Kallubi-Backup-JSON. */
export function detectInput(raw: string): { kind: InputKind; seed?: string; seedType?: SeedType } {
  const t = String(raw ?? '').trim();
  if (!t) return { kind: 'unknown' };
  if (t[0] === '{' || t[0] === '[') return { kind: 'backup' };
  if (/^[0-9a-fA-F]{64}$/.test(t)) return { kind: 'hex' };
  if (/^[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(t)) return { kind: 'wif' };
  const words = cleanSeedText(t);
  const st = seedTypeOf(words);
  if (st) return { kind: 'seed', seed: words, seedType: st };
  // r22: Electrum-Seed (kein BIP39) erkennen und erklären – wie Desktop (nur wenn alle Wörter in der Liste stehen)
  if (words && words.split(' ').every((w) => bip39Words().has(w)) && isElectrumSeed(words)) return { kind: 'electrum' };
  return { kind: 'unknown', seed: words };
}

let WORDS: Set<string> | null = null;
function bip39Words(): Set<string> {
  if (!WORDS) WORDS = new Set<string>((new Mnemonic() as unknown as { Wordlist: { value: string[] } }).Wordlist.value);
  return WORDS;
}

/**
 * „1. abandon, 2) ability …“ → „abandon ability …“
 * r22: GLEICHE Regel wie Desktop wallet-seedcheck.cjs cleanSeedText (Ziffern mit . ) : und die Trennzeichen , ; : - – • * → Leerzeichen).
 */
export function cleanSeedText(t: string): string {
  return normalizeMnemonic(String(t ?? '').replace(/[0-9]+[.):]?/g, ' ').replace(/[,;:\-–•*]+/g, ' '));
}
