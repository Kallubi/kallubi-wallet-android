import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Keyboard, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeScroll } from '@/components/safe';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { useWallet } from '@/context/WalletContext';
import { colors, themed } from '@/theme/kallubi';
import { Btn, Card, Chip, Field, KV, Label, Notice, ui, Tap } from '@/components/ui';
import { MAX_FEE_SATS, MIN_FEE_RATE, MIN_FEE_SATS, RECEIVE_CHECK_MS } from '@/config/wallet';
import { AppState } from 'react-native';
import { checkOfflineReceive, type OfflineReceive } from '@/services/offline/offlineReceive';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { getNetwork, isValidAddressFor } from '@/services/network';
import { assertSameNetwork, maxSendSatsFor, offlineNetworkAllowed } from '@/services/offline/net';
import { offlineEnabled } from '@/config/features';
import { acceptOfflineDisclaimer, offlineController, offlineDisclaimerAccepted } from '@/services/offline/adapters';
import { formatBsvExact, formatSatsGrouped, groups4, parseBsvAmount } from '@/services/offline/amount';
import { KsError, type FinishResult, type FundsView, type PendingView, type PreparedPayment, type SignerView } from '@/vendor/kallubi-offline/kallubi-offline';
import { AnimatedQr, MultiScan } from './QrParts';
import { offlineErrorText, ot, setOfflineNetwork } from './strings';
import * as FileSystem from 'expo-file-system/legacy';
import { saveBackupToFolder } from '@/services/saveBackup';
import { requestFileBase, requestFileBody } from '@/services/offline/requestFile';
import { limitAmountInput } from '@/services/amountInput';
import { formatBsvDisplay } from '@/services/bsvAmount';
import { decSep, groupInt } from '@/i18n/locale';

/** Offline-Protokoll: Signer und Wallet lehnen mehr als 10× die Normalgebühr (110 sat/kB) ab → eigener Satz höchstens 1000 sat/kB. */
const OFFLINE_MAX_RATE = 1000;

type View_ =
  | { n: 'list' }
  | { n: 'pairScan' }
  | { n: 'pairConfirm'; bytes: Uint8Array; preview: SignerView }
  | { n: 'signer'; id: string }
  | { n: 'send'; id: string }
  | { n: 'show'; id: string; prep: PreparedPayment & { signerName: string } }
  | { n: 'answer'; id: string; requestIdHex: string | null }
  | { n: 'done'; res: FinishResult };

/** Adresse in 4er-Gruppen; erste und letzte Gruppe hervorgehoben (Zielprüfung auf einen Blick). */
export function AddrGroups({ address, testID }: { address: string; testID?: string }) {
  const g = groups4(address);
  return (
    <Text style={st.addr} testID={testID} selectable={false}>
      {g.map((x, i) => <Text key={i} style={i === 0 || i === g.length - 1 ? st.addrEnd : undefined}>{x}{i < g.length - 1 ? ' ' : ''}</Text>)}
    </Text>
  );
}

function Fingerprint({ words, label, testID }: { words: string; label: string; testID?: string }) {
  return (
    <View style={st.fp}>
      <Text style={st.fpLabel}>{label}</Text>
      <Text style={st.fpWords} testID={testID}>{words}</Text>
    </View>
  );
}

/** "1" oder "0.1": die Betragsgrenze pro Zahlung im aktiven Netz, für den Hinweistext. */
function limitText(lang: string): string {
  return formatBsvExact(maxSendSatsFor(getNetwork())).replace(/\.?0+$/, '').replace('.', decSep(lang));
}
/** i18n-105: Anzeige im Format der gewählten Sprache (volle Satoshi-Genauigkeit) */
function dispBsv(sats: bigint, lang: string): string { return formatBsvDisplay(Number(sats), lang); }
function dispSats(sats: bigint, lang: string): string { return groupInt(sats.toString(), lang); }

