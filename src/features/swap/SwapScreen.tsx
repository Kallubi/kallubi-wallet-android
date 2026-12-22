/**
 * r2: Tauschen über den Kallubi-Proxy → ChangeNOW (gleiches Design wie Desktop r4).
 * Kein API-Schlüssel in der App. BSV-Einzahlung nur über sendBsv() mit Bestätigung;
 * Adresse + Betrag kommen aus dem Swap-Status (depositFromStatus), nie aus einem Eingabefeld.
 */
import { groupAddress } from '@/services/addressFormat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Keyboard, Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useWallet } from '@/context/WalletContext';
import { colors, mono, radius, themed } from '@/theme/kallubi';
import { Btn, Card, Check, Field, Header, KV, Notice, Screen, ui, Tap } from '@/components/ui';
import { sw, swStatus } from '@/i18n/swap';
import {
  bsvToSats, buildCreate, checkAddress, looksLikeBsvAddress, refundInfo, refundProblem, swapAmountDecimals, checkAmount, checkCreated, checkStatusFor, COINS, createSwapClient, depositFromStatus, ESTIMATE_MAX_AGE_MS, isFinal,
  needsMemo, PROVIDERS, providerFor, SWAP_BASE, SwapConfig, SwapQuote, SwapStatus,
} from '@/services/swap';
import { FEATURES } from '@/config/features';
import { swapValueText } from '@/services/fiat';
import { useReAuth } from '@/components/ReAuth';
import { useR4 } from '@/components/useR4';
import { MASK } from '@/components/Money';
import { loadSwaps, SwapRecord, upsertSwap } from '@/services/swapStore';
import { planSendFee } from '@/services/feePlan';
import { FEE_RATE_DEFAULT } from '@/config/wallet';
import { checkAffordable, newSendTicket, sendBsv } from '@/services/send';
import { activeLockedSats, loadLocks } from '@/services/locks';
import { copyWithAutoClear } from '@/services/clipboard';
import { errText } from '@/i18n/errors';
import { formatBsvDisplay } from '@/services/bsvAmount';
import { checkReceive, ownAddressesLocal, receiveInfoLocal } from '@/services/walletFunds';
import { SWAP_COIN_DATA } from '@/services/swapCoins';
import { CoinPicker } from './CoinPicker';
import { modalCardBox, useModalPad } from '@/components/safe';
import { limitAmountInput } from '@/services/amountInput';
import { lx } from '@/i18n/lang';
import { dateLocale } from '@/i18n/locale';

// UI-Fix 2.12.2026: alle Coins/Netze aus der gemeinsamen Liste (gleich wie Desktop); Anzeige als Auswahlmenü (CoinPicker)
const SYM_COUNT: Record<string, number> = SWAP_COIN_DATA.coins.reduce((m, c) => { m[c.sym] = (m[c.sym] ?? 0) + 1; return m; }, {} as Record<string, number>);
const DEFAULT_COINS = SWAP_COIN_DATA.coins.map((c) => ({
  ...c,
  label: SYM_COUNT[c.sym] > 1 ? c.sym + ' · ' + c.net : c.sym,
  ticker: c.sym,
  network: c.net,
}));
type CoinInfo = (typeof DEFAULT_COINS)[number];

function fmtNum(v: unknown, d = 8): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(d).replace(/\.?0+$/, '') || '0';
}

/** Karl-OK 3.12. 21:39: Hinweis von ChangeNOW (EN-Wortlaut genau wie ChangeNOW, changenow.io/exchange?from=btc&to=bsv, 3.12.2026) – immer sichtbar, wenn das Ziel BSV ist; nicht wegklickbar */
function HashNote({ L, testID }: { L: (k: any) => string; testID: string }) {
  return (
    <View testID={testID} style={styles.hashNote}>
      <View style={styles.hashRow}>
        <Ionicons name="information-circle-outline" size={18} color={colors.gold} style={{ marginTop: 1 }} />
        <Text style={styles.hashText}>{L('swHashNote')}</Text>
      </View>
      <Text style={styles.hashSrc}>{L('swHashSrc')}</Text>
    </View>
  );
}

