/** r4 – neue Einstellungs-Karten: Anzeige (Modus/Währung/Privat), App-Sperre (PIN/Biometrie), Sicherung, Hilfe, Rechtliches, Über. */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useWallet } from '@/context/WalletContext';
import { useTheme } from '@/theme/ThemeProvider';
import { colors, themed } from '@/theme/kallubi';
import { Btn, Card, Chip, Field, Notice, ToggleRow, ui } from '@/components/ui';
import { PinPad } from '@/components/PinPad';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { useR4 } from '@/components/useR4';
import { pin as pinStore, isWeakPin } from '@/services/pin';
import { bioAvailable, disableBio, enableBio, isBioEnabled } from '@/services/bio';
import { RELEASE_CERT_SHA256, SOURCE_URL, SUPPORT_X_URL } from '@/config/legal';
import Constants from 'expo-constants';
import { errText } from '@/i18n/errors';
import { UpdateCard } from '@/features/update/UpdateUI';
import { updateSupported } from '@/features/update/updateRuntime';
import { lx } from '@/i18n/lang';

 
const VERSION: string = require('../../package.json').version;

export type SettingsSection = 'security' | 'backup' | 'display' | 'advanced' | 'about';

export function SettingsR4({ section }: { section: SettingsSection }) {
  const { session, lang, revealSeed, currency, setCurrency, hideAmounts, setHideAmounts } = useWallet();
  const { pref, setPref } = useTheme();
  const R = useR4();
  const router = useRouter();
  const id = session?.wallet.id ?? '';
  const [hasPin, setHasPin] = useState(false);
  const [bioHw, setBioHw] = useState(false);
  const [bioOn, setBioOn] = useState(false);
  const [pinStep, setPinStep] = useState<null | 'pw' | 'new' | 'repeat'>(null);
  const [pw, setPw] = useState('');
  // UI-Fix 2.12.: eigenes Feld für Biometrie – vorher teilten PIN- und Biometrie-Passwortfeld denselben Wert (Tippen in einem füllte beide)
  const [bioPw, setBioPw] = useState('');
  const [first, setFirst] = useState('');
  const [pad, setPad] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // UI-Fix 2.12.: Passwort-/PIN-Prüfung rechnet scrypt (Sekunden) → Ladekreis + keine Doppel-Taps
  const [busy, setBusy] = useState(false);
  const withBusy = async (fn: () => Promise<void>) => { Keyboard.dismiss(); if (busy) return; setBusy(true); try { await fn(); } finally { setBusy(false); } };

  const reload = useCallback(async () => {
    if (!id) return;
    setHasPin(await pinStore.has(id).catch(() => false));
    setBioHw(await bioAvailable().catch(() => false));
    setBioOn(await isBioEnabled(id).catch(() => false));
  }, [id]);
  useEffect(() => { reload(); }, [reload]);
  // Tippschutz nur auf der Sperr-/PIN-/Passwort-Karte (nicht Anzeige/Über)
  useObscuredTouchGuard(section === 'security');
  if (!session) return null;

  const verifyPw = async () => { await revealSeed(pw); };
  const startPin = () => { setErr(null); setMsg(null); setPw(''); setFirst(''); setPinStep('pw'); };
  const toggleBio = () => withBusy(async () => {
    setErr(null); setMsg(null);
    try {
      if (bioOn) { await disableBio(id); setMsg(R('lkBio') + ': ' + R('lkPinOff')); }
      else { await revealSeed(bioPw); await enableBio(id, bioPw, R('lkBio')); setMsg(R('lkBio') + ' ✓'); setBioPw(''); }
      await reload();
    } catch (e) { setErr(errText(lang, e)); }
  });
  const onPinDone = async (p: string) => {
    setErr(null);
    if (pinStep === 'new') {
      if (isWeakPin(p)) { setErr(R('lkPinWeak')); setPad((k) => k + 1); return; }
      setFirst(p); setPinStep('repeat'); setPad((k) => k + 1);
    } else if (pinStep === 'repeat') {
      if (p !== first) { setErr(R('lkPinMismatch')); setFirst(''); setPinStep('new'); setPad((k) => k + 1); return; }
      await withBusy(async () => {
        try { await pinStore.setup(id, p, pw); setPinStep(null); setPw(''); setFirst(''); setMsg(R('lkPinOn')); await reload(); }
        catch (e) { setErr(errText(lang, e)); setFirst(''); setPinStep('new'); setPad((k) => k + 1); }
      });
    }
  };
  return (
    <>
{section === 'display' ? (
      <Card testID="settings-display">
        <Text style={s.kicker}>{R('stDisplay').toUpperCase()}</Text>
        <Text style={s.label}>{R('appearance')}</Text>
        <View style={ui.wrapRow}>
          {(['system', 'dark', 'light'] as const).map((m) => (
            <Chip key={m} testID={'set-theme-' + m} on={pref === m} title={R(m === 'system' ? 'apSystem' : m === 'dark' ? 'apDark' : 'apLight')} onPress={() => setPref(m)} />
          ))}
        </View>
        <Text style={s.label}>{R('currency')}</Text>
        <View style={ui.wrapRow}>
          {(['EUR', 'USD'] as const).map((c) => <Chip key={c} testID={'set-cur-' + c} on={currency === c} title={c === 'EUR' ? 'EUR €' : 'USD $'} onPress={() => setCurrency(c)} />)}
        </View>
        <Text style={ui.hint}>{R('currencyHint')}</Text>
        <ToggleRow testID="set-privacy" title={R('privacyTitle')} hint={R('privacyHint')} value={hideAmounts} onChange={setHideAmounts} />
      </Card>
) : null}

{section === 'security' ? (
      <Card testID="settings-lock">
        <Text style={s.kicker}>{R('lkTitle').toUpperCase()}</Text>
        <Text style={s.row}>{R('lkPin')}: <Text style={{ color: hasPin ? colors.ok : colors.muted }}>{hasPin ? R('lkPinOn') : R('lkPinOff')}</Text></Text>
        <Text style={ui.hint}>{R('lkPinHint')}</Text>
        {pinStep === null ? (
          <View style={ui.row}>
            <Btn testID="set-pin" small kind="ghost" style={{ flex: 1 }} title={hasPin ? R('lkPinChange') : R('lkPinSet')} onPress={startPin} />
            {hasPin ? <Btn small kind="ghost" style={{ flex: 1 }} title={R('lkPinRemove')} onPress={async () => { await pinStore.remove(id); await reload(); setMsg(R('lkPinOff')); }} /> : null}
          </View>
        ) : pinStep === 'pw' ? (
          <>
            <Field testID="set-pin-pw" label={R('lkSetupPw')} secureTextEntry value={pw} onChangeText={setPw} autoCapitalize="none" autoCorrect={false} />
            <Btn testID="set-pin-continue" title={R('continue')} disabled={!pw} busy={busy} onPress={() => withBusy(async () => { try { setErr(null); await verifyPw(); setPinStep('new'); setPad((k) => k + 1); } catch (e) { setErr(errText(lang, e)); } })} />
            <Btn kind="link" title={R('cancel')} onPress={() => { Keyboard.dismiss(); setPinStep(null); }} />
          </>
        ) : (
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Text style={s.label}>{pinStep === 'new' ? R('lkPinNew') : R('lkPinRepeat')}</Text>
            <PinPad resetKey={pad} onComplete={onPinDone} disabled={busy} />
            {busy ? <ActivityIndicator testID="set-pin-busy" color={colors.gold} /> : null}
            <Btn kind="link" title={R('cancel')} onPress={() => setPinStep(null)} />
          </View>
        )}
        <Text style={ui.hint}>{R('lkPinLimit')}</Text>

        <Text style={s.row}>{R('lkBio')}: <Text style={{ color: bioOn ? colors.ok : colors.muted }}>{bioHw ? (bioOn ? R('lkPinOn') : R('lkPinOff')) : R('lkBioNone')}</Text></Text>
        {bioHw ? (
          <>
            <Text style={ui.hint}>{R('lkBioHint')}</Text>
            {!bioOn ? <Field testID="set-bio-pw" label={R('lkSetupPw')} secureTextEntry value={bioPw} onChangeText={setBioPw} autoCapitalize="none" autoCorrect={false} /> : null}
            <Btn testID="set-bio" small kind="ghost" title={bioOn ? R('lkPinOff') : R('lkBio')} disabled={!bioOn && !bioPw} busy={busy} onPress={toggleBio} />
          </>
        ) : null}
        <Text style={ui.hint}>{R('lkSendEvery')}</Text>
        {msg ? <Text style={ui.ok}>{msg}</Text> : null}
        {err ? <Text style={ui.err}>{err}</Text> : null}
      </Card>
) : null}

      {/* 1.0.4 (11.12.): Sicherungs-Status + „Jetzt sichern“ stehen jetzt direkt in der Karte „Seed-Wörter“ (more.tsx) */}
      {section === 'about' ? (
      <Card testID="settings-about">
        <Text style={s.kicker}>{R('stAbout').toUpperCase()}</Text>
        <Btn small kind="link" title={R('spOpenX') + ' · @KallubiBSV ↗'} onPress={() => Linking.openURL(SUPPORT_X_URL)} />
        {SOURCE_URL ? <Btn small kind="link" title={(lx(lang, "inline.settingsr4.01", ('Quellcode ansehen'), ('View source code'))) + ' ↗'} onPress={() => Linking.openURL(SOURCE_URL)} /> : null}
        <Text style={ui.hint} testID="about-version">{R('spVersion')} {VERSION} (build {String((Constants.expoConfig as any)?.android?.versionCode ?? '?')}) · {R('legalSource')}</Text>
        <Text style={ui.hint} testID="about-verify">
          {lx(lang, "inline.settingsr4.02", ('Echtheit prüfen: Auf einem Rechner „apksigner verify --print-certs kallubi.apk“ ausführen. Die Zertifikats-SHA-256 muss so lauten:'), ('Verify authenticity: on a computer run “apksigner verify --print-certs kallubi.apk”. The certificate SHA-256 must be:'))}
        </Text>
        <Text selectable style={[ui.hint, { fontFamily: 'monospace', fontSize: 11 }]}>{RELEASE_CERT_SHA256}</Text>
      </Card>
      ) : null}
      {section === 'about' && updateSupported() ? (
        <Card testID="settings-updates">
          <Text style={s.kicker}>{lx(lang, "inline.settingsr4.03", ('UPDATES'), ('UPDATES'))}</Text>
          <UpdateCard lang={lang} />
        </Card>
      ) : null}
    </>
  );
}

const s = themed(() => StyleSheet.create({
  kicker: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  row: { color: colors.text, fontSize: 14, fontWeight: '700' },
}));
export { Notice };