export default function OfflineScreen() {
  const { lang } = useWallet();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const L = (k: Parameters<typeof ot>[1], v?: Record<string, string | number>) => ot(lang, k, v);
  const ctl = offlineController();
  const [view, setView] = useState<View_>({ n: 'list' });
  const [accepted, setAccepted] = useState<boolean | null>(null);
  const [signers, setSigners] = useState<SignerView[]>([]);
  const [pending, setPending] = useState<PendingView[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [corrupt, setCorrupt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const net = getNetwork();
  const enabled = offlineEnabled() && offlineNetworkAllowed(net);
  setOfflineNetwork(net); // Texte sprechen vom aktiven Netz (Testnet oder – nur wenn freigegeben – Mainnet)
  // Tippschutz auf allen Schritten, die Beträge oder Empfänger zeigen
  useObscuredTouchGuard(true);

  const [now, setNow] = useState(() => Date.now());
  const [rev, setRev] = useState(0);
  const reload = useCallback(() => setRev((x) => x + 1), []);

  useEffect(() => {
    offlineDisclaimerAccepted(undefined, net).then(setAccepted, () => setAccepted(false));
  }, [net]);
  useEffect(() => {
    if (!enabled || !accepted) return;
    let alive = true;
    (async () => ({ signers: await ctl.signers(), pending: await ctl.pending() }))().then(
      (r) => { if (!alive) return; setSigners(r.signers); setPending(r.pending); setCorrupt(false); setNow(Date.now()); },
      (e) => { if (!alive) return; if ((e as { code?: string })?.code === 'STORE_CORRUPT') setCorrupt(true); setErr(offlineErrorText(lang, e)); },
    );
    return () => { alive = false; };
  }, [enabled, accepted, ctl, lang, rev]);

  const goList = useCallback(() => { Keyboard.dismiss(); setErr(null); setView({ n: 'list' }); reload(); }, [reload]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (view.n === 'list') return false;
      if (view.n === 'show' || view.n === 'answer' || view.n === 'send') { setErr(null); setView({ n: 'signer', id: view.id }); return true; }
      goList();
      return true;
    });
    return () => sub.remove();
  }, [view, goList]);

  const header = (
    <View style={[st.header, { paddingTop: Math.max(insets.top + 8, 20), paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
      <Tap testID="offline-back" onPress={() => (view.n === 'list' ? router.back() : goList())} style={st.backBtn} accessibilityRole="button" accessibilityLabel={L('back')}>
        <Ionicons name="chevron-back" size={22} color={colors.goldText} />
      </Tap>
      <View style={{ flex: 1 }}>
        <Text style={st.hTitle}>{L('title')}</Text>
        <Text style={st.hBadge} testID="offline-badge">{L('badge')}</Text>
      </View>
    </View>
  );

  if (!enabled) {
    return (
      <View style={st.root}>
        {header}
        <SafeScroll wrapStyle={st.body} noTop>
          <Notice kind="warn" testID="offline-mainnet-off">{L('mainnetOff')}</Notice>
        </SafeScroll>
      </View>
    );
  }

  if (accepted === null) return <View style={st.root}>{header}</View>;
  if (!accepted) {
    return (
      <View style={st.root}>
        {header}
        <SafeScroll wrapStyle={st.body} noTop>
          <Notice kind="danger" title={L('disclaimerTitle')} testID="offline-disclaimer">{L('disclaimerBody')}</Notice>
          <Btn testID="offline-disclaimer-accept" title={L('disclaimerAccept')} onPress={async () => { await acceptOfflineDisclaimer(undefined, net); setAccepted(true); }} />
        </SafeScroll>
      </View>
    );
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try { await fn(); } catch (e) { setErr(offlineErrorText(lang, e)); } finally { setBusy(false); }
  };

  let body: React.ReactNode = null;
  if (view.n === 'list') {
    body = (
      <>
        <Text style={ui.hint}>{L('intro')}</Text>
        <Text style={ui.hint} testID="offline-disclaimer-short">{L('disclaimerShort')}</Text>
        {corrupt ? (
          <Notice kind="danger" testID="offline-corrupt">
            <Text style={st.nText}>{L('resetHint')}</Text>
            <Btn kind="danger" title={L('resetData')} onPress={() => run(async () => { await ctl.reset(); reload(); })} />
          </Notice>
        ) : null}
        <Label>{L('signers')}</Label>
        {signers.length === 0 ? <Text style={ui.hint} testID="offline-none">{L('noSigners')}</Text> : null}
        {signers.map((s) => (
          <Tap key={s.id} testID={'offline-signer-' + s.id} onPress={() => setView({ n: 'signer', id: s.id })} accessibilityRole="button">
            <Card>
              <View style={ui.row}>
                <Ionicons name="phone-portrait-outline" size={22} color={colors.goldText} />
                <View style={{ flex: 1 }}>
                  <Text style={st.signerName}>{s.name}</Text>
                  <Text style={ui.hint}>{s.fingerprint}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.dim} />
              </View>
            </Card>
          </Tap>
        ))}
        {pending.length > 0 ? (
          <>
            <Label>{L('open')}</Label>
            {pending.map((p) => (
              <Card key={p.requestIdHex} testID={'offline-pending-' + p.requestIdHex}>
                <Text style={st.signerName}>{dispBsv(p.amount, lang)} BSV</Text>
                <AddrGroups address={p.to} />
                <Text style={ui.hint}>
                  {p.signerName} · {p.fingerprint} · {p.status === 'broadcasting' ? L('sentWaiting') : p.expired ? L('expired') : `${L('openHint')} (${L('expires', { h: Math.max(0, Math.ceil((p.expiresAt - now) / 3_600_000)) })})`}
                </Text>
                <View style={ui.wrapRow}>
                  {!p.expired ? <Btn small kind="gold" title={L('scanAnswer')} onPress={() => setView({ n: 'answer', id: p.signerId, requestIdHex: p.requestIdHex })} /> : null}
                  <Btn small kind="ghost" title={p.status === 'broadcasting' ? L('discardSent') : L('discard')} onPress={() => run(async () => { await ctl.cancel(p.requestIdHex, true); reload(); })} />
                </View>
              </Card>
            ))}
          </>
        ) : null}
        <Btn testID="offline-add" title={L('addSigner')} onPress={() => { setErr(null); setView({ n: 'pairScan' }); }} />
      </>
    );
  } else if (view.n === 'pairScan') {
    body = (
      <>
        <Text style={st.h2}>{L('pairTitle')}</Text>
        <Text style={ui.hint}>{L('pairBody')}</Text>
        <MultiScan
          lang={lang}
          onMessage={(bytes) => {
            try {
              const preview = ctl.preview(bytes);
              assertSameNetwork(preview.network, net);
              setView({ n: 'pairConfirm', bytes, preview });
            } catch (e) {
              setErr(offlineErrorText(lang, e));
              setView({ n: 'list' });
            }
          }}
        />
        <Btn kind="ghost" title={L('cancel')} onPress={goList} />
      </>
    );
  } else if (view.n === 'pairConfirm') {
    body = <PairConfirm lang={lang} v={view} busy={busy} onCancel={goList} onConfirm={(name) => run(async () => { const s = await ctl.pair(view.bytes, name); reload(); setView({ n: 'signer', id: s.id }); })} />;
  } else if (view.n === 'signer') {
    const s = signers.find((x) => x.id === view.id);
    if (!s) { body = <Btn kind="ghost" title={L('back')} onPress={goList} />; }
    else body = <SignerView_ lang={lang} s={s} onSend={() => { setErr(null); setView({ n: 'send', id: s.id }); }} onRemove={() => run(async () => { await ctl.remove(s.id); reload(); setView({ n: 'list' }); })} pending={pending.filter((p) => p.signerId === s.id)} onScan={(rid) => setView({ n: 'answer', id: s.id, requestIdHex: rid })} />;
  } else if (view.n === 'send') {
    const s = signers.find((x) => x.id === view.id);
    body = s ? (
      <SendForm lang={lang} busy={busy} err={err} onCancel={() => setView({ n: 'signer', id: s.id })}
        onPrepare={(to, sats, rate) => run(async () => { let prep = await ctl.prepare(s.id, to, sats, rate);
          // Wallet-Regel: mindestens 50 sats Gebühr (wie normales Senden) – eigener niedriger Satz bei kleiner TX → Satz anheben, neu vorbereiten
          if (rate !== 'normal' && BigInt(prep.intent.fee) < BigInt(MIN_FEE_SATS)) {
            const r2 = Math.ceil((rate * MIN_FEE_SATS / Number(prep.intent.fee)) * 1000) / 1000;
            await ctl.cancel(prep.requestIdHex, true).catch(() => {});
            prep = await ctl.prepare(s.id, to, sats, r2);
            if (BigInt(prep.intent.fee) < BigInt(MIN_FEE_SATS)) { await ctl.cancel(prep.requestIdHex, true).catch(() => {}); throw new KsError('FEE_LOW', 'below wallet minimum'); }
          }
          // Wallet-Obergrenze (10.000 sats) schon hier: Anfrage sofort verwerfen, nichts wird signiert oder gesendet
          if (BigInt(prep.intent.fee) > BigInt(MAX_FEE_SATS)) { await ctl.cancel(prep.requestIdHex, true).catch(() => {}); throw new KsError('FEE_CAP', 'fee above wallet cap'); }
          setView({ n: 'show', id: s.id, prep }); })} />
    ) : null;
  } else if (view.n === 'show') {
    const p = view.prep;
    body = (
      <>
        <Text style={st.h2}>{L('showTitle')}</Text>
        <Text style={ui.hint}>{L('showBody')}</Text>
        <Fingerprint words={p.fingerprint} label={L('payFp')} testID="offline-pay-fp" />
        <AnimatedQr key={p.requestIdHex} frames={p.frames} lang={lang} />
        <Card>
          <Label>{L('youSend')}</Label>
          <Text style={st.big} testID="offline-amount">{dispBsv(p.intent.amount, lang)} <Text style={st.unit}>BSV</Text></Text>
          <Text style={ui.hint}>{dispSats(p.intent.amount, lang)} sat</Text>
          <AddrGroups address={p.intent.to} testID="offline-to" />
          <KV k={L('fee')} v={`${dispSats(p.intent.fee, lang)} sat`} />
          {p.intent.change > 0n ? <KV k={L('change')} v={`${dispSats(p.intent.change, lang)} sat`} /> : null}
        </Card>
        <Text style={ui.hint}>{L('fpNote')}</Text>
        <Btn kind="ghost" testID="offline-save-request" title={L('saveRequest')} onPress={async () => {
          setSaveMsg(null);
          try {
            const r = await saveBackupToFolder(FileSystem.StorageAccessFramework as any, requestFileBody(p.frames, p.requestIdHex), `${requestFileBase(p.requestIdHex)}.txt`, FileSystem.EncodingType.UTF8, 'text/plain');
            if (r.status === 'saved') setSaveMsg(L('saveRequestDone', { name: r.name }));
          } catch {
            setSaveMsg(L('saveRequestFail'));
          }
        }} />
        {saveMsg ? <Text style={ui.hint} testID="offline-save-msg">{saveMsg}</Text> : null}
        <Btn testID="offline-scan-answer" title={L('scanAnswer')} onPress={() => { setErr(null); setView({ n: 'answer', id: view.id, requestIdHex: p.requestIdHex }); }} />
        <Btn kind="ghost" title={L('discard')} onPress={() => run(async () => { await ctl.cancel(p.requestIdHex, true); setView({ n: 'signer', id: view.id }); })} />
      </>
    );
  } else if (view.n === 'answer') {
    body = (
      <>
        <Text style={st.h2}>{L('answerTitle')}</Text>
        <Text style={ui.hint}>{L('answerBody')}</Text>
        {busy ? <Text style={st.prog}>{L('checking')}</Text> : (
          <MultiScan lang={lang} onMessage={(bytes) => run(async () => { const res = await ctl.finish(bytes); setView({ n: 'done', res }); })} />
        )}
        <Btn kind="ghost" title={L('cancel')} onPress={() => { setErr(null); reload(); setView({ n: 'signer', id: view.id }); }} />
      </>
    );
  } else if (view.n === 'done') {
    body = (
      <>
        <Notice kind="ok" title={L('doneTitle')} testID="offline-done">{L('doneBody')}</Notice>
        <Card>
          <Label>{L('youSend')}</Label>
          <Text style={st.big}>{dispBsv(view.res.amount, lang)} <Text style={st.unit}>BSV</Text></Text>
          <AddrGroups address={view.res.to} />
          <KV k={L('fee')} v={`${dispSats(view.res.fee, lang)} sat`} />
          <Label>{L('txid')}</Label>
          <Text style={ui.mono} testID="offline-txid">{view.res.txid}</Text>
        </Card>
        <Btn testID="offline-done-ok" title={L('close')} onPress={goList} />
      </>
    );
  }

  return (
    <View style={st.root} testID="offline-screen">
      {header}
      <SafeScroll wrapStyle={st.body} noTop>
        {err && view.n !== 'send' ? <Notice kind="danger" testID="offline-error">{err}</Notice> : null}
        {body}
      </SafeScroll>
    </View>
  );
}

function PairConfirm({ lang, v, busy, onCancel, onConfirm }: { lang: string; v: { preview: SignerView }; busy: boolean; onCancel: () => void; onConfirm: (name: string) => void }) {
  const [name, setName] = useState('');
  const first = v.preview.receiveAddresses[0] ?? '';
  return (
    <>
      <Text style={st.h2}>{ot(lang, 'pairTitle')}</Text>
      <Fingerprint words={v.preview.fingerprint} label={ot(lang, 'setFp')} testID="offline-set-fp" />
      <Text style={ui.hint}>{ot(lang, 'setFpHint')} {ot(lang, 'fpNote')}</Text>
      <Card>
        <Label>{ot(lang, 'firstAddr')}</Label>
        <AddrGroups address={first} testID="offline-first-addr" />
        <Text style={ui.hint}>{v.preview.kind === 'account' ? v.preview.label : v.preview.label + ' · ' + v.preview.receiveAddresses.length + '+' + v.preview.changeAddresses.length}</Text>
      </Card>
      <Field testID="offline-name" label={ot(lang, 'nameLabel')} placeholder={ot(lang, 'namePh')} value={name} onChangeText={setName} maxLength={40} />
      <Btn testID="offline-pair-confirm" title={ot(lang, 'confirmPair')} busy={busy} onPress={() => { Keyboard.dismiss(); onConfirm(name); }} />
      <Btn kind="ghost" title={ot(lang, 'cancel')} onPress={() => { Keyboard.dismiss(); onCancel(); }} />
    </>
  );
}

function SignerView_({ lang, s, onSend, onRemove, pending, onScan }: { lang: string; s: SignerView; onSend: () => void; onRemove: () => void; pending: PendingView[]; onScan: (rid: string) => void }) {
  const ctl = offlineController();
  const [funds, setFunds] = useState<FundsView | null>(null);
  const [fErr, setFErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    ctl.funds(s.id).then(
      (f) => { if (!alive) return; setFunds(f); setFErr(null); setLoading(false); },
      (e) => { if (!alive) return; setFunds(null); setFErr(offlineErrorText(lang, e)); setLoading(false); },
    );
    return () => { alive = false; };
  }, [ctl, s.id, lang, tick]);
  const load = () => { setLoading(true); setTick((x) => x + 1); };
  // 1.0.5: rotating receive address inside the pairing set – right away and every 10 s while this view is open
  const [rc, setRc] = useState<OfflineReceive | null>(null);
  const [rcErr, setRcErr] = useState(false);
  useEffect(() => {
    let alive = true; let busy = false;
    setRc(null); setRcErr(false);
    const run = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        const r = await checkOfflineReceive(s.receiveAddresses, s.kind === 'account' ? (from) => ctl.receiveAt(s.id, from, 20) : undefined, s.kind === 'account' ? { shown: s.receiveShown, noteShown: (i) => ctl.noteReceiveShown(s.id, i) } : {});
        if (!alive) return;
        setRcErr(false);
        setRc((cur) => (cur && cur.address === r.address && cur.exhausted === r.exhausted ? cur : r));
        if (r.advanced) { setLoading(true); setTick((x) => x + 1); }
      } catch { if (alive) setRcErr(true); } finally { busy = false; }
    };
    run();
    const t = setInterval(run, RECEIVE_CHECK_MS);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, s.receiveAddresses.length, s.receiveAddresses[0]]);
  const recv = rc?.address ?? '';
  return (
    <>
      <Text style={st.h2}>{s.name}</Text>
      <Text style={ui.hint}>{s.label} · {s.fingerprint}</Text>
      <Card>
        <Label>{ot(lang, 'balance')}</Label>
        {loading ? <Text style={ui.hint}>{ot(lang, 'loading')}</Text> : funds ? (
          <>
            <Text style={st.big} testID="offline-balance">{dispBsv(funds.total, lang)} <Text style={st.unit}>BSV</Text></Text>
            <Text style={ui.hint}>{dispSats(funds.total, lang)} sat</Text>
          </>
        ) : <Text style={ui.err} testID="offline-balance-unknown">{fErr ?? ot(lang, 'balanceUnknown')}</Text>}
        <Btn small kind="ghost" title={ot(lang, 'refresh')} onPress={load} />
      </Card>
      <Card>
        <Label>{ot(lang, 'receiveTitle')}</Label>
        <View style={{ alignItems: 'center' }}>
          {recv ? <View style={{ backgroundColor: '#fff', padding: 8, borderRadius: 12 }}><QRCode value={recv} size={150} backgroundColor="#ffffff" color="#000000" /></View> : null}
        </View>
        {recv ? (
          <>
            <AddrGroups address={recv} testID="offline-recv-addr" />
            <Text style={ui.hint} testID={rc?.exhausted ? 'offline-recv-exhausted' : 'offline-recv-rotate'}>{ot(lang, rc?.exhausted ? 'receiveExhausted' : 'receiveRotate')}</Text>
          </>
        ) : <Text style={ui.hint} testID="offline-recv-loading">{ot(lang, rcErr ? 'balanceUnknown' : 'loading')}</Text>}
        <Text style={ui.hint}>{ot(lang, 'receiveHint')}</Text>
      </Card>
      {pending.map((p) => (
        <Card key={p.requestIdHex}>
          <Text style={st.signerName}>{dispBsv(p.amount, lang)} BSV · {p.fingerprint}</Text>
          {!p.expired ? <Btn small title={ot(lang, 'scanAnswer')} onPress={() => onScan(p.requestIdHex)} /> : <Text style={ui.hint}>{ot(lang, 'expired')}</Text>}
        </Card>
      ))}
      <Btn testID="offline-send" title={ot(lang, 'sendOffline')} onPress={onSend} disabled={!funds || funds.total === 0n} />
      {confirm ? (
        <Notice kind="danger">
          <Text style={st.nText}>{ot(lang, 'unpairConfirm')}</Text>
          <Btn kind="danger" title={ot(lang, 'yesRemove')} onPress={onRemove} />
          <Btn kind="ghost" title={ot(lang, 'cancel')} onPress={() => setConfirm(false)} />
        </Notice>
      ) : <Btn kind="ghost" title={ot(lang, 'unpair')} onPress={() => setConfirm(true)} />}
    </>
  );
}