export default function SwapScreen() {
  const modalPad = useModalPad(); // UI-Fix 2.12.: Dialoge frei von Status-/Navigationsleiste
  const { session, walletCtx, lang, sats, refreshMeta, prices, currency, hideAmounts, network, receive } = useWallet();
  const R = useR4();
  const { ask: askReAuth, node: reAuthNode } = useReAuth();
  const [base] = useState(SWAP_BASE);
  const client = useMemo(() => createSwapClient(undefined, base), [base]);
  const L = (k: Parameters<typeof sw>[1], v?: Record<string, string | number>) => sw(lang, k, v);
  const own = session?.wallet.address ?? ''; // wallet identity: refund for sell, Spar-Tresor locks, swap records
  // 1.0.5: a buy pays out to the current rotating receive address (same as the Receive screen)
  const payoutShown = receive && receive.rotating && receive.address ? receive.address : own;
  /** every own address right now (main, rotated receive up to cursor+gap, change, known paths) – no network */
  const ownNow = async (): Promise<Set<string>> => {
    const set = new Set<string>(own ? [own] : []);
    const c = ctxRef.current;
    if (c) { try { (await ownAddressesLocal(c)).forEach((a) => set.add(a)); } catch { /* main address at least */ } }
    return set;
  };
  /** payout for a new buy: light chain check first; on error the last known receive address (always an own address) */
  const payoutNow = async (mineNow: Set<string>): Promise<string> => {
    const c = ctxRef.current;
    if (!c) return own;
    let a = '';
    try { a = (await checkReceive(c)).receive?.address ?? ''; } catch { try { a = (await receiveInfoLocal(c)).address; } catch { a = ''; } }
    return a && mineNow.has(a) ? a : own;
  };
  // Karl-OK B2: alle eigenen Adressen (ohne Netz) – im Rückerstattungs-/Zielfeld abgelehnt
  const [mine, setMine] = useState<string[]>([]);
  const ctxRef = useRef(walletCtx); ctxRef.current = walletCtx;
  const nKnown = session?.wallet.knownPaths?.length ?? 0;
  useEffect(() => {
    let live = true;
    setMine(own ? [own] : []);
    const t = setTimeout(() => { const c = ctxRef.current; if (c) ownAddressesLocal(c).then((l) => { if (live) setMine(l); }, () => {}); }, 50);
    return () => { live = false; clearTimeout(t); };
  }, [session?.wallet.id, nKnown, own]);

  const [cfg, setCfg] = useState<SwapConfig | null>(null);
  const [cfgErr, setCfgErr] = useState<'notconf' | 'offline' | null>(null);
  const [dir, setDir] = useState<'out' | 'in'>('in');
  const [coinSel, setCoin] = useState('btc');
  const [amount, setAmount] = useState('');
  const [dest, setDest] = useState('');
  const [refund, setRefund] = useState('');
  const [agree, setAgree] = useState(false);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [history, setHistory] = useState<SwapRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<SwapStatus | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [payInfo, setPayInfo] = useState<{ address: string; satoshis: number; fee: number } | null>(null);
  const [paying, setPaying] = useState(false);
  const [copied, setCopied] = useState(false);
  const qSeq = useRef(0);
  const quoteAt = useRef(0);
  const creatingRef = useRef(false);
  const payTicket = useRef<string | null>(null); // RC2 (M1): Einmal-Kennung der bestätigten Zahlung
  const payingRef = useRef(false); // RC2 (M1): Sperre „Bezahlen läuft“

  const coins: CoinInfo[] = useMemo(() => {
    // Anzeige-Namen fest in der App; der Server bestimmt nur, welche Coins gerade gehen
    const ids = (cfg?.coins ?? []).map((c) => c.id).filter((id) => id !== 'bsv' && COINS[id]);
    const base = dir === 'out' ? DEFAULT_COINS.filter((c) => !!c.xc) : DEFAULT_COINS; // Verkauf (Exolix) nur Coins mit Exolix-Zuordnung
    const list = ids.length ? base.filter((c) => ids.includes(c.id)) : base;
    return list.length ? list : base;
  }, [cfg, dir]);
  const ci = coins.find((c) => c.id === coinSel) ?? coins[0];
  // UI-Fix 2.12.: wirksame Coin = die angezeigte (nie eine, die der Server gerade nicht anbietet)
  const coin = ci?.id ?? coinSel;
  const tick = (id: string) => (id === 'bsv' ? 'BSV' : DEFAULT_COINS.find((c) => c.id === id)?.label ?? id.toUpperCase());
  const from = dir === 'out' ? 'bsv' : coin;
  const to = dir === 'out' ? coin : 'bsv';
  const demo = !!cfg?.demo;
  // Prüfer A3: wie Desktop – BSV 8 Stellen, fremder Coin laut Liste, höchstens 8 (z. B. USDT 6)
  const amtDec = swapAmountDecimals(dir, coin);
  const sellOn = FEATURES.SELL && !!cfg?.sellEnabled;
  const prov = providerFor(from);
  const P = PROVIDERS[prov];
  const inactive = quote?.active === false;
  const active = history.find((h) => h.id === activeId) ?? null;

  const loadCfg = useCallback(async () => {
    try {
      const c = await client.config();
      setCfg(c);
      setCfgErr(c.configured === false ? 'notconf' : null);
    } catch (e: any) {
      setCfg(null);
      setCfgErr(String(e?.code || e?.message || '').includes('swap_not_configured') ? 'notconf' : 'offline');
    }
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      loadCfg();
      loadSwaps().then((l) => {
        setHistory(l);
        setActiveId((cur) => cur ?? l.find((x) => !isFinal(x.status))?.id ?? null);
      });
    }, [loadCfg])
  );

  // Schätzung (verzögert)
  useEffect(() => {
    const seq = ++qSeq.current;
    setQuote(null);
    if (!cfg || cfgErr) return;
    let amt: string;
    try {
      amt = checkAmount(amount, from);
    } catch {
      return;
    }
    const tm = setTimeout(async () => {
      setQuoting(true);
      try {
        const q = await client.quote(from, to, amt);
        if (seq === qSeq.current) { quoteAt.current = Date.now(); setQuote(q); }
      } catch (e) {
        if (seq === qSeq.current) setErr(errText(lang, e));
      } finally {
        if (seq === qSeq.current) setQuoting(false);
      }
    }, 600);
    return () => clearTimeout(tm);
  }, [amount, from, to, cfg, cfgErr]);

  const refreshStatus = useCallback(async (id: string) => {
    try {
      const recNow = (await loadSwaps()).find((x) => x.id === id);
      const st = checkStatusFor(await client.status(id, recNow?.provider ?? 'changenow'), id, await ownNow());
      setStatus(st);
      const rec = (await loadSwaps()).find((x) => x.id === id);
      if (rec && st.status && st.status !== rec.status) setHistory(await upsertSwap({ ...rec, status: st.status }));
    } catch (e) {
      setErr(errText(lang, e));
    }
  }, [client]);

  // Status alle 20 s prüfen, solange der Tausch nicht fertig ist und die App im Vordergrund ist
  useEffect(() => {
    if (!activeId) return;
    refreshStatus(activeId);
    const tm = setInterval(() => {
      if (AppState.currentState === 'active' && !isFinal(status?.status)) refreshStatus(activeId);
    }, 20_000);
    return () => clearInterval(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  if (!session) return null;

  const create = async () => {
    Keyboard.dismiss(); // Betrag/Adresse eingegeben: Tastatur zu, bevor Ergebnis/Einzahlungsansicht kommt
    setErr(null);
    // r4 Buy-Runde: Kauf nur im Mainnet; Verkauf nur, wenn Build-Flag UND Proxy ihn freigeben (nie über einen alten Zustand)
    if (creatingRef.current) return;
    if (network !== 'main') return setErr(lx(lang, "inline.swapscreen.01", ('Kaufen ist nur im Mainnet möglich.'), ('Buying is only available on Mainnet.')));
    if (dir === 'out' && !sellOn) return setErr(lx(lang, "inline.swapscreen.02", ('Verkaufen ist nicht verfügbar.'), ('Selling is not available.')));
    if (!agree) return setErr(L('swErrAgree'));
    let amt: string;
    try {
      amt = checkAmount(amount, from);
    } catch {
      return setErr(L('swErrAmt'));
    }
    if (dir === 'out') {
      if (dest.trim() === own || mine.includes(dest.trim())) return setErr(L('swErrOwn'));
      if (!checkAddress(dest.trim(), coin)) return setErr(looksLikeBsvAddress(dest) ? L('swErrIsBsv', { c: tick(coin) }) : L('swErrAddr', { c: tick(coin) }));
      if (sats != null && bsvToSats(amt) > sats) return setErr(L('swErrBal'));
    } else if (!refund.trim()) {
      return setErr(L('swErrRefundReq', { c: tick(coin) })); // RC1: Pflichtfeld (gleich wie Desktop)
    } else if (refundProblem(refund, coin, mine) === 'own') {
      // Karl-OK B2: eigene Wallet-Adresse nie als Rückerstattung (BSV „1…“ gilt formal auch als BTC/BCH-Altadresse)
      return setErr(L('swErrRefundMine', { c: tick(coin) }));
    } else if (!checkAddress(refund.trim(), coin)) {
      // R3 (Punkt 11): eigene, klare Meldung, wenn eine BSV-Adresse eingetragen wurde (Prüfung selbst unverändert)
      return setErr(looksLikeBsvAddress(refund) ? L('swErrIsBsv', { c: tick(coin) }) : L('swErrRefund', { c: tick(coin) }));
    }
    if (inactive) return setErr(R('swInactive'));
    if (!quote || quoting) return setErr(L('swNoQuote'));
    if (Date.now() - quoteAt.current > ESTIMATE_MAX_AGE_MS) return setErr(L('swQuoteOld'));
    if (!(Number(quote.toAmount) > 0)) return setErr(L('swNoQuote'));
    if (quote?.belowMin) return setErr(L('swErrMin', { m: fmtNum(quote.minAmount) + ' ' + tick(from) }));
    creatingRef.current = true;
    setCreating(true);
    try {
      const mineNow = await ownNow();
      if (dir === 'out' && mineNow.has(dest.trim())) throw new Error(L('swErrOwn'));
      if (dir !== 'out' && refundProblem(refund, coin, mineNow) === 'own') throw new Error(L('swErrRefundMine', { c: tick(coin) }));
      const payTo = to === 'bsv' ? await payoutNow(mineNow) : own; // sell (off in this build): refund stays the main address
      const body = buildCreate({ from, to, amount: amt, address: dest, refundAddress: refund }, payTo, network, mineNow);
      const res = await client.create(body);
      checkCreated(res, body);
      const rec: SwapRecord = {
        id: res.id, from, to, amount: amt, toAmount: res.toAmount != null ? String(res.toAmount) : quote?.toAmount != null ? String(quote.toAmount) : undefined,
        payout: body.address, refund: body.refundAddress, payinAddress: res.payinAddress, payinExtraId: res.payinExtraId ?? null,
        sats: from === 'bsv' ? bsvToSats(amt) : undefined, status: 'new', demo: !!res.demo, createdAt: Date.now(), provider: res.provider ?? prov,
      };
      setHistory(await upsertSwap(rec));
      setActiveId(res.id);
      setStatus(null);
      setAmount('');
      setDest('');
      setRefund('');
    } catch (e) {
      setErr(errText(lang, e));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const preparePay = async () => {
    Keyboard.dismiss();
    if (!active) return;
    setErr(null);
    try {
      if (active.demo) throw new Error(L('swDemoPay'));
      if (!sellOn || active.from !== 'bsv') throw new Error('Swap: sell_disabled');
      const st = checkStatusFor(await client.status(active.id, active.provider ?? 'changenow'), active.id, await ownNow());
      const dep = depositFromStatus(st, own, { payinAddress: active.payinAddress, sats: active.sats });
      const plan = await planSendFee(walletCtx!, dep.satoshis, 1, FEE_RATE_DEFAULT);
      const locked = activeLockedSats(await loadLocks(), own);
      if (sats != null) checkAffordable(sats, locked, dep.satoshis + plan.fee);
      setPayInfo({ ...dep, fee: plan.fee });
      payTicket.current = newSendTicket();
      setPayOpen(true);
    } catch (e) {
      setErr(errText(lang, e));
    }
  };

  const doPay = async () => {
    if (!active || !payInfo) return;
    // RC2 (M1): zweiter Tipp, solange der erste läuft → nichts tun (gleich wie Senden)
    if (payingRef.current) return;
    payingRef.current = true;
    try { await doPayOnce(); } finally { payingRef.current = false; }
  };
  const doPayOnce = async () => {
    if (!active || !payInfo) return;
    Keyboard.dismiss();
    setPayOpen(false);
    if (!(await askReAuth())) { setPayOpen(true); setErr(R('lkSendCancelled')); return; }
    setPaying(true);
    try {
      // nochmal frisch prüfen, direkt vor dem Senden
      if (!sellOn) throw new Error('Swap: sell_disabled');
      const st = checkStatusFor(await client.status(active.id, active.provider ?? 'changenow'), active.id, await ownNow());
      const dep = depositFromStatus(st, own, { payinAddress: active.payinAddress, sats: active.sats });
      if (dep.address !== payInfo.address || dep.satoshis !== payInfo.satoshis) throw new Error('Swap: Daten haben sich geändert – abgebrochen');
      const res = await sendBsv({
        mnemonic: session.mnemonic, passphrase: session.passphrase, fromAddress: own, path: session.wallet.path, extraPaths: session.wallet.knownPaths,
        toAddress: dep.address, amountBsv: dep.satoshis / 1e8, feeSats: payInfo.fee,
        recipients: [{ address: dep.address, sats: dep.satoshis }],
        reservedSats: activeLockedSats(await loadLocks(), own),
        ticket: payTicket.current ?? undefined, // RC2 (M1): nur einmal verwendbar
      });
      setHistory(await upsertSwap({ ...active, depositTxid: res.txid }));
      setPayOpen(false);
      refreshMeta(true).catch(() => {});
    } catch (e) {
      setErr(errText(lang, e));
      setPayOpen(false);
    } finally {
      setPaying(false);
    }
  };

  const stName = status?.status ?? active?.status ?? 'new';

  return (
    <Screen testID="swap" kbBar={<Btn testID="swap-create-kb" title={L('swCreate')} busy={creating} disabled={!!cfgErr || !cfg || inactive} onPress={create} />}>
      <Header title={sellOn ? (lx(lang, "inline.swapscreen.03", ('Tauschen'), ('Swap'))) : R('swBuyTitle')} sub={sellOn ? L('swSub') : R('swBuyOnly')} />
      <Notice kind="info" title={R('swThird', { p: P.name })} testID="swap-third">{R('swThirdNote', { p: P.name })}</Notice>
      {demo ? <Notice kind="warn" title={L('swDemo')} testID="swap-demo">{L('swHintDemo')}</Notice> : null}
      {cfgErr ? (
        <Notice kind={cfgErr === 'offline' ? 'danger' : 'warn'} testID="swap-unavailable">
          {cfgErr === 'notconf' ? L('swNotConf') : L('swOffline')}
        </Notice>
      ) : !cfg ? (
        <Notice kind="info">{L('swLoading')}</Notice>
      ) : null}

      {active ? (
        <Card testID="swap-active" style={{ borderColor: colors.goldSoft }}>
          <View style={styles.rowBetween}>
            <Text style={styles.kicker}>{L('swActiveT')}</Text>
            <Text style={[styles.badge, isFinal(stName) && { color: stName === 'finished' ? colors.ok : colors.danger }]}>{swStatus(lang, stName)}</Text>
          </View>
          <Text style={styles.pair}>{fmtNum(active.amount)} {tick(active.from)} → {active.toAmount ? '≈ ' + fmtNum(active.toAmount) + ' ' : ''}{tick(active.to)}</Text>
          <KV k="ID" v={active.id} monoV />
          {active.to === 'bsv' ? <HashNote L={L} testID="swap-hash-note-active" /> : null}
          {!isFinal(stName) && !active.depositTxid ? (
            <>
              <Text style={styles.label}>{L('swDepAmt')}</Text>
              <Text style={styles.big}>{fmtNum(active.amount)} {tick(active.from)}</Text>
              <Text style={styles.label}>{L('swDepAddr')}</Text>
              <Text style={styles.addr} selectable={!active.demo}>{active.payinAddress}</Text>
              {active.payinExtraId ? (
                <Notice kind="danger" title={'⚠ ' + L('swMemoT')} testID="swap-memo">
                  <View style={{ gap: 8 }}>
                    <Text style={styles.bullet}>{L('swMemoBody', { c: tick(active.from), m: active.payinExtraId })}</Text>
                    <Text style={styles.addr} selectable={!active.demo}>{active.payinExtraId}</Text>
                    <Btn kind="ghost" small title={L('swMemoCopy')} disabled={active.demo} onPress={async () => { await copyWithAutoClear(String(active.payinExtraId)); }} />
                  </View>
                </Notice>
              ) : null}
            </>
          ) : null}
          <KV k={L('swGetTo')} v={groupAddress(active.payout)} monoV />
          {active.depositTxid ? <Text style={ui.hint}>{L('swDepTx', { t: active.depositTxid.slice(0, 16) + '…' })}</Text> : null}
          {active.demo ? <Notice kind="warn">{L('swDemoPay')}</Notice> : null}
          {!isFinal(stName) && !active.depositTxid ? (
            active.from === 'bsv' ? (
              <>
                <Btn testID="swap-pay" title={L('swPay')} disabled={active.demo} onPress={preparePay} />
                <Text style={ui.hint}>{active.demo ? L('swHintDemo') : L('swHintOut')}</Text>
              </>
            ) : (
              <>
                <Btn kind="ghost" title={copied ? '✓' : L('swCopyAddr')} disabled={active.demo} onPress={async () => { await copyWithAutoClear(active.payinAddress); setCopied(true); }} />
                <Text style={ui.hint}>{L('swHintIn', { c: tick(active.from), n: DEFAULT_COINS.find((c) => c.id === active.from)?.network ?? '' })}</Text>
              </>
            )
          ) : active.depositTxid && !isFinal(stName) ? (
            <Text style={ui.hint}>{L('swHintOutSent')}</Text>
          ) : null}
          <View style={ui.row}>
            <Btn small kind="ghost" style={{ flex: 1 }} title={L('swRefresh')} onPress={() => refreshStatus(active.id)} />
            <Btn small kind="ghost" style={{ flex: 1 }} title={R('swOpenP', { p: PROVIDERS[active.provider ?? 'changenow'].name })} disabled={active.demo}
              onPress={() => Linking.openURL(PROVIDERS[active.provider ?? 'changenow'].txUrl(active.id))} />
          </View>
          <Btn kind="link" title={L('swClose')} onPress={() => { setActiveId(null); setStatus(null); }} />
        </Card>
      ) : null}

      <Card testID="swap-form" style={cfgErr ? { opacity: 0.5 } : undefined}>
        {sellOn ? (
        <View style={styles.seg}>
          {(['in', 'out'] as const).map((d) => (
            <Tap key={d} testID={'swap-dir-' + d} style={[styles.segBtn, dir === d && styles.segOn]} onPress={() => { setDir(d); setErr(null); }}>
              <Text style={[styles.segText, dir === d && styles.segTextOn]}>{d === 'out' ? R('swDirSell') : R('swDirBuy')}</Text>
            </Tap>
          ))}
        </View>
        ) : null}
        <Text style={styles.label}>{L('swCoin')}</Text>
        <CoinPicker coins={coins} value={ci?.id ?? coin} onChange={(id) => { setCoin(id); setErr(null); }} lang={lang} />
        <Field testID="swap-amount" label={dir === 'out' ? L('swAmtOut') : L('swAmtIn', { c: tick(coin) })} value={amount}
          onChangeText={(v) => setAmount((p) => limitAmountInput(v, amtDec, p, true))} keyboardType="decimal-pad" placeholder="0.0" style={{ fontFamily: mono, fontSize: 18 }} />
        {/* Vorschlag Kaufen-Tastatur: kurze Schätzzeile direkt unter dem Betrag (bleibt bei offener Tastatur sichtbar); die volle Schätzung unten bleibt */}
        {quote && !inactive && !quoting ? (
          <Text style={ui.hint} testID="swap-quote-inline" numberOfLines={1}>≈ {fmtNum(quote.toAmount)} {tick(to)}</Text>
        ) : null}
        {dir !== 'out' ? <HashNote L={L} testID="swap-hash-note" /> : null}
        {dir === 'out' ? (
          <>
            <Field testID="swap-dest" label={L('swDest', { c: ci?.label ?? '' })} value={dest} onChangeText={setDest} mono placeholder="…" />
            <Text style={ui.hint}>↩ {L('swRefundOwn')}</Text>
          </>
        ) : (
          <>
            <Text style={styles.label}>{L('swPayout')}</Text>
            <Text style={styles.addr} testID="swap-payout-addr">{payoutShown}</Text>
            <Field testID="swap-refund" label={L('swRefund', { c: tick(coin) })} value={refund} onChangeText={setRefund} mono placeholder="…" />
            {(() => {
              const ri = refundInfo(coin);
              if (!ri) return null;
              const x = ri.prefixes.length ? L('swRefundHintEx', { p: ri.prefixes.join(', ').replace(/, ([^,]*)$/, ' ' + L('swOr') + ' $1') }) : '';
              return <Text style={ui.hint} testID="swap-refund-hint">{L('swRefundHint', { c: ri.sym, n: ri.net, x })}</Text>;
            })()}
            {(() => {
              const pr = refundProblem(refund, coin, mine);
              if (pr === 'own') return <Text style={ui.err} testID="swap-refund-mine">{L('swErrRefundMine', { c: tick(coin) })}</Text>;
              if (pr === 'bsv') return <Text style={ui.err} testID="swap-refund-isbsv">{L('swErrIsBsv', { c: tick(coin) })}</Text>;
              return null;
            })()}
            {needsMemo(coin) ? <Text style={ui.hint} testID="swap-refund-memo">⚠ {L('swRefundMemoHint', { c: tick(coin) })}</Text> : null}
          </>
        )}

        <View style={styles.quote} testID="swap-quote">
          <Text style={styles.kicker}>{L('swEstimate')}</Text>
          {quoting ? <Text style={ui.hint}>{L('swQuoteWait')}</Text> : null}
          {!quoting && !quote ? <Text style={ui.hint}>{L('swNoQuote')}</Text> : null}
          {inactive ? <Text style={ui.err} testID="swap-inactive">{R('swInactive')}</Text> : null}
          {quote && !inactive ? (
            <>
              <KV k={L('swYouSend')} v={`${fmtNum(quote.fromAmount ?? amount)} ${tick(from)}`} />
              <KV k={L('swYouGet')} v={`${fmtNum(quote.toAmount)} ${tick(to)}`} strong />
              {(() => {
                const bsvAmt = from === 'bsv' ? Number(quote.fromAmount ?? amount) : Number(quote.toAmount);
                // R3 (Punkt 12): USD immer zusätzlich zur gewählten Währung, z. B. „≈ 10.03 $ · 8.71 €“ (Live-Kurs)
                const f = Number.isFinite(bsvAmt) && bsvAmt > 0 ? (hideAmounts ? '≈ ' + MASK : swapValueText(Math.round(bsvAmt * 1e8), prices, currency, lang)) : null;
                return f ? <KV k={lx(lang, "inline.swapscreen.04", ('Wert (BSV-Seite)'), ('Value (BSV side)'))} v={f} /> : null;
              })()}
              <KV k={L('swMin')} v={quote.minAmount != null ? `${fmtNum(quote.minAmount)} ${tick(from)}` : '—'} />
              <KV k={L('swTime')} v={quote.speed ? L('swMinutes', { t: String(quote.speed).replace('-', '–') }) : '—'} />
              {quote.belowMin ? <Text style={ui.err}>{L('swErrMin', { m: fmtNum(quote.minAmount) + ' ' + tick(from) })}</Text> : null}
              {quote.warning ? <Text style={ui.hint}>⚠ {String(quote.warning).slice(0, 200)}</Text> : null}
            </>
          ) : null}
          <Text style={ui.hint}>{L('swRateNote')}</Text>
          {dir === 'out' ? <Text style={ui.hint} testID="swap-sell-conf">{R('swSellConf')}</Text> : null}
        </View>

        <Check testID="swap-agree" label={R('swAgreeP', { p: P.name })} value={agree} onChange={setAgree} />
        <View style={[ui.row, { flexWrap: 'wrap' }]}>
          <Btn kind="link" title={P.name + ' · ' + L('swTerms') + ' ↗'} onPress={() => Linking.openURL(P.terms)} />
          <Btn kind="link" title={L('swAml') + ' ↗'} onPress={() => Linking.openURL(P.aml)} />
        </View>
        <Btn testID="swap-create" title={L('swCreate')} busy={creating} disabled={!!cfgErr || !cfg || inactive} onPress={create} />
        {err ? <Text style={ui.err} testID="swap-error">{err}</Text> : null}
      </Card>

      <Notice kind="info" title={L('swInfoT')}>
        <View style={{ gap: 4 }}>
          {(['swInfo1', 'swInfo2', 'swInfo3', 'swInfo4'] as const).map((k) => <Text key={k} style={styles.bullet}>• {L(k, { p: sellOn ? (lx(lang, "inline.swapscreen.05", ('Kauf: ChangeNOW, Verkauf: Exolix'), ('buying: ChangeNOW, selling: Exolix'))) : 'ChangeNOW' })}</Text>)}
        </View>
      </Notice>

      <Card>
        <Text style={styles.kicker}>{L('swHist')}</Text>
        {history.length === 0 ? <Text style={ui.hint}>{L('swHistEmpty')}</Text> : null}
        {history.map((h) => (
          <Tap key={h.id} style={styles.hist} onPress={() => { Keyboard.dismiss(); setActiveId(h.id); }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.histT}>{fmtNum(h.amount)} {tick(h.from)} → {tick(h.to)}{h.demo ? ' · DEMO' : ''}</Text>
              <Text style={ui.hint}>{new Date(h.createdAt).toLocaleString(dateLocale(lang))} · {h.id}</Text>
            </View>
            <Text style={styles.badge}>{swStatus(lang, h.status)}</Text>
          </Tap>
        ))}
      </Card>

      {reAuthNode}

      <Modal visible={payOpen} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={() => !paying && setPayOpen(false)}>
        <View style={[styles.modalBg, modalPad]}>
          <View style={[styles.modalCard, modalCardBox]} testID="swap-pay-confirm">
            <Text style={styles.modalTitle}>{L('swPayTitle')}</Text>
            <Text style={ui.hint}>{L('swPayBody')}</Text>
            {payInfo ? (
              <>
                <Text style={styles.label}>{L('swDepAddr')}</Text>
                <Text style={styles.addr}>{payInfo.address}</Text>
                <KV k={L('swDepAmt')} v={`${formatBsvDisplay(payInfo.satoshis, lang)} BSV`} strong />
                <KV k={lx(lang, "inline.swapscreen.06", ('Netzgebühr (Auto)'), ('Network fee (auto)'))} v={`${payInfo.fee} sats`} />
              </>
            ) : null}
            <View style={ui.row}>
              <Btn kind="ghost" style={{ flex: 1 }} title={lx(lang, "inline.index.15", ('Abbrechen'), ('Cancel'))} disabled={paying} onPress={() => setPayOpen(false)} />
              <Btn style={{ flex: 1 }} title={lx(lang, "inline.swapscreen.07", ('Jetzt senden'), ('Send now'))} busy={paying} onPress={doPay} />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  hashNote: { borderWidth: 1, borderColor: colors.gold, borderRadius: Math.min(radius, 12), padding: 10, gap: 4, marginTop: 2, marginBottom: 4 },
  hashRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  hashText: { flex: 1, flexShrink: 1, color: colors.text, fontSize: 13, lineHeight: 18 },
  hashSrc: { color: colors.muted, fontSize: 11, marginLeft: 26 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kicker: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  badge: { color: colors.goldText, fontSize: 12, fontWeight: '800' },
  pair: { color: colors.text, fontSize: 18, fontWeight: '800' },
  big: { color: colors.goldText, fontSize: 22, fontWeight: '800', fontFamily: mono },
  addr: { color: colors.text, fontFamily: mono, fontSize: 13, lineHeight: 19, backgroundColor: colors.input, borderRadius: 10, padding: 10, borderWidth: 1, borderColor: colors.cardBorder },
  seg: { flexDirection: 'row', backgroundColor: colors.card2, borderRadius: 12, borderWidth: 1, borderColor: colors.cardBorder, padding: 4, gap: 4 },
  segBtn: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
  segOn: { backgroundColor: colors.goldTint, borderWidth: 1, borderColor: colors.goldSoft },
  segText: { color: colors.muted, fontWeight: '700', fontSize: 13 },
  segTextOn: { color: colors.goldText },
  quote: { backgroundColor: colors.card2, borderRadius: 12, borderWidth: 1, borderColor: colors.cardBorder, padding: 12, gap: 4 },
  bullet: { color: colors.text, fontSize: 13, lineHeight: 19 },
  hist: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
  histT: { color: colors.text, fontWeight: '700' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center' },
  modalCard: { backgroundColor: colors.panel, borderRadius: radius, borderWidth: 1, borderColor: colors.cardBorder, padding: 18, gap: 12 },
  modalTitle: { color: colors.text, fontSize: 20, fontWeight: '800' },
}));
