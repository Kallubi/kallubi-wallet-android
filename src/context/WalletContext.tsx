import type { Lang } from '@/i18n/lang';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { setActivityHandler } from '@/services/activity';
import { createRelock } from '@/services/appLock';
import { encryptSeedAsync, decryptSeedAsync, kdfRunning, needsKdfUpgrade } from '@/services/crypto';
import { setDraftRecipient } from '@/services/draft';
import { clearClipboardIfSecret, flushClipboard } from '@/services/clipboard';
import { looksLikeSecret } from '@/services/secretLike';
import { deleteWallet, loadWallets, mutateWallets, StoredWallet, upsertWallet, walletNet, walletsForNet } from '@/services/storage';
import { assertRecordMatchesSecret } from '@/services/walletRecord';
import { pin as pinStore, pwThrottle } from '@/services/pin';
import { disableBio } from '@/services/bio';
import { cleanText } from '@/services/textClean';
import { getNetwork, Net, setActiveNetwork } from '@/services/network';
import { FEATURES } from '@/config/features';
import { assertWifNetwork, createMnemonic, DEFAULT_PATH, deriveAddress, isValidSecret, validateMnemonic } from '@/services/wallet';
import { electrumWords, isElectrumSecret } from '@/services/electrum';
import { PrivateKey } from '@bsv/sdk';
import { newWalletId, parseImportFileAsync } from '@/services/importFile';
import { checkReceive as checkReceiveSvc, collectFunds, clearFundsSession, MAX_EXTRA_PATHS, receiveInfoLocal } from '@/services/walletFunds';
import type { ReceiveInfo } from '@/services/hdReceive';
import { loadLastBal, removeLastBal, saveLastBal } from '@/services/balanceStore';
import { assertNewPassphrase, pwLength } from '@/services/passphrase';
import type { WalletCtx } from '@/services/hdChange';
import { fetchPrices, Prices } from '@/services/fiat';
import { AFTER_SEND_REFRESH_MS, BALANCE_POLL_MS, balanceAfterSend, createLatestGuard } from '@/services/balance';
import { coversPaths, createLoadGate, mayCommit, mergePaths, shouldCommit } from '@/services/balanceLoad';
import { Currency, getCurrencyPref, getHideAmountsPref, setCurrencyPref, setHideAmountsPref , deviceLang, getAdvancedPref, getAutoLockPref, getLangPref, getNetworkPref, setNetworkPref, setAdvancedPref, setAutoLockPref, setLangPref } from '@/services/settings';

/** r2: Name für eine neue Wallet ohne eingegebenen Namen (nächste freie Nummer). */
export function defaultWalletName(list: { name: string }[]): string {
  const used = new Set(list.map((w) => w.name));
  for (let i = list.length + 1; i < list.length + 100; i++) if (!used.has('Wallet ' + i)) return 'Wallet ' + i;
  return 'Wallet';
}
/** r2: Mindestlänge für NEU gesetzte Passwörter (Erstellen, Import, Ändern). Alte Wallets entsperren weiter. */
export const MIN_PASSWORD = 12;
export { pwLength }; // r22: Passwort-Länge in Zeichen (services/passphrase.ts) // r4: war 8; gilt für NEUE Passwörter (anlegen, wiederherstellen, ändern). Bestehende kürzere Passwörter entsperren weiter.

type Secret = { mnemonic: string; passphrase: string };
type Session = { wallet: StoredWallet; mnemonic: string; passphrase: string };
function walletCtxOf(s: Session, stored?: StoredWallet[]): WalletCtx {
  // Saldo-Fix: gemerkte Pfade aus der Sitzung UND aus dem Speicher (nach Wiederherstellen/Entsperren immer dabei)
  const st = Array.isArray(stored) ? stored.find((x) => x.id === s.wallet.id) : undefined;
  const extra = mergePaths(s.wallet.knownPaths, st?.knownPaths).filter((p) => p !== s.wallet.path);
  return { mnemonic: s.mnemonic, passphrase: s.passphrase, path: s.wallet.path, address: s.wallet.address, net: walletNet(s.wallet), extraPaths: extra };
}