function SendForm({ lang, busy, err, onCancel, onPrepare }: { lang: string; busy: boolean; err: string | null; onCancel: () => void; onPrepare: (to: string, sats: bigint, rate: number | 'normal') => void }) {
  const [to, setTo] = useState('');
  // UI-Fix 2.12.2026: Gebühr wie beim normalen Senden – automatisch (Wallet-Regel N6) oder eigener Satz (sat/kB)
  const [feeCustom, setFeeCustom] = useState(false);
  const [rateText, setRateText] = useState('');
  const [amount, setAmount] = useState('');
  const [e, setE] = useState<string | null>(null);
  const submit = () => {
    const addr = to.trim();
    if (!isValidAddressFor(addr, getNetwork())) return setE(ot(lang, 'badAddress'));
    const sats = parseBsvAmount(amount);
    if (sats === null) return setE(ot(lang, 'badAmount'));
    if (sats < 55n) return setE(ot(lang, 'e_DUST_AMOUNT')); // K-9: gleiche Untergrenze wie normales Senden (55 sats)
    if (BigInt(sats) > maxSendSatsFor(getNetwork())) return setE(ot(lang, 'betaLimit', { max: limitText(lang) }));
    let rate: number | 'normal' = 'normal';
    if (feeCustom) {
      const r = Number(rateText);
      if (!/^\d{1,5}$/.test(rateText) || r < MIN_FEE_RATE || r > OFFLINE_MAX_RATE) return setE(ot(lang, 'feeBad'));
      rate = r / 1000; // sat/kB → sat/Byte (Offline-Signer-Protokoll)
    }
    setE(null);
    Keyboard.dismiss();
    onPrepare(addr, sats, rate);
  };
  return (
    <>
      <Text style={st.h2}>{ot(lang, 'sendOffline')}</Text>
      <Field testID="offline-to-input" label={ot(lang, 'to')} value={to} onChangeText={(t) => { setTo(t); setE(null); }} mono multiline />
      <Field testID="offline-amount-input" label={ot(lang, 'amount')} value={amount} onChangeText={(t) => { setAmount((p) => limitAmountInput(t, 8, p)); setE(null); }} keyboardType="decimal-pad" />
      <Text style={ui.hint}>{ot(lang, 'betaLimit', { max: limitText(lang) })}</Text>
      <Text style={st.feeLabel}>{ot(lang, 'feeT')}</Text>
      <View style={ui.wrapRow}>
        <Chip testID="offline-fee-auto" on={!feeCustom} title={ot(lang, 'feeAuto')} onPress={() => { setFeeCustom(false); setE(null); }} />
        <Chip testID="offline-fee-custom" on={feeCustom} title={ot(lang, 'feeCustom')} onPress={() => { setFeeCustom(true); setE(null); }} />
      </View>
      {feeCustom ? (
        <Field testID="offline-fee-input" label={ot(lang, 'feeRate')} value={rateText} keyboardType="number-pad" placeholder="110"
          onChangeText={(v) => { setRateText(v.replace(/[^0-9]/g, '').slice(0, 5)); setE(null); }} />
      ) : null}
      <Text style={ui.hint} testID="offline-fee-hint">{ot(lang, feeCustom ? 'feeCustomHint' : 'feeAutoHint')}</Text>
      {e ? <Text style={ui.err} testID="offline-form-error">{e}</Text> : null}
      <Btn testID="offline-prepare" title={ot(lang, 'prepare')} busy={busy} onPress={submit} />
      {/* N1 (12.12.): Fehler nach „Vorbereiten“ direkt unter dem Knopf wie am Desktop – sonst steht er oben im Scrollbereich und ist auf kleinen Bildschirmen nicht sofort sichtbar. */}
      {err ? <Notice kind="danger" testID="offline-error">{err}</Notice> : null}
      <Btn kind="ghost" title={ot(lang, 'cancel')} onPress={() => { Keyboard.dismiss(); onCancel(); }} />
    </>
  );
}

