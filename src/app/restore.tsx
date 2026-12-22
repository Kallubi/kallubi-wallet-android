import { isExtraLang } from '@/i18n/lang';
import { xl } from '@/locales/langs';
/**
 * r4 – EIN Weg zum Wiederherstellen: Seed-Wörter, privater Schlüssel (WIF/64-hex) oder Kallubi-Sicherungsdatei.
 * Format wird automatisch erkannt. Bei Seeds scannt die App alle gängigen Wallet-Arten (Gap 200) mit Fortschrittsanzeige.
 * Ein Netzwerkfehler wird NIE als „leer“ gewertet.
 */
import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { MIN_PASSWORD, pwLength, useWallet } from '@/context/WalletContext';
import { colors, mono, themed } from '@/theme/kallubi';
import { Btn, Card, Check, Field, Header, Label, Notice, Screen, ui } from '@/components/ui';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { Logo } from '@/components/Logo';
import { PasswordHint } from '@/components/PasswordHint';
import { useR4 } from '@/components/useR4';
import { cleanSeedText, detectInput, planImport, RESTORE_GAP, CENTBEE_DEEP_GAP, scanAll, ImportPlan, RestoreHit, RestoreProgress } from '@/services/restore';
import { passphraseVariants, pickVariant } from '@/services/passphrase';
import { fetchAddressesUsed, fetchBalancesBulk } from '@/services/chain';
import { formatBsvDisplay } from '@/services/bsvAmount';
import { getNetwork } from '@/services/network';
import { pickImportFile } from '@/services/pickFile';
import { clearClipboardIfSecret } from '@/services/clipboard';
import { looksLikeSecret } from '@/services/secretLike';
import { errText } from '@/i18n/errors';
import { satsToFiatText } from '@/services/fiat';

type Step = 'input' | 'scan' | 'result';

