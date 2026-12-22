import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, Modal, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { withSystemDialog } from '@/services/appLock';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useWallet } from '@/context/WalletContext';
import { bsvToSats, checkAffordable, computeTotals, isValidAddress, newSendTicket, Recipient, recipientsFromParams, sendBsv } from '@/services/send';
import { activeLockedSats, loadLocks } from '@/services/locks';
import { colors, mono, radius, themed } from '@/theme/kallubi';
import { Btn, Card, Chip, Field, KV, Screen, ui, Tap } from '@/components/ui';
import { useT, bookError } from '@/i18n';
import { DUST_LIMIT_SATS, MAX_FEE_RATE, MAX_FEE_SATS, MIN_FEE_RATE, MIN_FEE_SATS } from '@/config/wallet';
import { txExplorerUrl } from '@/services/network';
import { walletNet } from '@/services/storage';
import { parseCustomRate, estimateSize } from '@/services/fee';
import { FeePlan, maxForSend, planSendFee } from '@/services/feePlan';
import { changeBaseFor } from '@/services/hdChange';
import { Contact, findByAddress, sortContacts } from '@/services/addressbook';
import { addContact, loadContacts } from '@/services/addressbookStore';
import { copyWithAutoClear } from '@/services/clipboard';
import { takeDraftRecipient } from '@/services/draft';
import { groupAddress, listAddress } from '@/services/addressFormat';
import { sendWarnings } from '@/services/sendWarn';
import { errText } from '@/i18n/errors';
import { buildFeeOptions, DEFAULT_TIER, effectivePolicyRate, feeWarning, FeeTier, tierRate } from '@/services/feeHelper';
import { parseScanData } from '@/services/bip21';
import { approxFiat } from '@/services/fiat';
import { MASK } from '@/components/Money';
import { formatBsvDisplay, satsToBsvStr } from '@/services/bsvAmount';
import { AMOUNT_UNITS, AmountUnit, DEFAULT_SEND_UNIT, amountErrText, amountInputText, fiatRateFor, limitAmountInput, maxDecimals, isFiatUnit, parseAmount, parseSendAmount } from '@/services/amountInput';
import { getSendUnitPref, setSendUnitPref } from '@/services/settings';
import { useReAuth } from '@/components/ReAuth';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { useR4 } from '@/components/useR4';
import { modalCardBox, useModalPad } from '@/components/safe';
import { lx } from '@/i18n/lang';
import { numLocale } from '@/i18n/locale';

const UNIT_LABEL: Record<AmountUnit, string> = { sats: 'sats', bsv: 'BSV', usd: '≈ USD', eur: '≈ EUR' };

/** r4: strenge Betragseingabe (kein Hex/Exponent, ≤ 8 Stellen); ungültig → NaN */
function strictBsv(v: string): number { const n = bsvToSats(v); return Number.isFinite(n) ? n / 1e8 : NaN; }

function shortAddr(a: string) {
  return listAddress(a); // nur Listen; verbindliche Ansichten zeigen die ganze Adresse
}

type Sent = { txid: string; feeSats: number; outSats: number; to: Recipient[] };
type FeeMode = FeeTier | 'custom';