const st = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10, gap: 10, backgroundColor: colors.bgElevated, borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
  backBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.line2, alignItems: 'center', justifyContent: 'center' },
  hTitle: { color: colors.text, fontWeight: '800', fontSize: 16 },
  hBadge: { color: colors.gold, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  body: { padding: 18, gap: 14, paddingBottom: 40 },
  h2: { color: colors.text, fontSize: 22, fontWeight: '800' },
  nText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  signerName: { color: colors.text, fontWeight: '800', fontSize: 16 },
  big: { color: colors.text, fontSize: 30, fontWeight: '800' },
  unit: { color: colors.muted, fontSize: 16, fontWeight: '700' },
  addr: { color: colors.text, fontFamily: 'monospace', fontSize: 17, lineHeight: 26, letterSpacing: 0.5 },
  addrEnd: { color: colors.gold, fontWeight: '800' },
  fp: { borderWidth: 1, borderColor: colors.warnBorder, backgroundColor: colors.warnBg, borderRadius: 14, padding: 14, gap: 4, alignItems: 'center' },
  fpLabel: { color: colors.muted, fontSize: 11, letterSpacing: 1, fontWeight: '700', textAlign: 'center' },
  fpWords: { color: colors.goldText, fontSize: 26, fontWeight: '900', letterSpacing: 1 },
  prog: { color: colors.goldText, fontWeight: '800', fontSize: 14 },
  feeLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
}));