export default function RestoreScreen() {
  useObscuredTouchGuard();
  const { session, lang, restoreWallets, importKey, importBackupFile, prices, currency } = useWallet();
  const R = useR4();
  const router = useRouter();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [bpw, setBpw] = useState('');
  const [pp, setPp] = useState('');
  const [adv, setAdv] = useState(false);
  const [step, setStep] = useState<Step>('input');
  const [prog, setProg] = useState<RestoreProgress | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  /** r22: Passphrase, mit der gefunden wurde (genau eingegeben oder – bei Leerzeichen am Rand – gekürzt) */
  const [ppUsed, setPpUsed] = useState<{ pp: string; trimmed: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelled = useRef(false);
  const seedRef = useRef('');
  /** r23: Treffer des letzten Suchlaufs (für die Centbee-Tiefensuche, die nur die Centbee-Zeile ersetzt) */
  const hitsRef = useRef<RestoreHit[]>([]);
  const [deepDone, setDeepDone] = useState(false);
  const [deepRun, setDeepRun] = useState(false);
  // RC2 (N1): nichts gefunden → erst öffnen, wenn bestätigt „Ich weiß, dass diese Wallet leer ist“ (gleich wie Desktop rsEmptyOk)
  const [emptyOk, setEmptyOk] = useState(false);

  // Vollprüfung 30.11. (V-01, gleich wie Desktop wallets:checkSeed): Steht der Seed im Feld, eine eingefügte Kopie in der
  // Zwischenablage sofort leeren – auch bei ungültigem Seed, Abbruch oder Fehler (vorher nur nach erfolgreichem Öffnen).
  const seedWordCount = cleanSeedText(text).split(' ').filter(Boolean).length;
  useEffect(() => {
    if (seedWordCount < 11) return;
    const t = setTimeout(() => { clearClipboardIfSecret(looksLikeSecret).catch(() => {}); }, 250);
    return () => clearTimeout(t);
  }, [seedWordCount, text]);
  useEffect(() => () => { clearClipboardIfSecret(looksLikeSecret).catch(() => {}); }, []);

  if (session) return <Redirect href="/" />;

  const det = detectInput(text);
  const words = det.kind === 'seed' ? det.seed!.split(' ').length : cleanSeedText(text).split(' ').filter(Boolean).length;
  const looksSeed = det.kind === 'unknown' && words >= 2;
  const needPw = det.kind === 'seed' || det.kind === 'wif' || det.kind === 'hex';
  // r21: gleiche Grenze wie restoreWallets()/importKey() (12) – vorher 8: der lange Scan lief, und erst „Öffnen“ meldete „Passwort min. 12 Zeichen“
  const pwOk = pwLength(pw) >= MIN_PASSWORD && pw === pw2; // r22: Zeichen (Code-Points) wie Desktop
  const canGo = det.kind === 'backup' ? bpw.length > 0 : needPw && pwOk;
  const net = getNetwork();

  const pickFile = async () => {
    Keyboard.dismiss(); // Datei-Auswahl ist ein System-Dialog
    setErr(null);
    try {
      const f = await pickImportFile(lang);
      if (f) setText(f.text);
    } catch (e) { setErr(errText(lang, e)); }
  };

  const go = async () => {
    Keyboard.dismiss(); // Pruefen/Suchen/Importieren: Tastatur zu (Scan-Fortschritt, Ergebnis, Sitzungswechsel)
    setErr(null); setMsg(null);
    try {
      if (det.kind === 'backup') {
        setBusy(true);
        const r = await importBackupFile(text, bpw);
        setMsg(R('rsBackupDone', { n: r.count }));
        setText(''); setBpw('');
        setTimeout(() => router.replace('/'), 900);
      } else if (det.kind === 'wif' || det.kind === 'hex') {
        setBusy(true);
        await importKey(name, text.trim(), pw);
        // Sitzung wird gesetzt → Redirect
      } else if (det.kind === 'seed') {
        seedRef.current = det.seed!;
        await runScan();
      }
    } catch (e) { setErr(errText(lang, e)); }
    finally { setBusy(false); }
  };

  const runScan = async () => {
    cancelled.current = false;
    setStep('scan'); setProg(null); setErr(null);
    try {
      const mn = seedRef.current;
      // r22: Passphrase GENAU wie eingegeben; bei Leerzeichen am Rand zusätzlich die gekürzte Form (ältere Android-Wallets) – wie Desktop
      const variants = passphraseVariants(pp);
      const results: Awaited<ReturnType<typeof scanAll>>[] = [];
      for (const v of variants) {
        results.push(await scanAll({
          mnemonic: mn, passphrase: v, net,
          isUsed: async (a) => { if (cancelled.current) throw new Error('CANCELLED'); return fetchAddressesUsed(a); },
          getBalances: fetchBalancesBulk,
          onProgress: setProg,
        }));
        if (cancelled.current) return;
      }
      const k = pickVariant(results.map((r) => r.hits.reduce((a, h) => a + h.txCount, 0)));
      const chosen = variants[k] as string;
      setPpUsed({ pp: chosen, trimmed: k === 1 });
      hitsRef.current = (results[k] as Awaited<ReturnType<typeof scanAll>>).hits;
      setDeepDone(false);
      setEmptyOk(false); // RC2 (N1): neues Ergebnis → Häkchen neu setzen
      setPlan(planImport(hitsRef.current, net, mn, chosen));
      setStep('result');
    } catch (e: any) {
      if (cancelled.current || String(e?.message) === 'CANCELLED') { setStep('input'); return; }
      setErr(String(e?.message) === 'RATE_LIMITED' ? R('rsRateLimited') : R('rsScanFailed'));
      setStep('input');
    }
  };

  /** r23: Centbee-Tiefensuche (Lücke 3500 wie das offizielle Centbee-Werkzeug) – gleiche Passphrase wie der erste Lauf, Ergebnis ersetzt nur Centbee. */
  const runCentbeeDeep = async () => {
    cancelled.current = false;
    setDeepRun(true);
    setStep('scan'); setProg(null); setErr(null);
    try {
      const mn = seedRef.current;
      const chosen = ppUsed ? ppUsed.pp : pp;
      const r = await scanAll({
        mnemonic: mn, passphrase: chosen, net, centbeeDeep: true,
        isUsed: async (a) => { if (cancelled.current) throw new Error('CANCELLED'); return fetchAddressesUsed(a); },
        getBalances: fetchBalancesBulk,
        onProgress: setProg,
      });
      if (cancelled.current) return;
      const seen = new Set<string>();
      hitsRef.current = [...hitsRef.current.filter((h) => h.family !== 'centbee'), ...r.hits].filter((h) => (seen.has(h.address) ? false : (seen.add(h.address), true)));
      setDeepDone(true);
      setEmptyOk(false); // RC2 (N1): neues Ergebnis → Häkchen neu setzen
      setPlan(planImport(hitsRef.current, net, mn, chosen));
      setStep('result');
    } catch (e: any) {
      if (cancelled.current || String(e?.message) === 'CANCELLED') { setStep('result'); return; }
      setErr(String(e?.message) === 'RATE_LIMITED' ? R('rsRateLimited') : R('rsScanFailed'));
      setStep('result');
    } finally { setDeepRun(false); }
  };

  const open = async () => {
    Keyboard.dismiss();
    if (!plan) return;
    if (plan.empty && !emptyOk) { setErr(R('rsWhyEmpty')); return; } // RC2 (N1)
    setBusy(true); setErr(null);
    try {
      // r22: EINE Wallet – Empfangsadresse + alle gefundenen Pfade (knownPaths)
      // r23: plan.secret = Wörter (BIP39) bzw. „electrum:“ + Wörter (ElectrumSV-Standard-Seed)
      await restoreWallets(name, plan.secret, pw, ppUsed ? ppUsed.pp : pp, plan.paths.map((p) => p.path), plan.knownPaths);
      // Sitzung gesetzt → Redirect
    } catch (e) { setErr(errText(lang, e)); setBusy(false); }
  };

  const pct = prog ? Math.min(100, Math.round((prog.checked / Math.max(1, prog.estimatedTotal)) * 100)) : 0;
  const bsv = (n: number) => formatBsvDisplay(n, lang);

  return (
    <Screen testID="restore" kbBar={step === 'input' ? <Btn testID="restore-go-kb" title={det.kind === 'backup' ? R('rsGoBackup') : det.kind === 'wif' || det.kind === 'hex' ? R('rsGoKey') : R('rsGo')} busy={busy} disabled={!canGo} onPress={go} /> : undefined}>
      <View style={{ alignItems: 'center' }}><Logo height={34} /></View>
      <Header title={R('rsTitle')} sub={R('rsSub')} />

      {step === 'input' && (
        <Card>
          <Label>{R('rsInputLabel')}</Label>
          <TextInput testID="restore-input" style={[s.area, { fontFamily: mono }]} multiline value={text} onChangeText={setText}
            autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" textContentType="none" importantForAutofill="no"
            keyboardType="visible-password" /* r22: Tastatur lernt nichts (wie Seed-Sicherung) */
            placeholder="word1 word2 word3 …" placeholderTextColor={colors.dim} />
          <Text style={ui.hint}>{R('rsInputHint')}</Text>
          {text.trim() ? (
            <Text testID="restore-detect" style={[s.det, det.kind === 'unknown' && !looksSeed ? s.detBad : det.kind === 'unknown' || det.kind === 'electrum' ? s.detWarn : s.detOk]}>
              {det.kind === 'seed' ? '✓ ' + (det.seedType === 'electrum' ? R('rsSeedElectrum', { n: words }) : det.seedType === 'both' ? R('rsSeedBoth', { n: words }) : R('rsSeed', { n: words }))
                : det.kind === 'wif' || det.kind === 'hex' ? '✓ ' + R('rsKey')
                : det.kind === 'backup' ? '✓ ' + R('rsBackup')
                : det.kind === 'electrum' ? R('rsElectrum')
                : looksSeed && ![12, 15, 18, 21, 24].includes(words) ? R('rsLen', { n: words }) : R('rsUnknown')}
            </Text>
          ) : null}
          <Btn kind="ghost" testID="restore-pick" title={R('rsPickFile')} onPress={pickFile} />

          {det.kind === 'backup' ? (
            <Field testID="restore-bpw" label={R('rsBackupPw')} secureTextEntry value={bpw} onChangeText={setBpw} autoCapitalize="none" />
          ) : needPw ? (
            <>
              <Field testID="restore-name" label={R('rsName')} value={name} onChangeText={setName} maxLength={40} />
              <Field testID="restore-pw" label={R('rsPw')} secureTextEntry value={pw} onChangeText={setPw} autoCapitalize="none" autoCorrect={false} />
              <PasswordHint pw={pw} de={lang === 'DE'} lang={lang} />
              <Field testID="restore-pw2" label={R('rsPw2')} secureTextEntry value={pw2} onChangeText={setPw2} autoCapitalize="none" autoCorrect={false} />
              {det.kind === 'seed' ? (
                <>
                  <Btn kind="link" title={(adv ? '▲ ' : '▼ ') + R('rsAdvanced')} onPress={() => setAdv((v) => !v)} />
                  {adv ? (
                    <>
                      <Field testID="restore-pp" label={R('rsAdvanced')} secureTextEntry value={pp} onChangeText={setPp} autoCapitalize="none" autoCorrect={false} />
                      <Text style={ui.hint}>{R('rsPassphraseHint')}</Text>
                    </>
                  ) : null}
                </>
              ) : <Text style={ui.hint}>{R('rsWifWarn')}</Text>}
            </>
          ) : null}
          <Text style={ui.hint}>{R('rsNetNote', { net: net === 'test' ? 'Testnet' : 'Mainnet' })}</Text>
          <Btn testID="restore-go" title={det.kind === 'backup' ? R('rsGoBackup') : det.kind === 'wif' || det.kind === 'hex' ? R('rsGoKey') : R('rsGo')} busy={busy} disabled={!canGo} onPress={go} />
          <Btn kind="link" title={R('back')} onPress={() => { Keyboard.dismiss(); router.replace('/'); }} />
        </Card>
      )}

      {step === 'scan' && (
        <Card testID="restore-scan">
          <Text style={s.h}>{R('rsScanning')}</Text>
          <Text style={ui.hint}>{R('rsScanSub')}</Text>
          <View style={s.bar}><View style={[s.barFill, { width: `${pct}%` }]} /></View>
          <Text testID="restore-progress" style={s.prog}>{prog ? R('rsProgress', { c: prog.checked, t: prog.estimatedTotal }) : '…'}</Text>
          <Text style={ui.hint}>{R('rsFound', { n: prog?.found ?? 0 })} · gap {deepRun ? CENTBEE_DEEP_GAP : RESTORE_GAP}</Text>
          <Btn kind="ghost" title={R('rsStop')} onPress={() => { cancelled.current = true; setStep('input'); }} />
        </Card>
      )}

      {step === 'result' && plan && (
        <Card testID="restore-result">
          <Text style={s.h}>{R('rsDoneT')}</Text>
          <Text style={s.res}>
            {plan.totalSats > 0 ? R('rsDoneFunds', { n: 1 + plan.knownPaths.length, amt: bsv(plan.totalSats) }) : plan.empty ? R('rsDoneNone') : R('rsDoneUsedOne')}
          </Text>
          {plan.totalSats > 0 ? <Text style={ui.hint}>{satsToFiatText(plan.totalSats, prices, currency, lang) ? '≈ ' + satsToFiatText(plan.totalSats, prices, currency, lang) : ''}</Text> : null}
          {plan.paths.map((p) => (
            <View key={p.address} style={s.row}>
              <Text style={s.rowA}>{p.address.slice(0, 10)}…{p.address.slice(-8)}</Text>
              <Text style={s.rowB}>{restoreLabel(lang, p)}{p.sats ? ' · ' + bsv(p.sats) + ' BSV' : ''}</Text>
            </View>
          ))}
          {plan.knownPaths.length > 0 ? <Text testID="restore-one-wallet" style={ui.hint}>{R('rsHonest', { n: 1 + plan.knownPaths.length })}</Text> : null}
          {ppUsed?.trimmed ? <Notice kind="warn">{R('rsPpTrimmed')}</Notice> : null}
          {plan.electrum ? <Text testID="restore-electrum" style={ui.hint}>{R('rsElectrumWallet')}</Text> : null}
          {plan.extraFundedNotImported > 0 ? <Notice kind="warn">{R('rsOtherSeedType', { n: plan.extraFundedNotImported })}</Notice> : null}
          {deepDone ? <Text testID="restore-centbee-done" style={ui.hint}>{R('rsCentbeeDone')}</Text> : null}
          {plan.empty ? <Check testID="restore-empty-ok" label={R('rsEmptyOk')} value={emptyOk} onChange={(v) => { setEmptyOk(v); setErr(null); }} /> : null}
          <Btn testID="restore-open" title={R('rsOpen')} busy={busy} disabled={plan.empty && !emptyOk} onPress={open} />
          {plan.empty && !emptyOk ? <Text testID="restore-why-empty" style={ui.hint}>{R('rsWhyEmpty')}</Text> : null}
          {!deepDone && !plan.electrum ? <Btn kind="ghost" testID="restore-centbee-deep" title={R('rsCentbeeDeep')} onPress={runCentbeeDeep} /> : null}
          <Btn kind="ghost" testID="restore-back" title={R('back')} onPress={() => setStep('input')} />
        </Card>
      )}

      {err ? <Text style={ui.err} testID="restore-error">{err}</Text> : null}
      {msg ? <Text style={s.ok} testID="restore-msg">{msg}</Text> : null}
    </Screen>
  );
}

const s = themed(() => StyleSheet.create({
  area: { minHeight: 110, backgroundColor: colors.input, borderColor: colors.inputBorder, borderWidth: 1, borderRadius: 12, padding: 12, color: colors.text, fontSize: 14, textAlignVertical: 'top' },
  det: { fontSize: 13, fontWeight: '700' },
  detOk: { color: colors.ok }, detWarn: { color: colors.goldText }, detBad: { color: colors.danger },
  h: { color: colors.text, fontSize: 20, fontWeight: '800' },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.card2, borderWidth: 1, borderColor: colors.cardBorder, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: colors.gold },
  prog: { color: colors.text, fontWeight: '700' },
  res: { color: colors.text, fontSize: 15, lineHeight: 22 },
  row: { borderTopWidth: 1, borderTopColor: colors.cardBorder, paddingVertical: 8 },
  rowA: { color: colors.text, fontFamily: mono, fontSize: 13 },
  rowB: { color: colors.muted, fontSize: 12 },
  ok: { color: colors.ok, fontWeight: '700' },
}));

// i18n-105: restore path labels in the additional languages (by English label), English if missing
const RESTORE_LABEL_KEYS: Record<string, string> = {"BIP44 – Centi, Bitcoin.com, Money Button and others (m/44'/0'/0')": "restorePath.1", "BIP44 BSV – Exodus, ElectrumSV, RelayX, Yours and others (m/44'/236'/0')": "restorePath.2", "Yours ordinals / BSV account 2 (Exodus portfolio 2)": "restorePath.3", "Yours / Panda identity (m/0'/236'/0')": "restorePath.4", "BIP44 account 2 (Centbee change)": "restorePath.5", "ElectrumSV “standard” seed (not BIP39) · m/0/i": "restorePath.6", "BSV account 3 (Exodus portfolio 3)": "restorePath.7", "BIP44 account 3": "restorePath.8"};
function restoreLabel(lang: string, p: { label: string; labelEn?: string }): string {
  const en = p.labelEn ?? p.label;
  if (isExtraLang(lang)) { const k = RESTORE_LABEL_KEYS[en]; return k ? xl(lang, k, en) : en; }
  return lang === 'DE' ? p.label : (p.labelEn ?? p.label);
}