export default function SendScreen() {
  const narrowScreen = useWindowDimensions().width < 340;
  const modalPad = useModalPad(); // UI-Fix 2.12.: Dialoge frei von Status-/Navigationsleiste
  useObscuredTouchGuard();
  const { session, walletCtx, sats, noteSent, lang, advanced, prices, refreshPrices, currency, hideAmounts } = useWallet();
  const t = useT();
  const R = useR4();
  const { ask: askReAuth, node: reAuthNode } = useReAuth();
  const [policyRate] = useState(effectivePolicyRate(null));
    const [reqNote, setReqNote] = useState<string | null>(null);
  const [to, setTo] = useState('');
  // K-9 + K-12: Eingabe in sats, BSV, USD oder EUR (wie Desktop). `amount` (BSV-Text) wird daraus abgeleitet – alle
  // weiteren Rechnungen bleiben unverändert und bekommen immer ganze sats.
  const [extras, setExtras] = useState<{ address: string; amount: string; unit: AmountUnit; hint?: string | null }[]>([]);
  const [amtText, setAmtText] = useState('');
  const [unit, setUnit] = useState<AmountUnit>(DEFAULT_SEND_UNIT);
  const unitTouched = useRef(false);
  const [unitHint, setUnitHint] = useState<string | null>(null);
  const isMain = !!session && walletNet(session.wallet) === 'main';
  const rateFor = (u: AmountUnit) => fiatRateFor(u, prices, isMain);
  const sendAmountOf = (text: string, u: AmountUnit) => parseSendAmount(text, u, rateFor(u), prices?.at ?? 0);
  const amtRes = sendAmountOf(amtText, unit);
  const amount = amtRes.ok ? satsToBsvStr(amtRes.sats) : '';
  const rowBsv = (x: { amount: string; unit: AmountUnit }) => { const r = sendAmountOf(x.amount, x.unit); return r.ok ? satsToBsvStr(r.sats) : ''; };
  /** Genaue sats eintragen (Max, Zahlungsanfrage): in USD/EUR wäre es gerundet → dann auf BSV wechseln (wie Desktop). */
  const setAmountSats = (n: number) => {
    const u: AmountUnit = isFiatUnit(unit) ? 'bsv' : unit;
    if (u !== unit) setUnit(u);
    setAmtText(n > 0 ? amountInputText(n, u, rateFor(u), lang) : '');
  };
  const switchUnit = (to: AmountUnit) => {
    if (to === unit) return;
    if (isFiatUnit(to) && !(rateFor(to)! > 0)) { setUnitHint(amountErrText('price', lang)); return; }
    setUnitHint(null);
    const cur = parseAmount(amtText, unit, rateFor(unit));
    setAmtText(cur.ok ? amountInputText(cur.sats, to, rateFor(to), lang) : '');
    unitTouched.current = true;
    setUnit(to);
    void setSendUnitPref(to);
  };
  useEffect(() => {
    let live = true;
    getSendUnitPref().then((u) => { if (live && !unitTouched.current) setUnit(u); }).catch(() => {});
    return () => { live = false; };
  }, []);
  // K-12: solange in USD/EUR eingegeben wird, den Kurs frisch halten (höchstens 1× pro Minute)
  const fiatInUse = isFiatUnit(unit) || extras.some((x) => isFiatUnit(x.unit));
  useEffect(() => {
    if (!fiatInUse || !isMain) return;
    refreshPrices(60_000);
    const iv = setInterval(() => refreshPrices(60_000), 15_000);
    return () => clearInterval(iv);
  }, [fiatInUse, isMain, refreshPrices]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lockedSats, setLockedSats] = useState(0);
  // r2: Gebühr nach Größe – Standard "Auto" (110 sat/kB), wie Desktop
  const [feeMode, setFeeMode] = useState<FeeMode>(DEFAULT_TIER);
  const [customRate, setCustomRate] = useState('');
  const [showFeeOpts, setShowFeeOpts] = useState(false);
  const [plan, setPlan] = useState<FeePlan | null>(null);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [zoom, setZoom] = useState(0.25);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingList, setPendingList] = useState<Recipient[]>([]);
  const [pendingFee, setPendingFee] = useState<FeePlan | null>(null);
  // RC2 (M1): Einmal-Kennung der gerade bestätigten Zahlung + Sperre „Senden läuft“ (Doppeltipp sendet nie zweimal)
  const sendTicket = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [bookOpen, setBookOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const planSeq = useRef(0);

  const de = lang === 'DE';
  // Fix 13: Hooks immer in gleicher Reihenfolge – "return null" erst NACH allen Hooks
  const addr = session?.wallet.address ?? '';

  useFocusEffect(
    useCallback(() => {
      if (!addr) return;
      const d = takeDraftRecipient();
      if (d && isValidAddress(d)) setTo(d);
      (async () => {
        const list = await loadLocks();
        setLockedSats(activeLockedSats(list, addr));
        setContacts(await loadContacts().catch(() => []));
      })();
    }, [addr])
  );

  // UI-Fix 2.12.2026 (Maintainer): Standard bleibt die automatische Gebühr; „Eigene Gebühr“ gibt es jetzt für alle (nicht nur Erweitert).

  // 28.11.2026: keine Abfrage der Netz-Richtlinie mehr – fester Satz wie die Desktop-Wallet (100 sat/kB + 10 %).

  const spendable = sats == null ? null : Math.max(0, sats - lockedSats);
  const fmt = (n: number) => (hideAmounts ? MASK : formatBsvDisplay(n, lang));
  const fiatOf = (n: number) => (hideAmounts ? '≈ ' + MASK : approxFiat(n, prices, currency, lang));

  const rateOrThrow = (): number => (feeMode === 'custom' ? parseCustomRate(customRate) : tierRate(feeMode, policyRate));

  const currentList = (): Recipient[] =>
    recipientsFromParams({
      toAddress: to.trim(),
      amountBsv: strictBsv(amount),
      extra: (advanced ? extras : []).map((x) => ({ address: x.address.trim(), amountBsv: strictBsv(rowBsv(x)) })),
    });

  // Gebühr live berechnen (nach kurzer Pause beim Tippen)
  useEffect(() => {
    const seq = ++planSeq.current;
    const tm = setTimeout(async () => {
      const amt = strictBsv(amount);
      if (!addr || !Number.isFinite(amt) || amt <= 0) {
        setPlan(null);
        setPlanErr(null);
        return;
      }
      let rate: number;
      try {
        rate = rateOrThrow();
      } catch (e) {
        setPlan(null);
        setPlanErr(errText(lang, e));
        return;
      }
      // Für die Gebühr reicht Betrag + Anzahl Empfänger (Adressen werden beim Prüfen kontrolliert)
      const extraSats = (advanced ? extras : []).reduce((s, x) => {
        const n = Math.round(strictBsv(rowBsv(x)) * 1e8);
        return s + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0);
      const outputs = 1 + (advanced ? extras.filter((x) => x.address.trim() || strictBsv(rowBsv(x)) > 0).length : 0);
      setPlanning(true);
      try {
        const p = await planSendFee(walletCtx!, Math.round(amt * 1e8) + extraSats, outputs, rate);
        if (seq === planSeq.current) {
          setPlan(p);
          setPlanErr(null);
        }
      } catch (e) {
        if (seq === planSeq.current) {
          setPlan(null);
          setPlanErr(errText(lang, e));
        }
      } finally {
        if (seq === planSeq.current) setPlanning(false);
      }
    }, 450);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, addr, feeMode, customRate, extras, advanced, policyRate, prices]);

  if (!session) return null;

  const setMax = async () => {
    setErr(null);
    try {
      const rate = rateOrThrow();
      const list = advanced ? extras : [];
      const others = list.reduce((sum, x) => {
        const n = Math.round(strictBsv(rowBsv(x)) * 1e8);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0);
      const outputs = 1 + list.filter((x) => x.address.trim() || strictBsv(rowBsv(x)) > 0).length;
      const max = await maxForSend(walletCtx!, others + lockedSats, outputs, rate);
      setAmountSats(max > 0 ? max : 0);
    } catch (e) {
      setErr(errText(lang, e));
    }
  };

  const openScan = async () => {
    Keyboard.dismiss(); // Tastatur zu, bevor Kamera-Abfrage/Scanner aufgeht
    if (!permission?.granted) {
      const r = await withSystemDialog('camera-permission', () => requestPermission()); // 1.0.4: Kamera-Abfrage sperrt nicht
      if (!r.granted) {
        setErr(lx(lang, "inline.send.01", ('Kamera-Berechtigung nötig'), ('Camera permission required')));
        return;
      }
    }
    setScanOpen(true);
  };

  const openConfirm = async () => {
    Keyboard.dismiss(); // 1.0.4 (10511): Tastatur schliessen beim Tippen auf Pruefen (vor Bestaetigungs-Dialog)
    setErr(null);
    // K-9/K-12: ungültige, zu kleine (< 55 sats) oder nicht umrechenbare Beträge mit klarem Hinweis abfangen
    if (!amtRes.ok) { setErr(amountErrText(amtRes.err, lang)); return; }
    for (const x of advanced ? extras : []) {
      if (!x.address.trim() && !x.amount.trim()) continue;
      const r = sendAmountOf(x.amount, x.unit);
      if (!r.ok) { setErr(amountErrText(r.err, lang)); return; }
    }
    setBusy(true);
    try {
      // Fix 2: ALLE Empfänger prüfen; Guthaben-Prüfung = Summe aller Ausgänge + Gebühr
      const list = currentList();
      const outSats = list.reduce((s, r) => s + r.sats, 0);
      // Gebühr frisch berechnen (gleiche Coins wie beim Senden)
      const p = await planSendFee(walletCtx!, outSats, list.length, rateOrThrow());
      const { totalSats } = computeTotals(list, p.fee);
      if (sats == null) {
        throw new Error(lx(lang, "inline.send.02", ('Saldo unbekannt – bitte in der Übersicht aktualisieren'), ('Balance unknown – please refresh')));
      }
      checkAffordable(sats, lockedSats, totalSats);
      setPendingList(list);
      setPendingFee(p);
      sendTicket.current = newSendTicket();
      setConfirmOpen(true);
    } catch (e) {
      setErr(errText(lang, e));
    } finally {
      setBusy(false);
    }
  };

  const doSend = async () => {
    if (!pendingFee) return;
    // RC2 (M1): zweiter Tipp, solange der erste läuft (auch während Fingerabdruck/PIN) → nichts tun
    if (sendingRef.current) return;
    sendingRef.current = true;
    try { await doSendOnce(); } finally { sendingRef.current = false; }
  };
  const doSendOnce = async () => {
    if (!pendingFee) return;
    Keyboard.dismiss(); // 10511: Tastatur zu beim Senden (auch wenn sie nach Dialog/Abbruch wieder hochkam)
    setErr(null);
    // r4: vor JEDEM Senden erneut bestätigen (Biometrie → PIN → Passwort)
    setConfirmOpen(false);
    const ok = await askReAuth();
    if (!ok) {
      // RC1 (Entscheidung 1.12.): Abbrechen der Bestätigung → derselbe Text wie Desktop (sendCancelledUi)
      setConfirmOpen(true);
      setErr(R('lkSendCancelled'));
      return;
    }
    setBusy(true);
    try {
      const res = await sendBsv({
        mnemonic: session.mnemonic,
        passphrase: session.passphrase,
        fromAddress: session.wallet.address,
        path: session.wallet.path,
        extraPaths: session.wallet.knownPaths, // r22: Münzen aller beim Wiederherstellen gefundenen Pfade
        toAddress: pendingList[0]?.address ?? '',
        amountBsv: (pendingList[0]?.sats ?? 0) / 1e8,
        feeSats: pendingFee.fee,
        expectedFeeSats: pendingFee.fee,
        recipients: pendingList,
        reservedSats: lockedSats,
        ticket: sendTicket.current ?? undefined, // RC2 (M1): nur einmal verwendbar
      });
      if (!/^[0-9a-f]{64}$/i.test(res.txid)) {
        throw new Error(lx(lang, "inline.send.03", (`Broadcast unsicher: ${res.txid}`), (`Broadcast uncertain: ${res.txid}`)));
      }
      Keyboard.dismiss(); // 10511: nie mit offener Tastatur auf den Erfolgs-Bildschirm
      setSent({ txid: res.txid, feeSats: res.feeSats, outSats: res.totalSats - res.feeSats, to: pendingList });
      setAmtText('');
      setTo('');
      setExtras([]);
      setPendingList([]);
      setPendingFee(null);
      setConfirmOpen(false);
      // r2: Guthaben sofort anpassen (alt − Betrag − Gebühr), dann mehrfach nachladen (lokal korrigiert)
      noteSent(res.totalSats);
    } catch (e: any) {
      if (e?.code === 'FEE_CHANGED') {
        // r2: Coins haben sich geändert – neu planen und Dialog mit der echten Gebühr erneut zeigen
        try {
          const outSats = pendingList.reduce((x, r) => x + r.sats, 0);
          const p = await planSendFee(walletCtx!, outSats, pendingList.length, pendingFee.rate);
          setPendingFee(p);
          setErr(lx(lang, "inline.send.04", ('Die Gebühr hat sich geändert. Bitte die neue Gebühr prüfen und erneut bestätigen.'), ('The fee changed. Please check the new fee and confirm again.')));
          return;
        } catch {
          /* unten: Dialog schließen */
        }
      }
      setErr(errText(lang, e));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const pendingOut = pendingList.reduce((sum, r) => sum + r.sats, 0);
  const known = findByAddress(contacts, to);
  const feeLabel: Record<FeeMode, string> = { economy: R('fhEconomy'), normal: R('fhNormal'), fast: R('fhFast'), custom: R('fhCustom') };
  const feeDesc: Record<FeeTier, string> = { economy: R('fhEconomyD'), normal: R('fhNormalD'), fast: R('fhFastD') };
  const amtSatsNow = Math.round((strictBsv(amount) || 0) * 1e8);
  const sizeNow = plan ? estimateSize(plan.count, plan.outputs + 1) : estimateSize(1, 2);
  const options = buildFeeOptions(sizeNow, policyRate);
  const curFee = plan?.fee ?? null;
  const warn = curFee != null ? feeWarning(curFee, amtSatsNow) : 'none';

  if (sent) {
    return <SentScreen sent={sent} contacts={contacts} onContacts={setContacts} onDone={() => { Keyboard.dismiss(); setSent(null); }} />;
  }

  return (
    <Screen testID="send" kbBar={<Btn testID="send-review-kb" title={t('review')} busy={busy} disabled={warn === 'blocked'} onPress={openConfirm} />}>
      <View style={styles.headRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{t('sendTitle')}</Text>
          <Text style={styles.sub}>{t('sendSub')} · {session && walletNet(session.wallet) === 'test' ? 'Testnet' : 'Mainnet'}</Text>
        </View>
        <View style={styles.availBox}>
          <Text style={styles.availK}>{lx(lang, "inline.overview.01", ('VERFÜGBAR'), ('AVAILABLE'))}</Text>
          <Text style={styles.availV} testID="send-available">{spendable == null ? '—' : fmt(spendable)}</Text>
        </View>
      </View>
      {lockedSats > 0 ? (
        <Text style={styles.lockHint}>
          {lx(lang, "inline.send.05", (`Davon App-gesperrt: ${fmt(lockedSats)} BSV (Timelock)`), (`App-locked: ${fmt(lockedSats)} BSV (timelock)`))}
        </Text>
      ) : null}

      <Card>
        <View style={[styles.rowBetween, { flexWrap: 'wrap', rowGap: 4 }]}>
          <Text style={styles.label}>{t('to')}</Text>
          <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Tap onPress={() => { Keyboard.dismiss(); setBookOpen(true); }} testID="send-book" hitSlop={8}>
              <Text style={styles.linkBtn}><Ionicons name="people-outline" size={13} /> {t('fromBook')}</Text>
            </Tap>
            <Tap onPress={openScan} hitSlop={8}>
              <Text style={styles.linkBtn}><Ionicons name="qr-code-outline" size={13} /> {t('scanQr')}</Text>
            </Tap>
          </View>
        </View>
        <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
          testID="send-to"
          style={[styles.input, { fontFamily: mono, fontSize: 13 }]}
          value={to}
          onChangeText={setTo}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={session && walletNet(session.wallet) === 'test' ? 'm… / n…' : '1…'}
          placeholderTextColor={colors.dim}
        />
        {known ? <Text style={styles.known}>✓ {t('recipientKnown', { name: known.name })}</Text> : null}

        <View style={styles.rowBetween}>
          <Text style={styles.label}>{t('amount')}</Text>
          <Tap onPress={setMax} testID="send-max" hitSlop={8}>
            <Text style={styles.linkBtn}>{t('max')}</Text>
          </Tap>
        </View>
        <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
          testID="send-amount"
          style={[styles.input, styles.amountInput]}
          value={amtText}
          onChangeText={(v) => { setUnitHint(null); setAmtText((prev) => limitAmountInput(v, maxDecimals(unit), prev)); }}
          keyboardType="decimal-pad"
          placeholder={unit === 'sats' ? '0' : unit === 'bsv' ? '0.0001' : '0.00'}
          placeholderTextColor={colors.dim}
          maxLength={22}
        />
        <View style={styles.unitRow} testID="send-unit">
          {AMOUNT_UNITS.map((u) => <Chip key={u} testID={`send-unit-${u}`} title={UNIT_LABEL[u]} on={unit === u} onPress={() => switchUnit(u)} compact={narrowScreen} />)}
        </View>
        {unitHint ? <Text style={ui.err} testID="send-amount-hint">{unitHint}</Text>
          : amtText.trim() !== '' && !amtRes.ok ? <Text style={ui.err} testID="send-amount-hint">{amountErrText(amtRes.err, lang)}</Text> : null}
        {amtSatsNow > 0 && unit !== 'sats' ? <Text style={ui.hint} testID="send-amount-sats">{amtSatsNow.toLocaleString(numLocale(lang), { numberingSystem: 'latn' })} sats = {formatBsvDisplay(amtSatsNow, lang)} BSV</Text> : null}
        {amtSatsNow > 0 && fiatOf(amtSatsNow) ? <Text style={ui.hint} testID="send-amount-fiat">{R('sdAmountFiat', { v: String(fiatOf(amtSatsNow)).replace('≈ ', '') })}</Text> : null}
        {reqNote ? <Text style={styles.known}>{reqNote}</Text> : null}

        {advanced
          ? extras.map((row, i) => (
              <View key={i} style={{ gap: 8 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.label}>{lx(lang, "inline.send.06", (`Empfänger ${i + 2}`), (`Recipient ${i + 2}`))}</Text>
                  <Tap hitSlop={10} onPress={() => setExtras((list) => list.filter((_, j) => j !== i))}>
                    <Text style={styles.linkBtn}>{lx(lang, "inline.send.07", ('Entfernen'), ('Remove'))}</Text>
                  </Tap>
                </View>
                <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={[styles.input, { fontFamily: mono, fontSize: 13 }]} value={row.address} autoCapitalize="none" placeholder={session && walletNet(session.wallet) === 'test' ? 'm… / n…' : '1…'} placeholderTextColor={colors.dim}
                  onChangeText={(v) => setExtras((list) => list.map((r, j) => (j === i ? { ...r, address: v } : r)))} />
                <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} value={row.amount} keyboardType="decimal-pad" placeholder={row.unit === 'sats' ? '0' : row.unit === 'bsv' ? '0.0001' : '0.00'} placeholderTextColor={colors.dim}
                  onChangeText={(v) => setExtras((list) => list.map((r, j) => (j === i ? { ...r, amount: limitAmountInput(v, maxDecimals(r.unit), r.amount), hint: null } : r)))} />
                <View style={styles.unitRow}>
                  {AMOUNT_UNITS.map((u) => <Chip key={u} testID={`send-extra-${i}-unit-${u}`} title={UNIT_LABEL[u]} on={row.unit === u}
                    onPress={() => setExtras((list) => list.map((r, j) => {
                      if (j !== i || r.unit === u) return r;
                      // wie Desktop und wie die Hauptzeile: ohne Kurs klare Meldung statt stiller Nicht-Reaktion
                      if (isFiatUnit(u) && !(rateFor(u)! > 0)) return { ...r, hint: amountErrText('price', lang) };
                      const cur = parseAmount(r.amount, r.unit, rateFor(r.unit));
                      return { ...r, unit: u, hint: null, amount: cur.ok ? amountInputText(cur.sats, u, rateFor(u), lang) : '' };
                    }))} />)}
                </View>
                {row.hint ? <Text style={ui.err} testID={`send-extra-${i}-hint`}>{row.hint}</Text>
                  : row.amount.trim() !== '' && !sendAmountOf(row.amount, row.unit).ok
                  ? <Text style={ui.err} testID={`send-extra-${i}-hint`}>{amountErrText((sendAmountOf(row.amount, row.unit) as { err: Parameters<typeof amountErrText>[0] }).err, lang)}</Text> : null}
              </View>
            ))
          : null}
        {advanced ? (
          <Tap style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={() => setExtras((list) => (list.length >= 19 ? list : [...list, { address: '', amount: '', unit: DEFAULT_SEND_UNIT }]))}>
            <Text style={styles.linkBtn}>+ {lx(lang, "inline.send.08", ('Weiteren Empfänger'), ('Add recipient'))}</Text>
          </Tap>
        ) : null}

        <View style={styles.feeBox} testID="send-fee">
          <Text style={styles.label}>{R('fhTitle')}</Text>
          <Text style={ui.hint}>{R('fhSub')}</Text>
          <View style={styles.tiers}>
            {options.map((o) => {
              const on = feeMode === o.tier;
              const f = fiatOf(o.sats);
              return (
                <Tap key={o.tier} testID={'fee-' + o.tier} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={[styles.tier, on && styles.tierOn]} onPress={() => setFeeMode(o.tier)}>
                  <Text style={[styles.tierName, on && styles.tierNameOn]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75} android_hyphenationFrequency="none">{feeLabel[o.tier]}</Text>
                  <Text style={styles.tierSats}>{R('fhSats', { s: o.sats })}</Text>
                  {f ? <Text style={styles.tierFiat}>{f}</Text> : null}
                  <Text style={styles.tierRate} android_hyphenationFrequency="none" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{o.tier === 'normal' ? R('fhRec') : R('fhRate', { r: o.rate })}</Text>
                </Tap>
              );
            })}
          </View>
          {feeMode !== 'custom' ? <Text style={ui.hint} testID="fee-desc">{feeDesc[feeMode]}</Text> : null}
          <Text style={styles.feeLine} testID="send-fee-line">
            {planning ? t('feeCalc') : plan ? t('feeLine', { fee: plan.fee, rate: plan.rate, inputs: plan.count }) : planErr ? planErr : t('feeNeedAmount')}
          </Text>
          {warn === 'high' ? <Text style={ui.err} testID="fee-warn">{R('fhWarnHigh')}</Text> : null}
          {warn === 'veryHigh' ? <Text style={ui.err} testID="fee-warn">{R('fhWarnVeryHigh')}</Text> : null}
          {warn === 'blocked' ? <Text style={ui.err} testID="fee-warn">{R('fhBlocked', { max: MAX_FEE_SATS })}</Text> : null}
          <Text style={ui.hint}>{R('fhPolicy', { r: policyRate })} · {R('fhSmallNote', { m: MIN_FEE_SATS })}</Text>
          <Tap onPress={() => setShowFeeOpts((v) => !v)} testID="send-fee-adjust" hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center' }}>
            <Text style={styles.linkBtn}>{R('fhCustom')} {showFeeOpts || feeMode === 'custom' ? '▲' : '▼'}</Text>
          </Tap>
          {showFeeOpts || feeMode === 'custom' ? (
            <>
              <View style={ui.wrapRow}>
                <Chip testID="fee-auto-on" on={feeMode !== 'custom'} title={R('fhAutoBack')} onPress={() => setFeeMode(DEFAULT_TIER)} />
                <Chip testID="fee-custom-on" on={feeMode === 'custom'} title={R('fhCustom')} onPress={() => setFeeMode('custom')} />
              </View>
              {feeMode === 'custom' ? (
                <Field testID="fee-custom" label={t('feeRateLabel')} value={customRate} keyboardType="number-pad" placeholder="110"
                  onChangeText={(v) => setCustomRate(v.replace(/[^0-9]/g, '').slice(0, 5))} />
              ) : null}
              <Text style={ui.hint} testID="fee-custom-hint">{R('fhCustomHint', { min: MIN_FEE_RATE, max: MAX_FEE_RATE, cap: String(MAX_FEE_SATS).replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'DE' ? '.' : ',') })}</Text>
            </>
          ) : null}
        </View>

        <Btn testID="send-review" title={t('review')} busy={busy} disabled={warn === 'blocked'} onPress={openConfirm} />
        {err ? <Text style={ui.err} testID="send-error">{err}</Text> : null}
      </Card>

      {/* Bestätigen */}
      <Modal visible={confirmOpen} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={() => !busy && setConfirmOpen(false)}>
        <View style={[styles.modalBg, modalPad]}>
          <View style={[styles.modalCard, modalCardBox]} testID="send-confirm">
            <Text style={styles.modalTitle}>{t('confirmTitle')}</Text>
            <View style={[styles.netBadge, walletNet(session.wallet) === 'test' ? styles.netBadgeTest : styles.netBadgeMain]} testID="confirm-net">
              <Text style={styles.netBadgeText}>{walletNet(session.wallet) === 'test' ? (lx(lang, "inline.send.09", ('● TESTNET – Testgeld ohne Wert'), ('● TESTNET – test money, no value'))) : (lx(lang, "inline.send.10", ('● MAINNET – ECHTES GELD'), ('● MAINNET – REAL MONEY')))}</Text>
            </View>
            {(() => {
              const w = sendWarnings(pendingOut + (pendingFee?.fee ?? 0), spendable);
              if (w.isMax) return <Text style={styles.bigWarn} testID="confirm-warn-max">{lx(lang, "inline.send.11", ('⚠ Du sendest dein GESAMTES verfügbares Guthaben. Prüfe die Adresse Zeichen für Zeichen.'), ('⚠ You are sending your ENTIRE available balance. Check the address character by character.'))}</Text>;
              if (w.isLarge) return <Text style={styles.bigWarn} testID="confirm-warn-large">{lx(lang, "inline.send.12", ('⚠ Großer Betrag. Prüfe die Adresse Zeichen für Zeichen – am besten zusätzlich mit einem kleinen Test-Betrag.'), ('⚠ Large amount. Check the address character by character – ideally send a small test amount first.'))}</Text>;
              return null;
            })()}
            <Text style={styles.modalBody}>
              {lx(lang, "inline.send.13", ('Adresse und Betrag genau prüfen. Nach dem Senden ist es nicht rückgängig zu machen.'), ('Check address and amount carefully. Sending cannot be undone.'))}
            </Text>
            <ScrollView style={styles.summary} keyboardShouldPersistTaps="handled">
              {pendingList.map((r, i) => {
                const c = findByAddress(contacts, r.address);
                return (
                  <View key={i} style={{ marginBottom: 6 }}>
                    <Text style={styles.sumLabel}>
                      {pendingList.length > 1 ? (lx(lang, "inline.send.14", (`Empfänger ${i + 1} von ${pendingList.length}`), (`Recipient ${i + 1} of ${pendingList.length}`))) : lx(lang, "inline.send.15", ('AN'), ('TO'))}
                      {c ? ' · ' + c.name : ''}
                    </Text>
                    <Text style={styles.sumAddr} testID={'confirm-addr-' + i}>{groupAddress(r.address)}</Text>
                    <Text style={styles.sumVal}>{fmt(r.sats)} BSV{fiatOf(r.sats) ? '  ' + fiatOf(r.sats) : ''}</Text>
                  </View>
                );
              })}
              <KV k={t('fee')} v={pendingFee ? `${pendingFee.fee} sats · ${pendingFee.rate} sat/kB` : '—'} />
              <KV k={R('fhTotal')} v={`${fmt(pendingOut + (pendingFee?.fee ?? 0))} BSV${fiatOf(pendingOut + (pendingFee?.fee ?? 0)) ? ' · ' + fiatOf(pendingOut + (pendingFee?.fee ?? 0)) : ''}`} strong />
              {err ? <Text style={ui.err} testID="send-confirm-error">{err}</Text> : null}
              <Text style={[styles.sumShort, { marginTop: 8 }]}>
                {lx(lang, "inline.send.16", (`Wechselgeld unter ${DUST_LIMIT_SATS} sats wird der Gebühr zugeschlagen. Gebühren über 10.000 sats werden blockiert.`), (`Change below ${DUST_LIMIT_SATS} sats is added to the fee. Fees above 10,000 sats are blocked.`))}
                {' '}
                {changeBaseFor(walletCtx)
                  ? lx(lang, "inline.send.17", ('Das Wechselgeld geht an eine neue, eigene Adresse deiner Wallet (aus deinem Seed, nie wiederverwendet).'), ('Change goes to a new address of your own wallet (from your seed, never reused).'))
                  : lx(lang, "inline.send.18", ('Das Wechselgeld geht zurück an die Sendeadresse (Einzelschlüssel-Wallet).'), ('Change goes back to the sending address (single-key wallet).'))}
              </Text>
            </ScrollView>
            <View style={styles.modalActions}>
              <Btn kind="ghost" style={{ flex: 1 }} title={t('cancel')} disabled={busy} onPress={() => setConfirmOpen(false)} />
              <Btn testID="send-confirm-ok" style={{ flex: 1 }} title={t('confirmSend')} busy={busy} onPress={doSend} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Adressbuch-Auswahl */}
      <Modal visible={bookOpen} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={() => setBookOpen(false)}>
        <View style={[styles.modalBg, modalPad]}>
          <View style={[styles.modalCard, modalCardBox]} testID="book-picker">
            <Text style={styles.modalTitle}>{t('bookPick')}</Text>
            <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled">
              {contacts.length === 0 ? <Text style={ui.hint}>{t('bookEmpty')}</Text> : null}
              {sortContacts(contacts).map((c) => (
                <Tap key={c.id} style={styles.contact} onPress={() => { setTo(c.address); setBookOpen(false); }}>
                  <View style={styles.avatar}><Text style={styles.avatarT}>{c.name.slice(0, 1).toUpperCase()}</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cName}>{c.name}</Text>
                    <Text style={styles.cAddr}>{shortAddr(c.address)}</Text>
                  </View>
                </Tap>
              ))}
            </ScrollView>
            <Btn kind="ghost" title={t('close')} onPress={() => setBookOpen(false)} />
          </View>
        </View>
      </Modal>

      {reAuthNode}

      <Modal visible={scanOpen} statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={() => setScanOpen(false)}>
        <View style={[styles.scanRoot, modalPad]}>
          <Text style={styles.scanTitle}>{lx(lang, "inline.send.19", ('QR-Code scannen'), ('Scan QR code'))}</Text>
          <CameraView
            style={styles.camera}
            facing="back"
            zoom={zoom}
            autofocus="on"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              setScanOpen(false);
              try {
                // r4 (Runde 3): streng – der GANZE QR-Inhalt muss eine Adresse/Zahlungsanfrage sein (kein „irgendeine Adresse im Text“-Rückfall)
                const pr = parseScanData(data, isValidAddress);
                setTo(pr.address);
                const bits: string[] = [];
                if (pr.amountSats) { setAmountSats(pr.amountSats); bits.push(R('sdUseAmount')); }
                if (pr.label) bits.push(R('sdScanLabel', { l: pr.label }));
                setReqNote(bits.length ? bits.join(' · ') : null);
                setErr(null);
              } catch {
                setErr(R('sdScanBad'));
              }
            }}
          />
          <Text style={[styles.feeLine, { textAlign: 'center' }]}>{lx(lang, "inline.send.20", ('Code groß ins Feld halten. Wenn er unscharf bleibt, Zoom.'), ('Fill the frame with the code. If it stays soft, zoom.'))}</Text>
          <View style={[ui.wrapRow, { justifyContent: 'center' }]}>
            {[0, 0.2, 0.4, 0.6].map((z) => (
              <Chip key={z} on={zoom === z} onPress={() => setZoom(z)} title={z === 0 ? '1×' : z === 0.2 ? '1.5×' : z === 0.4 ? '2×' : '3×'} />
            ))}
          </View>
          <View style={{ padding: 20 }}>
            <Btn title={t('close')} onPress={() => setScanOpen(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

/** r2: Erfolgsseite nach dem Senden */
function SentScreen({ sent, contacts, onContacts, onDone }: { sent: Sent; contacts: Contact[]; onContacts: (c: Contact[]) => void; onDone: () => void }) {
  const { lang, session } = useWallet();
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState('');
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const first = sent.to[0];
  const unknown = sent.to.length === 1 && first && !findByAddress(contacts, first.address);
  const fmt = (n: number) => formatBsvDisplay(n, lang);
  return (
    <Screen testID="send-success">
      <View style={styles.okWrap}>
        <View style={styles.okCircle}><Ionicons name="checkmark" size={44} color={colors.onGold} /></View>
        <Text style={styles.okTitle}>{t('sentTitle')}</Text>
        <Text style={[styles.sub, { textAlign: 'center' }]}>{t('sentSub')}</Text>
        <Text style={styles.okAmt}>− {fmt(sent.outSats)} BSV</Text>
      </View>
      <Card>
        {sent.to.map((r, i) => (
          <KV key={i} k={sent.to.length > 1 ? `${t('to')} ${i + 1}` : t('to')} v={(findByAddress(contacts, r.address)?.name ?? '') + ' ' + groupAddress(r.address)} monoV />
        ))}
        <KV k={t('fee')} v={`${sent.feeSats} sats`} />
        <KV k="TXID" v={sent.txid.slice(0, 12) + '…' + sent.txid.slice(-8)} monoV />
        <Btn testID="sent-explorer" title={t('explorer')} onPress={() => Linking.openURL(txExplorerUrl(sent.txid, session ? walletNet(session.wallet) : "main"))} />
        <Btn testID="sent-copy" kind="ghost" title={copied ? t('copied') : t('copyTxid')} onPress={async () => { await copyWithAutoClear(sent.txid); setCopied(true); }} />
      </Card>
      {unknown ? (
        <Card testID="sent-save-contact">
          <Text style={styles.label}>{t('saveContact')}</Text>
          {saveMsg ? (
            <Text style={ui.ok}>{saveMsg}</Text>
          ) : (
            <>
              <Field testID="sent-contact-name" placeholder={t('contactName')} value={name} onChangeText={setName} maxLength={40} autoCapitalize="words" />
              <Btn kind="ghost" title={t('bookSave')} onPress={async () => {
                Keyboard.dismiss();
                setSaveErr(null);
                try {
                  onContacts(await addContact(name, first.address));
                  setSaveMsg(t('saved'));
                } catch (e) {
                  setSaveErr(bookError(lang, e));
                }
              }} />
              {saveErr ? <Text style={ui.err}>{saveErr}</Text> : null}
            </>
          )}
        </Card>
      ) : null}
      <Btn testID="sent-done" kind="ghost" title={t('done')} onPress={onDone} />
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  tiers: { flexDirection: 'row', gap: 8 },
  tier: { flex: 1, borderWidth: 1, borderColor: colors.cardBorder, backgroundColor: colors.card2, borderRadius: 12, padding: 10, gap: 2, alignItems: 'center' },
  tierOn: { borderColor: colors.gold, backgroundColor: colors.goldTint },
  tierName: { color: colors.text, fontWeight: '800', fontSize: 14, textAlign: 'center' },
  tierNameOn: { color: colors.goldText },
  tierSats: { color: colors.text, fontFamily: mono, fontSize: 13 },
  tierFiat: { color: colors.muted, fontSize: 11 },
  tierRate: { color: colors.dim, fontSize: 10, fontWeight: '700' },
  headRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  sub: { color: colors.muted, fontSize: 13 },
  availBox: { alignItems: 'flex-end' },
  availK: { color: colors.dim, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  availV: { color: colors.goldText, fontSize: 15, fontWeight: '800', fontFamily: mono },
  lockHint: { color: colors.goldText, fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  linkBtn: { color: colors.goldText, fontWeight: '800', fontSize: 13 },
  known: { color: colors.ok, fontSize: 12, fontWeight: '700' },
  input: { backgroundColor: colors.input, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 12, color: colors.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  amountInput: { fontSize: 22, fontWeight: '800', fontFamily: mono, paddingVertical: 14 },
  unitRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  feeBox: { backgroundColor: colors.card2, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 12, padding: 12, gap: 8 },
  feeLine: { color: colors.goldText, fontSize: 14, fontWeight: '700' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center' },
  modalCard: { backgroundColor: colors.panel, borderRadius: radius, borderWidth: 1, borderColor: colors.cardBorder, padding: 18, gap: 12 },
  netBadge: { borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10, alignSelf: 'flex-start' },
  netBadgeMain: { backgroundColor: colors.danger },
  netBadgeTest: { backgroundColor: colors.gold },
  netBadgeText: { color: '#fff', fontWeight: '800', fontSize: 12, letterSpacing: 0.5 },
  bigWarn: { color: colors.danger, fontWeight: '800', fontSize: 13.5, lineHeight: 19, borderWidth: 1, borderColor: colors.danger, borderRadius: 10, padding: 10 },
  modalTitle: { color: colors.text, fontSize: 20, fontWeight: '800' },
  modalBody: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  summary: { maxHeight: 380, backgroundColor: colors.input, borderRadius: 12, padding: 14 },
  sumLabel: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', marginTop: 4, letterSpacing: 0.8 },
  sumAddr: { color: colors.text, fontSize: 13, lineHeight: 18, fontFamily: mono },
  sumShort: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  sumVal: { color: colors.text, fontSize: 18, fontWeight: '800', fontFamily: mono, marginTop: 2 },
  modalActions: { flexDirection: 'row', gap: 10 },
  contact: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.goldTint, borderWidth: 1, borderColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' },
  avatarT: { color: colors.goldText, fontWeight: '800' },
  cName: { color: colors.text, fontWeight: '700' },
  cAddr: { color: colors.muted, fontSize: 12, fontFamily: mono },
  scanRoot: { flex: 1, backgroundColor: '#000', gap: 12 },
  scanTitle: { color: '#fff', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  camera: { flex: 1, marginHorizontal: 16, borderRadius: 12, overflow: 'hidden' },
  okWrap: { alignItems: 'center', gap: 8, marginTop: 10 },
  okCircle: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.ok, alignItems: 'center', justifyContent: 'center' },
  okTitle: { color: colors.text, fontSize: 26, fontWeight: '800' },
  okAmt: { color: colors.goldText, fontSize: 22, fontWeight: '800', fontFamily: mono, marginTop: 4 },
}));
