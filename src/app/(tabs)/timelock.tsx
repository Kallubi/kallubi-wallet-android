/**
 * r4 – Spar-Tresor (früher „Timelock“): Ziel, Countdown, Sperre gegen Spontanausgaben, Abkühlzeit bei vorzeitiger Freigabe.
 * EHRLICH: Die Sperre gilt nur in dieser App – sie steht nicht auf der Blockchain (siehe Hinweis oben im Bildschirm).
 */
import { useCallback, useEffect, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useWallet } from '@/context/WalletContext';
import { colors, themed } from '@/theme/kallubi';
import { Btn, Card, Chip, Field, Header, Notice, Screen, ui } from '@/components/ui';
import { useR4 } from '@/components/useR4';
import { errText } from '@/i18n/errors';
import { useMoney } from '@/components/Money';
import { activeLockedSats, addLock, AppLock, loadLocks, saveLocks } from '@/services/locks';
import {
  cancelEarly, coolingLeftMs, EARLY_COOLDOWN_HOURS, goalProgress, parseDateTimeInput, PRESETS, release, releaseState, remaining,
  requestEarly, spendable, timeProgress, topUp, unlockFromPreset, validateVault,
} from '@/services/vault';
import { bsvToSats } from '@/services/bsvAmount';
import { newWalletId } from '@/services/importFile';
import { LASTGOOD_MAX_MS } from '@/services/balanceStore';
import { limitAmountInput } from '@/services/amountInput';
import { amountMachine } from '@/services/amountInput';
import { dateLocale } from '@/i18n/locale';

const PRESET_KEY = { '1w': 'vtPreset1w', '1m': 'vtPreset1m', '3m': 'vtPreset3m', '6m': 'vtPreset6m', '1y': 'vtPreset1y' } as const;