type Ctx = {
  ready: boolean;
  lang: Lang;
  setLang: (l: Lang) => void;
  /** nur die Wallets des gewählten Netzes */
  wallets: StoredWallet[];
  /** r3: gewähltes Netz (Mainnet/Testnet) */
  network: Net;
  /** r3: Netz wechseln – nur im gesperrten Zustand (Startbildschirm) möglich */
  setNetwork: (n: Net) => void;
  session: Session | null;
  /** r4 (Runde 4): Wallet-Kontext für Guthaben/Senden über Empfang + Wechselgeld-Adressen (null = gesperrt) */
  walletCtx: WalletCtx | null;
  lastCreatedWords: string | null;
  clearLastCreatedWords: () => void;
  sats: number | null;
  /** 1.0.5: address for the receive screen (rotating for HD wallets, otherwise the fixed wallet address); null = locked */
  receive: ReceiveInfo | null;
  /** 1.0.5: light check of the shown receive address (one bulk request); on advance the balance is reloaded */
  checkReceive: () => Promise<void>;
  /** Nachtrag 9: Zeitpunkt des angezeigten vollständigen Stands (ms); null = keiner */
  balAt: number | null;
  /** Nachtrag 9: true = angezeigter Betrag ist der letzte vollständige Stand (wird aktualisiert bzw. Abruf gerade gescheitert) */
  balStale: boolean;
  /** Kurs in der gewählten Währung (EUR/USD) pro 1 BSV; null = unbekannt */
  price: number | null;
  prices: Prices | null;
  /** K-12: Kurs neu laden, wenn er älter als `maxAgeMs` ist (Eingabe in USD/EUR beim Senden). Nur Anzeige/Umrechnung. */
  refreshPrices: (maxAgeMs?: number) => void;
  currency: Currency;
  setCurrency: (c: Currency) => void;
  /** Privat-Modus: Beträge überall ausblenden (Antippen zeigt/verbirgt) */
  hideAmounts: boolean;
  setHideAmounts: (on: boolean) => void;
  /** r4: mehrere Adressen (Pfade) desselben Seeds auf einmal als Wallets speichern; erste = größte */
  restoreWallets: (name: string, words: string, password: string, passphrase: string, paths: string[], knownPaths?: string[]) => Promise<number>;
  /** r4: Seed-Sicherung als bestätigt markieren (Erinnerung verschwindet) */
  markBackupConfirmed: (walletId: string) => Promise<void>;
  loading: boolean;
  /** r2: zählt jede Aktualisierung (Übersicht + Verlauf nutzen denselben Auslöser) */
  chainTick: number;
  /** r2: Guthaben + Verlauf neu laden */
  refreshAll: (force?: boolean) => Promise<void>;
  /** r2: nach erfolgreichem Senden sofort Guthaben anpassen und mehrfach nachladen */
  noteSent: (totalSats: number) => void;
  error: string | null;
  refreshMeta: (force?: boolean) => Promise<void>;
  createAndUnlock: (name: string, password: string, passphrase?: string, words?: 12 | 24) => Promise<void>;
  /** r2: Seed nur erzeugen (noch NICHT speichern) – gespeichert wird erst nach der Seed-Kontrolle */
  prepareMnemonic: (words?: 12 | 24) => string;
  /** r2: neue Wallet nach bestandener Seed-Kontrolle speichern + entsperren */
  saveNewWallet: (name: string, password: string, passphrase: string, mnemonic: string, backupConfirmed?: boolean) => Promise<void>;
  /** r2: Erweiterter Modus (mehr Optionen) */
  advanced: boolean;
  setAdvanced: (on: boolean) => void;
  /** r2: Auto-Sperre in Minuten (0 = sofort beim Verlassen der App) */
  autoLockMin: number;
  setAutoLockMin: (m: number) => void;
  /** r2: Bedienung melden (setzt den Auto-Sperre-Zähler zurück) */
  noteActivity: () => void;
  /** 1.0.4 (11.12.): Wallet, die beim Verlassen der App gesperrt wurde (Startseite wählt sie vor) – sonst null */
  relockedId: string | null;
  importAndUnlock: (
    name: string,
    words: string,
    password: string,
    passphrase?: string,
    path?: string
  ) => Promise<void>;
  importKey: (name: string, key: string, password: string) => Promise<void>;
  /** r4: Kallubi-Sicherungsdatei (Text) importieren – prüft alles, überschreibt nie */
  importBackupFile: (text: string, password: string) => Promise<{ count: number; skipped: number }>;
  unlock: (id: string, password: string) => Promise<void>;
  /** r4 (Runde 3): Passwort einer gespeicherten Wallet prüfen, OHNE zu entsperren (mit Bremse); wirft bei falschem Passwort */
  checkPassword: (id: string, password: string) => Promise<void>;
  changePassword: (oldPw: string, newPw: string) => Promise<void>;
  revealSeed: (password: string) => Promise<string>;
  /** Weitere Adresse (anderer Pfad) desselben Seeds als eigene Wallet speichern */
  addPathWallet: (path: string, password: string) => Promise<StoredWallet>;
  lock: () => void;
  logout: () => void;
  remove: (id: string) => Promise<void>;
};

const WalletContext = createContext<Ctx | null>(null);

const pack = (s: Secret) => JSON.stringify(s);

function unpack(raw: string): Secret {
  try {
    const j = JSON.parse(raw);
    if (j && typeof j.mnemonic === 'string') {
      return { mnemonic: j.mnemonic, passphrase: String(j.passphrase ?? '') };
    }
  } catch {}
  return { mnemonic: raw, passphrase: '' };
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [lang, setLangState] = useState<Lang>(deviceLang());
  const [advanced, setAdvancedState] = useState(false);
  const [autoLockMin, setAutoLockState] = useState(5);
  const lastActive = useRef(Date.now());
  // 1.0.4 (11.12.): App-Wechsel-Sperre (services/appLock.ts)
  const relock = useRef(createRelock());
  const [relockedId, setRelockedId] = useState<string | null>(null);
  const [allWallets, setWallets] = useState<StoredWallet[]>([]);
  const [network, setNetworkState] = useState<Net>('main');
  const wallets = useMemo(() => walletsForNet(allWallets, network), [allWallets, network]);
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const [lastCreatedWords, setLastCreatedWords] = useState<string | null>(null);
  const [sats, setSats] = useState<number | null>(null);
  const [receive, setReceive] = useState<ReceiveInfo | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  // N1b (16.12.): Sitzungszähler – steigt bei jedem Sperren, Entsperren und Wallet-Wechsel (auch dieselbe Wallet erneut).
  const sessionSeqRef = useRef(0);
  const seqSessionRef = useRef<Session | null>(session);
  if (seqSessionRef.current !== session) { seqSessionRef.current = session; sessionSeqRef.current += 1; }
  const sessionSeq = sessionSeqRef.current; // Zähler dieser Sitzung, beim Rendern festgehalten (loadMeta läuft evtl. erst später)
  const [balAt, setBalAt] = useState<number | null>(null);
  const [balStale, setBalStale] = useState(false);
  // Nachtrag 9: letzter VOLLSTÄNDIGER Stand dieser Sitzung (nie 0 aus einem Fehler) + zuletzt gemerkter Stand (sparsam schreiben)
  const lastGoodRef = useRef<{ wid: string; sats: number; at: number } | null>(null);
  const lastSavedRef = useRef<{ wid: string; sats: number; at: number } | null>(null);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [currency, setCurrencyState] = useState<Currency>('USD');
  const [hideAmounts, setHideState] = useState(false);
  const price = prices ? prices[currency] : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chainTick, setChainTick] = useState(0);
  const guard = useRef(createLatestGuard());
  const balGate = useRef(createLoadGate());
  const walletsRef = useRef<StoredWallet[]>([]);
  walletsRef.current = allWallets;
  const lastCompleteRef = useRef<{ wid: string; complete: boolean } | null>(null);
  const afterSendTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    (async () => {
      const [l, a, m, n0, cur, hide] = await Promise.all([getLangPref(), getAdvancedPref(), getAutoLockPref(), getNetworkPref(), getCurrencyPref(), getHideAmountsPref()]);
      setCurrencyState(cur);
      setHideState(hide);
      const n: Net = FEATURES.TESTNET ? n0 : 'main';
      setActiveNetwork(n);
      setNetworkState(n);
      setLangState(l);
      setAdvancedState(a);
      setAutoLockState(m);
      setWallets(await loadWallets());
      setReady(true);
    })();
  }, []);

  const setNetwork = useCallback((n: Net) => {
    if (sessionRef.current) return; // nie mitten in einer offenen Wallet das Netz wechseln
    const next: Net = FEATURES.TESTNET && n === 'test' ? 'test' : 'main';
    setActiveNetwork(next);
    setNetworkState(next);
    setNetworkPref(next).catch(() => {});
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    setLangPref(l);
  }, []);
  const setAdvanced = useCallback((on: boolean) => {
    setAdvancedState(on);
    setAdvancedPref(on);
  }, []);
  const setAutoLockMin = useCallback((m: number) => {
    setAutoLockState(m);
    setAutoLockPref(m).catch(() => {});
  }, []);
  const setCurrency = useCallback((c: Currency) => {
    setCurrencyState(c);
    setCurrencyPref(c).catch(() => {});
  }, []);
  const setHideAmounts = useCallback((on: boolean) => {
    setHideState(on);
    setHideAmountsPref(on).catch(() => {});
  }, []);
  const noteActivity = useCallback(() => {
    lastActive.current = Date.now();
  }, []);
  useEffect(() => { setActivityHandler(noteActivity); return () => setActivityHandler(() => {}); }, [noteActivity]);

  // Kurs: Alter über eine Ref prüfen und höchstens EINE Abfrage gleichzeitig (kein Netzwerkzugriff in einem setState-Updater,
  // der in React doppelt laufen darf → sonst doppelte Abfragen)
  const pricesRef = useRef<Prices | null>(null);
  const priceFetch = useRef<Promise<void> | null>(null);
  const refreshPrices = useCallback((maxAgeMs = 55_000) => {
    const old = pricesRef.current;
    if (old && Date.now() - old.at <= maxAgeMs) return;
    if (priceFetch.current) return;
    priceFetch.current = fetchPrices()
      // RC2 (M2): kein / unsicherer Kurs → alten Kurs NICHT weiter benutzen (gleich wie Desktop loadPrice)
      .then((p) => { pricesRef.current = p ?? null; setPrices(p ?? null); })
      .catch(() => {})
      .finally(() => { priceFetch.current = null; });
  }, []);

  // r24: schon gespeicherte, bei der Konto-Suche gefundene Pfade (nicht bei jedem Laden neu schreiben)
  const savedFound = useRef(new Set<string>());
  const refreshMeta = useCallback(async (force = false) => {
    if (!session) return;
    // Saldo-Fix: nur ein Ladevorgang; der 30-s-Takt überspringt statt den laufenden zu verwerfen
    return balGate.current.run(() => loadMeta(), force);
  }, [session, refreshPrices]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMeta = async () => {
    if (!session) return;
    // N1 (16.12.): vorgemerkter Nachlauf im alten Gate nach Sperren/Wechsel darf Ladekreis und Fehlerzeile der neuen Wallet nicht anfassen.
    // Vor guard.next(), damit ein alter Nachlauf den laufenden Ladevorgang der neuen Wallet nicht verwirft.
    if (sessionIdRef.current !== session.wallet.id) return;
    // N1b: Sperren und sofort dieselbe Wallet wieder entsperren → alte Sitzung, auch wenn die Wallet-ID gleich ist.
    if (sessionSeq !== sessionSeqRef.current || sessionRef.current !== session) return;
    const id = guard.current.next();
    const loadWid = session.wallet.id; // F2: Ergebnis gilt nur für diese Wallet
    const ok = () => mayCommit(guard.current.isLatest(id), sessionIdRef.current, loadWid) && sessionSeq === sessionSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      // Kurs ist nur Anzeige und darf das Guthaben nicht blockieren
      refreshPrices(55_000);
      // Guthaben = Summe der ausgebbaren UTXOs (inkl. lokaler Korrektur direkt nach dem Senden)
      // r4 (Runde 4): …über Empfangsadresse UND Wechselgeld-Adressen (…/1/i); Gap-Suche je Sitzung einmal
      const ctx = walletCtxOf(session, walletsRef.current);
      const f = await collectFunds(ctx);
      const b = f.sats;
      // r24: neu bei der Konto-Suche gefundene Pfade dauerhaft merken (wie Desktop saveKnown) – nie einen gefundenen Pfad verlieren
      const fresh = f.found.filter((p) => !savedFound.current.has(session.wallet.id + '|' + p));
      if (fresh.length) {
        const wid = session.wallet.id;
        const merged = Array.from(new Set([...(session.wallet.knownPaths ?? []), ...f.found])).slice(0, MAX_EXTRA_PATHS);
        try {
          const next = await mutateWallets((list) => list.map((x) => (x.id === wid ? { ...x, knownPaths: Array.from(new Set([...(x.knownPaths ?? []), ...merged])).slice(0, MAX_EXTRA_PATHS) } : x)));
          // die laufende Sitzung kennt die Pfade schon (Konto-Suche je Sitzung im Speicher); gespeichert für den nächsten Start
          setWallets(next);
          f.found.forEach((p) => savedFound.current.add(wid + '|' + p));
        } catch { /* Speichern fehlgeschlagen: die Sitzung findet die Pfade beim nächsten Laden wieder */ }
      }
      // r2: nur die neueste Antwort zählt (eine ältere, langsame Antwort überschreibt nicht mehr den neuen Stand)
      // Saldo-Fix: vollständig nur, wenn mit allen jetzt gemerkten Pfaden gerechnet wurde
      const nowPaths = walletCtxOf(session, walletsRef.current).extraPaths ?? [];
      const complete = coversPaths([...(ctx.extraPaths ?? []), ...f.found], nowPaths);
      const prevC = lastCompleteRef.current && lastCompleteRef.current.wid === session.wallet.id && lastGoodRef.current ? { sats: lastGoodRef.current.sats, complete: lastCompleteRef.current.complete } : null;
      if (!complete && sessionIdRef.current === loadWid && sessionSeq === sessionSeqRef.current) balGate.current.run(() => loadMeta(), true).catch(() => {});
      if (ok() && shouldCommit(prevC, { sats: b, complete })) {
        const at = Date.now();
        const wid = session.wallet.id;
        lastCompleteRef.current = { wid, complete };
        setSats(b); setBalAt(at); setBalStale(false);
        const wr = session.wallet;
        setReceive(f.receive ?? { address: wr.address, path: wr.path, index: null, rotating: false });
        lastGoodRef.current = { wid, sats: b, at };
        const ls = lastSavedRef.current;
        if (!ls || ls.wid !== wid || ls.sats !== b || at - ls.at >= 5 * 60 * 1000) {
          lastSavedRef.current = { wid, sats: b, at };
          if (complete) saveLastBal(wid, b, at).catch(() => {}); // nur Anzeige beim nächsten Entsperren; nur vollständige Stände
        }
      }
    } catch (e) {
      // Nachtrag 9 (gleich wie Desktop): gab es in dieser Sitzung schon einen VOLLSTÄNDIGEN Stand, bleibt er sichtbar („Stand: hh:mm“,
      // automatischer neuer Versuch über den 30-s-Takt). Nur ohne jeden Stand: Saldo UNBEKANNT (null) – nie 0.
      if (ok()) {
        const lg = lastGoodRef.current;
        if (lg && lg.wid === session.wallet.id) { setSats(lg.sats); setBalAt(lg.at); setBalStale(true); }
        else { setSats(null); setBalAt(null); setBalStale(false); }
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (ok()) setLoading(false);
    }
  };

  const recvBusy = useRef(false);
  const checkReceive = useCallback(async () => {
    if (!session || recvBusy.current) return;
    recvBusy.current = true;
    const wid = session.wallet.id;
    try {
      const r = await checkReceiveSvc(walletCtxOf(session));
      if (r.receive && sessionIdRef.current === wid && sessionRef.current === session) {
        const nr = r.receive;
        setReceive((cur) => (cur && cur.address === nr.address && cur.path === nr.path ? cur : nr));
        if (r.advanced) refreshMeta(true).catch(() => {});
      }
    } catch { /* light check only – the balance is untouched; next try on the next tick */ } finally { recvBusy.current = false; }
  }, [session, refreshMeta]);

  const refreshAll = useCallback(async (force = false) => {
    setChainTick((n) => n + 1);
    await refreshMeta(force);
  }, [refreshMeta]);

  const noteSent = useCallback(
    (totalSats: number) => {
      guard.current.next(); // laufende (alte) Abfragen verwerfen
      setSats((prev) => balanceAfterSend(prev, totalSats));
      setLoading(false);
      afterSendTimers.current.forEach(clearTimeout);
      afterSendTimers.current = AFTER_SEND_REFRESH_MS.map((ms) => setTimeout(() => { refreshAll(true).catch(() => {}); }, ms));
      refreshAll(true).catch(() => {});
    },
    [refreshAll]
  );

  useEffect(() => {
    setSats(null); setBalAt(null); setBalStale(false);
    lastGoodRef.current = null;
    lastCompleteRef.current = null;
    sessionIdRef.current = session ? session.wallet.id : null;
    // F2: Sitzungswechsel → laufende Ladevorgänge der vorigen Wallet verwerfen; die neue Wallet wartet nicht auf deren Ende
    guard.current.next();
    balGate.current = createLoadGate();
    setLoading(false);
    setReceive(session ? { address: session.wallet.address, path: session.wallet.path, index: null, rotating: false } : null);
    if (!session) return;
    // 1.0.5: rotating receive address from the saved cursor right away (no network); the balance load refines it
    let live = true;
    receiveInfoLocal(walletCtxOf(session)).then((ri) => { if (live) setReceive((cur) => (cur && cur.rotating ? cur : ri)); }).catch(() => {});
    // Nachtrag 9: gemerkten Stand sofort zeigen (ohne Netz), danach frisch laden
    const wid = session.wallet.id;
    loadLastBal(wid).then((b) => {
      if (!b || lastGoodRef.current) return; // frischer Stand war schneller
      lastGoodRef.current = { wid, sats: b.sats, at: b.at };
      setSats((cur) => (cur == null ? b.sats : cur)); setBalAt((cur) => (cur == null ? b.at : cur)); setBalStale(true);
    }).catch(() => {});
    refreshMeta(true);
    return () => { live = false; };
  }, [session, refreshMeta]);

  // r2: im Vordergrund alle 30 s aktualisieren, und sofort beim Zurückkehren in die App
  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => {
      if (AppState.currentState === 'active') refreshAll().catch(() => {});
    }, BALANCE_POLL_MS);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') refreshAll().catch(() => {});
    });
    return () => {
      clearInterval(t);
      sub.remove();
      afterSendTimers.current.forEach(clearTimeout);
      afterSendTimers.current = [];
    };
  }, [session, refreshAll]);

  const persist = useCallback(
    async (
      name: string,
      password: string,
      mnemonic: string,
      passphrase: string,
      path = DEFAULT_PATH,
      backupConfirmed = true
    ) => {
      const address = deriveAddress(mnemonic, path, passphrase);
      const w: StoredWallet = {
        id: newWalletId(),
        // r2: kein fester Name mehr ("Kallubi W1" bei jeder Wallet) – leerer Name -> nächste freie Nummer
        name: cleanText(name, 40) || defaultWalletName(walletsForNet(await loadWallets(), getNetwork())),
        address,
        path,
        encryptedMnemonic: await encryptSeedAsync(pack({ mnemonic, passphrase }), password),
        createdAt: Date.now(),
        network: getNetwork(),
        ...(backupConfirmed ? {} : { backupConfirmed: false }),
      };
      await upsertWallet(w);
      setWallets(await loadWallets());
      setSession({ wallet: w, mnemonic, passphrase });
    },
    []
  );

  const createAndUnlock = useCallback(
    async (name: string, password: string, passphrase = '', words: 12 | 24 = 12) => {
      if (pwLength(password) < MIN_PASSWORD) throw new Error('Passwort min. 12 Zeichen');
      const pp = assertNewPassphrase(passphrase); // r22: Leerzeichen am Rand → Fehler (vorher still abgeschnitten)
      const mnemonic = createMnemonic(words);
      await persist(name, password, mnemonic, pp);
      setLastCreatedWords(mnemonic);
    },
    [persist]
  );

  const prepareMnemonic = useCallback((words: 12 | 24 = 12) => createMnemonic(words), []);

  const saveNewWallet = useCallback(
    async (name: string, password: string, passphrase: string, mnemonic: string, backupConfirmed = true) => {
      if (pwLength(password) < MIN_PASSWORD) throw new Error('Passwort min. 12 Zeichen');
      if (!validateMnemonic(mnemonic)) throw new Error('Ungültige Seed-Wörter');
      await persist(name, password, mnemonic, assertNewPassphrase(passphrase), DEFAULT_PATH, backupConfirmed); // r22
      setLastCreatedWords(null);
    },
    [persist]
  );

  const importAndUnlock = useCallback(
    async (
      name: string,
      words: string,
      password: string,
      passphrase = '',
      path = DEFAULT_PATH
    ) => {
      if (pwLength(password) < MIN_PASSWORD) throw new Error('Passwort min. 12 Zeichen');
      if (!validateMnemonic(words)) throw new Error('Ungültige Seed-Wörter');
      const mnemonic = words.trim().toLowerCase().replace(/\s+/g, ' ');
      await persist(name, password, mnemonic, passphrase, path); // r22: Passphrase GENAU wie eingegeben (wie Desktop)
      setLastCreatedWords(null);
      clearClipboardIfSecret(looksLikeSecret).catch(() => {}); // r10: eingefügten Seed nicht in der Zwischenablage lassen
    },
    [persist]
  );

  /**
   * r22 (Freigabe Kallubi 29.11. 11:00): EIN Wiederherstellen = EINE Wallet (wie Desktop). Empfangsadresse = paths[0]; alle anderen beim Scan
   * gefundenen Pfade (knownPaths) werden gemerkt und zählen bei Saldo, „Alles senden“ und Verlauf mit. Passphrase GENAU wie übergeben.
   * Gibt es die Adresse schon (gleiches Netz), wird KEINE zweite Wallet angelegt: die gemerkten Pfade werden dort ergänzt.
   */
  const restoreWallets = useCallback(
    async (name: string, words: string, password: string, passphrase: string, paths: string[], knownPaths: string[] = []) => {
      if (pwLength(password) < MIN_PASSWORD) throw new Error('Passwort min. 12 Zeichen');
      if (!isValidSecret(words)) throw new Error('Ungültige Seed-Wörter'); // r23: auch „electrum:“ + ElectrumSV-Standard-Seed (planImport.secret)
      if (!paths.length) throw new Error('Kein Pfad');
      const mnemonic = words.trim().toLowerCase().replace(/\s+/g, ' ');
      const pp = String(passphrase ?? '');
      const path = paths[0] as string;
      const address = deriveAddress(mnemonic, path, pp);
      const extra = Array.from(new Set([...paths.slice(1), ...knownPaths])).filter((p) => typeof p === 'string' && p !== path && p !== 'wif').slice(0, MAX_EXTRA_PATHS);
      const existing = walletsForNet(await loadWallets(), getNetwork());
      const dupe = existing.find((x) => x.address === address);
      let w: StoredWallet;
      let n = 0;
      if (dupe) {
        const merged = Array.from(new Set([...(dupe.knownPaths ?? []), ...extra])).slice(0, MAX_EXTRA_PATHS);
        const next = await mutateWallets((list) => list.map((x) => (x.id === dupe.id ? { ...x, knownPaths: merged } : x)));
        setWallets(next);
        w = { ...dupe, knownPaths: merged };
      } else {
        w = {
          id: newWalletId(),
          name: cleanText(name, 40) || defaultWalletName(existing),
          address,
          path,
          encryptedMnemonic: await encryptSeedAsync(pack({ mnemonic, passphrase: pp }), password),
          createdAt: Date.now(),
          network: getNetwork(),
          backupConfirmed: true, // wer die Wörter eintippt, hat sie
          ...(extra.length ? { knownPaths: extra } : {}),
        };
        await upsertWallet(w);
        setWallets(await loadWallets());
        n = 1;
      }
      // Bestehende Wallet: Passwort muss zu IHR passen (sonst nicht öffnen)
      if (dupe) {
        const secret = unpack(await pwThrottle.run(dupe.id, () => decryptSeedAsync(dupe.encryptedMnemonic, password))); // wie verifyPassword (mit Bremse)
        assertRecordMatchesSecret(dupe, secret);
        setSession({ wallet: w, mnemonic: secret.mnemonic, passphrase: secret.passphrase });
      } else setSession({ wallet: w, mnemonic, passphrase: pp });
      setLastCreatedWords(null);
      clearClipboardIfSecret(looksLikeSecret).catch(() => {}); // r10
      return n;
    },
    []
  );

  const importBackupFile = useCallback(async (text: string, password: string) => {
    const existing = await loadWallets();
    // R3: Datei-Prüfung rechnet die Ableitung im Hintergrund (nativ/noble-async) – Oberfläche bleibt bedienbar
    const { wallets: fresh, skipped } = await parseImportFileAsync(text, password, existing);
    for (const w of fresh) await upsertWallet({ ...(w as StoredWallet), backupConfirmed: true });
    setWallets(await loadWallets());
    return { count: fresh.length, skipped };
  }, []);

  const markBackupConfirmed = useCallback(async (walletId: string) => {
    // gleiche Seed-Sicherung gilt für alle Wallets desselben Seeds – hier einfach: diese Wallet (r4 Runde 3: nacheinander mit allen Schreibzugriffen)
    const next = await mutateWallets((list) => list.map((w) => (w.id === walletId ? { ...w, backupConfirmed: true } : w)));
    setWallets(next);
    setSession((s) => (s && s.wallet.id === walletId ? { ...s, wallet: { ...s.wallet, backupConfirmed: true } } : s));
  }, []);

  const importKey = useCallback(
    async (name: string, key: string, password: string) => {
      if (pwLength(password) < MIN_PASSWORD) throw new Error('Passwort min. 12 Zeichen');
      const raw = key.trim();
      if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
        try { PrivateKey.fromWif(raw); } catch { throw new Error('Ungültiger Schlüssel'); }
        assertWifNetwork(raw, getNetwork()); // r13: Netz-Versionsbyte (0x80/0xef) muss zum gewählten Netz passen, wie Desktop
      }
      await persist(name, password, raw, '', 'wif');
      setLastCreatedWords(null);
      clearClipboardIfSecret(looksLikeSecret).catch(() => {}); // r10
    },
    [persist]
  );

  /** r4 (Runde 3): Passwort prüfen (Senden-Bestätigung, Seed zeigen, Passwort ändern …) – mit derselben Bremse wie das Entsperren. Gibt das entschlüsselte Geheimnis zurück. */
  const verifyPassword = async (w: StoredWallet, password: string): Promise<string> => {
    // Gleichstand Desktop/PIN: Zähler greift VOR der Entschlüsselung (kein Gratisversuch bei Abbruch).
    return pwThrottle.run(w.id, () => decryptSeedAsync(w.encryptedMnemonic, password));
  };

  const unlock = useCallback(async (id: string, password: string) => {
    const w = (await loadWallets()).find((x) => x.id === id);
    if (!w) throw new Error('Wallet nicht gefunden');
    const plain = await verifyPassword(w, password); // wirft bei falschem Passwort (mit Bremse)
    const secret = unpack(plain);
    // r4 (Runde 3): Datensatz (Adresse/Pfad) muss zum Seed passen, sonst wird nicht entsperrt
    assertRecordMatchesSecret(w, secret);
    let wallet = w;
    if (needsKdfUpgrade(w.encryptedMnemonic)) {
      // Fix 6 + r4: altes v2/v3-Format nach erfolgreichem Entsperren sofort als v4 (scrypt + AES-GCM) neu speichern
      wallet = { ...w, encryptedMnemonic: await encryptSeedAsync(plain, password) };
      await upsertWallet(wallet);
      setWallets(await loadWallets());
    }
    setSession({ wallet, mnemonic: secret.mnemonic, passphrase: secret.passphrase });
  }, []);

  const checkPassword = useCallback(async (id: string, password: string) => {
    const w = (await loadWallets()).find((x) => x.id === id);
    if (!w) throw new Error('Wallet nicht gefunden');
    const secret = unpack(await verifyPassword(w, password));
    assertRecordMatchesSecret(w, secret);
  }, []);

  const changePassword = useCallback(
    async (oldPw: string, newPw: string) => {
      if (!session) throw new Error('Nicht entsperrt');
      if (pwLength(newPw) < MIN_PASSWORD) throw new Error('Neues Passwort min. 12 Zeichen');
      unpack(await verifyPassword(session.wallet, oldPw));
      const next = {
        ...session.wallet,
        encryptedMnemonic: await encryptSeedAsync(
          pack({ mnemonic: session.mnemonic, passphrase: session.passphrase }),
          newPw
        ),
      };
      await upsertWallet(next);
      // r4 (Runde 3): PIN und Fingerabdruck dieser Wallet speichern das ALTE Passwort – nach der Änderung wären sie wertlos/irreführend → entfernen (neu einrichten)
      await pinStore.remove(session.wallet.id).catch(() => {});
      await disableBio(session.wallet.id).catch(() => {});
      setWallets(await loadWallets());
      setSession({ ...session, wallet: next });
    },
    [session]
  );

  /** Seed nur nach korrektem Passwort */
  const revealSeed = useCallback(
    async (password: string) => {
      if (!session) throw new Error('Nicht entsperrt');
      if (!password) throw new Error('Passwort eingeben');
      const secret = unpack(await verifyPassword(session.wallet, password));
      // r23: ElectrumSV-Seed nur als Wörter zeigen (ohne internes „electrum:“) – wie Desktop revealMnemonic
      return isElectrumSecret(secret.mnemonic) ? electrumWords(secret.mnemonic) : secret.mnemonic;
    },
    [session]
  );

  const addPathWallet = useCallback(
    async (path: string, password: string) => {
      if (!session) throw new Error('Nicht entsperrt');
      if (session.wallet.path === 'wif') throw new Error('Schlüssel-Wallets haben keine weiteren Pfade');
      await verifyPassword(session.wallet, password); // Passwort prüfen (mit Bremse)
      const address = deriveAddress(session.mnemonic, path, session.passphrase, walletNet(session.wallet));
      const list = await loadWallets();
      if (list.some((w) => w.address === address && w.path === path)) throw new Error('Diese Adresse ist schon als Wallet gespeichert');
      const w: StoredWallet = {
        id: newWalletId(),
        name: `${session.wallet.name} · ${path}`.slice(0, 60),
        address,
        path,
        encryptedMnemonic: await encryptSeedAsync(pack({ mnemonic: session.mnemonic, passphrase: session.passphrase }), password),
        createdAt: Date.now(),
        network: walletNet(session.wallet),
      };
      await upsertWallet(w);
      setWallets(await loadWallets());
      return w;
    },
    [session]
  );

  const lock = useCallback(() => {
    // r4 (H7): Verweise auf Seed/Passphrase kappen (JS kann Strings nicht sicher überschreiben, aber der Objektgraph wird gekappt),
    // Sitzungsdaten und Entwürfe verwerfen.
    setSession((s) => {
      if (s) { (s as any).mnemonic = ''; (s as any).passphrase = ''; }
      return null;
    });
    guard.current.next(); // F2: laufendes Laden der gesperrten Wallet darf nichts mehr anzeigen
    sessionIdRef.current = null;
    sessionSeqRef.current += 1; // N1b sofort
    clearFundsSession(); // r4 (Runde 4): abgeleitete Schlüssel/Sitzungswissen der Wechselgeld-Kette verwerfen
    setLastCreatedWords(null);
    setSats(null); setBalAt(null); setBalStale(false); lastGoodRef.current = null; // Nachtrag 9
    setDraftRecipient(null);
    flushClipboard().catch(() => {});
  }, []);

  // r2: Auto-Sperre bei Nicht-Bedienung (im Vordergrund)
  useEffect(() => {
    if (!session) return;
    lastActive.current = Date.now();
    const limit = autoLockMin * 60_000;
    const t = limit > 0 ? setInterval(() => {
      if (kdfRunning()) { lastActive.current = Date.now(); return; } // R3: während Ableitung pausiert (Hintergrund-Sperre bleibt)
      if (Date.now() - lastActive.current >= limit) lock();
    }, 15_000) : null;
    return () => {
      if (t) clearInterval(t);
    };
  }, [session, autoLockMin, lock]);

  // 1.0.4 (Karl 11.12.2026): App-Wechsel-Sperre wie HandCash – beim Verlassen der App SOFORT sperren
  // (andere App, Startbildschirm, Bildschirm aus). Ausnahmen nur für App-eigene System-Dialoge
  // (Datei-/Ordner-Auswahl, Teilen, Kamera-Berechtigung, Biometrie, Update-Installation) – siehe services/appLock.ts.
  // Gesperrt wird schon beim Wechsel in den Hintergrund: beim Zurückkommen ist sofort der Sperrbildschirm da
  // (kein Aufblitzen von Guthaben/Seed); die Prüfung beim Zurückkommen ist nur die Absicherung.
  const lastWordsRef = useRef<string | null>(null);
  const autoLockRef = useRef(autoLockMin);
  useEffect(() => { lastWordsRef.current = lastCreatedWords; autoLockRef.current = autoLockMin; }, [lastCreatedWords, autoLockMin]);
  const lockForAppSwitch = useCallback(() => {
    const id = sessionRef.current?.wallet.id ?? null;
    if (!id) return;
    sessionRef.current = null; // sofort – nicht erst beim nächsten Rendern
    setRelockedId(id);
    lock();
  }, [lock]);
  useEffect(() => {
    const ctx = () => ({ hasSession: !!sessionRef.current, onboarding: !!lastWordsRef.current, autoLockMin: autoLockRef.current });
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') {
        if (relock.current.onBackground(ctx()) === 'lock') lockForAppSwitch();
      } else if (st === 'active') {
        if (relock.current.onActive(ctx()) === 'lock') lockForAppSwitch();
        else lastActive.current = Date.now();
      }
    });
    return () => sub.remove();
  }, [lockForAppSwitch]);
  // nach dem Entsperren ist der Hinweis erledigt (Anpassung beim Rendern statt Effekt)
  const [seenSession, setSeenSession] = useState<Session | null>(null);
  if (session !== seenSession) { setSeenSession(session); if (session && relockedId) setRelockedId(null); }

  const remove = useCallback(async (id: string) => {
    await deleteWallet(id);
    removeLastBal(id).catch(() => {}); // Nachtrag 9: gemerkten Stand der gelöschten Wallet entfernen
    setWallets(await loadWallets());
    setSession((s) => (s?.wallet.id === id ? null : s));
  }, []);

  const value = useMemo(
    () => ({
      ready,
      lang,
      setLang,
      wallets,
      network,
      setNetwork,
      session,
      walletCtx: session ? walletCtxOf(session, allWallets) : null,
      lastCreatedWords,
      clearLastCreatedWords: () => setLastCreatedWords(null),
      sats,
      receive,
      checkReceive,
      balAt,
      balStale,
      price,
      prices,
      refreshPrices,
      currency,
      setCurrency,
      hideAmounts,
      setHideAmounts,
      restoreWallets,
      importBackupFile,
      markBackupConfirmed,
      loading,
      error,
      refreshMeta,
      chainTick,
      refreshAll,
      noteSent,
      createAndUnlock,
      prepareMnemonic,
      saveNewWallet,
      advanced,
      setAdvanced,
      autoLockMin,
      setAutoLockMin,
      noteActivity,
      relockedId,
      importAndUnlock,
      importKey,
      unlock,
      checkPassword,
      changePassword,
      revealSeed,
      addPathWallet,
      lock,
      logout: lock,
      remove,
    }),
    [
      ready,
      lang,
      wallets,
      network,
      setNetwork,
      session,
      lastCreatedWords,
      sats,
      receive,
      checkReceive,
      balAt,
      balStale,
      price,
      prices,
      refreshPrices,
      currency,
      setCurrency,
      hideAmounts,
      setHideAmounts,
      restoreWallets,
      importBackupFile,
      markBackupConfirmed,
      loading,
      error,
      refreshMeta,
      chainTick,
      refreshAll,
      noteSent,
      createAndUnlock,
      prepareMnemonic,
      saveNewWallet,
      advanced,
      setAdvanced,
      autoLockMin,
      setAutoLockMin,
      noteActivity,
      relockedId,
      importAndUnlock,
      importKey,
      unlock,
      checkPassword,
      changePassword,
      revealSeed,
      addPathWallet,
      lock,
      remove,
      setLang,
    ]
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet outside provider');
  return ctx;
}