export default function VaultScreen() {
  const { session, sats: satsNow, balAt, balStale, refreshMeta, lang } = useWallet();
  const R = useR4();
  const money = useMoney();
  const addr = session?.wallet.address ?? '';
  const [all, setAll] = useState<AppLock[]>([]);
  const [now, setNow] = useState(Date.now());
  // Nachtrag 9 (gleich wie Desktop LASTGOOD_MAX_MS): ein alter Stand gilt für den Tresor höchstens 10 Minuten
  const sats = satsNow != null && balStale && (balAt == null || now - balAt > LASTGOOD_MAX_MS) ? null : satsNow;
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [goal, setGoal] = useState('');
  const [preset, setPreset] = useState<string>('1m');
  const [custom, setCustom] = useState('');
  const [customTime, setCustomTime] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [topId, setTopId] = useState<string | null>(null);
  const [topAmt, setTopAmt] = useState('');

  const reload = useCallback(async () => setAll(await loadLocks()), []);
  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(t); }, []);
  if (!session) return null;

  const mine = all.filter((l) => l.walletAddress === addr);
  const active = mine.filter((l) => l.status === 'active');
  const history = mine.filter((l) => l.status === 'released');
  const locked = activeLockedSats(all, addr);
  const free = spendable(sats, locked);
  const fmt = (n: number) => money.bsv(n);
  const errMsg = (e: any) => {
    const m = String(e?.message || '');
    if (/^VAULT_/.test(m)) return errText(lang, e);
    return /Ungültiger Betrag/.test(m) ? R('vtErrAmt') : errText(lang, e);
  };
  const persist = async (next: AppLock[]) => { await saveLocks(next); setAll(next); refreshMeta(true).catch(() => {}); };
  const replace = (l: AppLock) => persist(all.map((x) => (x.id === l.id ? l : x)));

  const create = async () => {
    Keyboard.dismiss(); // Tresor anlegen: Tastatur zu (Fehler/Ergebnis sichtbar)
    setErr(null);
    try {
      const unlockUnix = custom.trim() ? parseDateTimeInput(custom, customTime) : customTime.trim() ? null : unlockFromPreset(PRESETS.find((p) => p.id === preset)!.days);
      if (unlockUnix == null) throw new Error('VAULT_DATE');
      const v = validateVault({ name, sats: bsvToSats(amountMachine(amount) ?? ''), unlockUnix, goalSats: goal.trim() ? bsvToSats(amountMachine(goal) ?? '') : null }, free ?? 0);
      await addLock({ id: newWalletId(), sats: v.sats, unlockUnix: v.unlockUnix, walletAddress: addr, createdAt: Date.now(), name: v.name, goalSats: v.goalSats });
      setName(''); setAmount(''); setGoal(''); setCustom(''); setCustomTime('');
      await reload();
    } catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Screen testID="vault">
      <Header title={R('vtTitle')} sub={R('vtSub')} />
      <Notice kind="warn" title={'⚠ ' + R('vtHonestT')} testID="vault-honest">
        <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>{R('vtHonest')}</Text>
      </Notice>
      <Text style={ui.hint} testID="vault-avail">{R('vtAvail', { l: fmt(locked), f: free == null ? '—' : fmt(free) })}</Text>

      {active.map((l) => {
        const st = releaseState(l, now);
        const rem = remaining(l.unlockUnix, now);
        const gp = goalProgress(l.sats, l.goalSats);
        const tp = timeProgress(l.createdAt, l.unlockUnix, now);
        const cd = coolingLeftMs(l, now);
        return (
          <Card key={l.id} testID={'vault-' + l.id}>
            <View style={s.rowBetween}>
              <Text style={s.name}>{l.name || R('vtTitle')}</Text>
              <Text style={[s.badge, st === 'ready' && { color: colors.ok }]}>{st === 'ready' ? R('vtReady') : st === 'cooling' ? R('vtCooling') : R('vtLocked')}</Text>
            </View>
            <Text style={s.amt}>{fmt(l.sats)} BSV</Text>
            {money.fiat(l.sats) ? <Text style={ui.hint}>{money.fiat(l.sats)}</Text> : null}
            <View style={s.bar}><View style={[s.barFill, { width: `${Math.round(tp * 100)}%` }]} /></View>
            <Text style={ui.hint} testID="vault-countdown">{rem.done ? R('vtReady') : R('vtLeft', { d: rem.days, h: rem.hours, m: rem.minutes })} · {new Date(l.unlockUnix * 1000).toLocaleDateString(dateLocale(lang))} {new Date(l.unlockUnix * 1000).toLocaleTimeString(dateLocale(lang), { hour: '2-digit', minute: '2-digit' })}</Text>
            {gp != null ? (
              <>
                <View style={s.bar}><View style={[s.barFill, { width: `${Math.round(gp * 100)}%`, backgroundColor: colors.ok }]} /></View>
                <Text style={ui.hint}>{R('vtGoalProg', { p: Math.round(gp * 100) })} · {fmt(l.goalSats!)} BSV</Text>
              </>
            ) : null}
            {st === 'cooling' ? <Text style={s.cool}>{R('vtEarlyLeft', { h: Math.floor(cd / 3_600_000), m: Math.ceil((cd % 3_600_000) / 60_000) })}</Text> : null}
            {st === 'ready' ? <Btn testID="vault-release" title={R('vtRelease')} onPress={() => { Keyboard.dismiss(); replace(release(l, Date.now())); }} /> : null}
            {st !== 'ready' ? (
              <View style={ui.row}>
                <Btn small kind="ghost" style={{ flex: 1 }} title={R('vtTopUp')} onPress={() => { Keyboard.dismiss(); setTopId(topId === l.id ? null : l.id); setTopAmt(''); }} />
                {st === 'locked' ? <Btn small kind="ghost" style={{ flex: 1 }} title={R('vtEarly')} onPress={() => { Keyboard.dismiss(); replace(requestEarly(l, Date.now())); }} />
                  : <Btn small kind="ghost" style={{ flex: 1 }} title={R('vtEarlyCancel')} onPress={() => { Keyboard.dismiss(); replace(cancelEarly(l)); }} />}
              </View>
            ) : null}
            {st === 'locked' ? <Text style={ui.hint}>{R('vtEarlyInfo', { h: EARLY_COOLDOWN_HOURS })}</Text> : null}
            {topId === l.id ? (
              <>
                <Field label={R('vtTopUpAmt')} value={topAmt} keyboardType="decimal-pad" onChangeText={(v) => setTopAmt((p) => limitAmountInput(v, 8, p, true))} />
                <Btn title={R('vtTopUp')} disabled={!topAmt} onPress={async () => {
                  Keyboard.dismiss();
                  try { setErr(null); await replace(topUp(l, bsvToSats(amountMachine(topAmt) ?? ''), free ?? 0)); setTopId(null); } catch (e) { setErr(errMsg(e)); }
                }} />
              </>
            ) : null}
          </Card>
        );
      })}
      {active.length === 0 ? <Text style={ui.hint}>{R('vtEmpty')}</Text> : null}

      <Card testID="vault-new">
        <Text style={s.kicker}>{R('vtNew').toUpperCase()}</Text>
        <Field testID="vault-name" label={R('vtName')} value={name} maxLength={40} onChangeText={setName} />
        <Field testID="vault-amount" label={R('vtAmount')} value={amount} keyboardType="decimal-pad" onChangeText={(v) => setAmount((p) => limitAmountInput(v, 8, p, true))} />
        <Field testID="vault-goal" label={R('vtGoal')} value={goal} keyboardType="decimal-pad" onChangeText={(v) => setGoal((p) => limitAmountInput(v, 8, p, true))} />
        <Text style={s.label}>{R('vtUntil')}</Text>
        <View style={ui.wrapRow}>
          {PRESETS.map((p) => <Chip key={p.id} testID={'vault-preset-' + p.id} on={!custom.trim() && preset === p.id} title={R(PRESET_KEY[p.id])} onPress={() => { setPreset(p.id); setCustom(''); setCustomTime(''); }} />)}
        </View>
        <View style={[ui.row, { alignItems: 'flex-end' }]}>
          <View style={{ flex: 3 }}><Field testID="vault-date" label={R('vtDate')} value={custom} placeholder="31.12.2027" onChangeText={setCustom} /></View>
          <View style={{ flex: 2 }}><Field testID="vault-time" label={R('vtTime')} value={customTime} placeholder="18:30" keyboardType="numbers-and-punctuation" maxLength={5} onChangeText={setCustomTime} /></View>
        </View>
        <Btn testID="vault-create" title={R('vtCreate')} onPress={create} />
        {err ? <Text style={ui.err} testID="vault-error">{err}</Text> : null}
      </Card>

      {history.length ? (
        <Card>
          {history.slice(0, 10).map((l) => (
            <Text key={l.id} style={ui.hint}>✓ {l.name || R('vtTitle')} · {fmt(l.sats)} BSV · {l.releasedAt ? new Date(l.releasedAt).toLocaleDateString(dateLocale(lang)) : ''}</Text>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

const s = themed(() => StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { color: colors.text, fontSize: 18, fontWeight: '800' },
  badge: { color: colors.goldText, fontSize: 12, fontWeight: '800' },
  amt: { color: colors.goldText, fontSize: 22, fontWeight: '800' },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.card2, borderWidth: 1, borderColor: colors.cardBorder, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: colors.gold },
  cool: { color: colors.goldText, fontWeight: '700' },
  kicker: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
}));
