import { isExtraLang, type Lang } from '@/i18n/lang';
import { xl, EXTRA_LANGS, LANG_NAMES } from '@/locales/langs';
import { offlineNetworkAllowed } from '@/services/offline/net';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  AppState,
  Keyboard,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { MIN_PASSWORD, pwLength, useWallet } from '@/context/WalletContext';
import { hasEdgeSpace } from '@/services/passphrase';
import { PasswordHint } from '@/components/PasswordHint';
import { colors, radius, themed } from '@/theme/kallubi';
import { detectDerivation, scanHd, scanMode1, pickBestPath, ScanHit } from '@/services/scan';
import { DEFAULT_PATH, PATH_PRESETS, validateMnemonic } from '@/services/wallet';
import { GAP_CHOICES, getScanGap, setScanGap } from '@/services/settings';
import SeedBackup from '@/components/SeedBackup';
import { Notice, ToggleRow, Tap } from '@/components/ui';
import { translate } from '@/i18n';
import {
  bioAvailable,
  disableBio,
  enableBio,
  hasLegacyBio,
  isBioEnabled,
  needsBioReenroll,
  unlockWithBio,
} from '@/services/bio';
import { errText } from '@/i18n/errors';
import { offlineEnabled, testnetEnabled } from '@/config/features';
import { Ionicons } from '@expo/vector-icons';
import { Logo } from '@/components/Logo';
import { SafeScroll, useKbAnchor } from '@/components/safe';
import { PinPad } from '@/components/PinPad';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { useR4 } from '@/components/useR4';
import { pin as pinStore } from '@/services/pin';
import { lx } from '@/i18n/lang';

// Start screen language picker (15.12.): all 12 languages, names in their own language
const START_LANGS: string[] = ['DE', 'EN', ...EXTRA_LANGS];
const langName = (code: string) => LANG_NAMES[code] || code;

export default function UnlockScreen() {
  useObscuredTouchGuard();
  const router = useRouter();
  const R = useR4();
  const [hasPin, setHasPin] = useState(false);
  const [usePw, setUsePw] = useState(false);
  const [pinReset, setPinReset] = useState(0);
  const {
    ready,
    wallets,
    network,
    setNetwork,
    session,
    lang,
    setLang,
    lastCreatedWords,
    clearLastCreatedWords,
    prepareMnemonic,
    saveNewWallet,
    advanced,
    setAdvanced,
    importAndUnlock, importKey,
    unlock, checkPassword,
    lock,
    remove,
    relockedId,
  } = useWallet();

  const [mode, setMode] = useState<'list' | 'new' | 'seed' | 'key'>('list');
  const [pick, setPick] = useState<'none' | 'mode' | 'path'>('none');
  const [langOpen, setLangOpen] = useState(false);
  const [pw2, setPw2] = useState('');
  const [seedLen, setSeedLen] = useState<12 | 24>(12);
  const [keyText, setKeyText] = useState('');
  const [customPath, setCustomPath] = useState("m/44'/0'/0'/0/0");
  const [customOn, setCustomOn] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [seed, setSeed] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [path, setPathRaw] = useState("m/44'/0'/0'/0/0");
  // true, sobald der Nutzer selbst eine Ableitung/einen Pfad/Treffer gewählt hat
  const [pathTouched, setPathTouched] = useState(false);
  const [autoChecked, setAutoChecked] = useState('');
  const [gap, setGap] = useState(20);
  const [scanInfo, setScanInfo] = useState<string | null>(null);
  const setPath = (p: string) => {
    setPathRaw(p);
    setPathTouched(true);
  };
  const [hits, setHits] = useState<ScanHit[]>([]);
  const [scanning, setScanning] = useState(false);
  // 1.0.4 (11.12.): nach der App-Wechsel-Sperre ist die eben benutzte Wallet schon gewählt → direkt PIN/Biometrie/Passwort
  const [selected, setSelected] = useState<string | null>(() => (relockedId && wallets.some((w) => w.id === relockedId) ? relockedId : null));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [bioHw, setBioHw] = useState(false);
  const [bioOnSelected, setBioOnSelected] = useState(false);
  // r2: neue Wallet wird erst NACH der Seed-Kontrolle gespeichert
  const [pendingNew, setPendingNew] = useState<{ name: string; password: string; passphrase: string; mnemonic: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  const de = lang === 'DE';
  const t0 = de
    ? {
        sub: 'Lokal verschlüsselte Wallets',
        netLabel: 'Netzwerk',
        testHint: 'Testnet: Testgeld ohne Wert – zum Ausprobieren. Hier gibt es eigene Wallets, getrennt vom Mainnet.',
        unlock: 'Entsperren',
        del: 'Löschen',
        newW: 'Neue Wallet',
        fromSeed: 'Aus Seed',
        pw: 'Passwort',
        show: 'Anzeigen',
        hide: 'Verbergen',
        create: 'Wallet erstellen',
        import: 'Importieren',
        name: 'Name',
        seed: '12 oder 24 Wörter',
        p13: 'Zusatzwort (Passphrase, 13./25. Wort) – optional',
        scan: 'Scan: Centi, Electrum-SV, RockWallet',
        scanning: 'Scanne…',
        back: '← Zurück',
        saved: 'Habe ich gesichert',
        write: 'Schreib die 12 Wörter auf',
        bio: 'Mit Biometrie entsperren',
        bioEnable: 'Biometrie für diese Wallet aktivieren',
        bioOff: 'Biometrie für diese Wallet deaktivieren',
        bioDone: 'Biometrie für diese Wallet aktiv',
      }
    : {
        sub: 'Local encrypted wallets',
        netLabel: 'Network',
        testHint: 'Testnet: test money without value – for trying things out. It has its own wallets, separate from Mainnet.',
        unlock: 'Unlock',
        del: 'Delete',
        newW: 'New wallet',
        fromSeed: 'From seed',
        pw: 'Password',
        show: 'Show',
        hide: 'Hide',
        create: 'Create wallet',
        import: 'Import',
        name: 'Name',
        seed: '12 or 24 words',
        p13: 'Extra word (passphrase, 13th/25th word) – optional',
        scan: 'Scan: Centi, Electrum-SV, RockWallet',
        scanning: 'Scanning…',
        back: '← Back',
        saved: 'I have backed it up',
        write: 'Write down these 12 words',
        bio: 'Unlock with biometrics',
        bioEnable: 'Enable biometrics for this wallet',
        bioOff: 'Disable biometrics for this wallet',
        bioDone: 'Biometrics enabled for this wallet',
      };
  // i18n-105: additional languages by key (start.*), English if missing
  const t = isExtraLang(lang) ? (Object.fromEntries(Object.entries(t0).map(([k, v]) => [k, xl(lang, 'start.' + k, v)])) as typeof t0) : t0;

  useEffect(() => {
    getScanGap().then(setGap).catch(() => {});
  }, []);

  useEffect(() => {
    (async () => {
      setBioHw(await bioAvailable());
    })();
  }, []);

  useEffect(() => {
    (async () => {
      if (!selected) {
        setBioOnSelected(false);
        return;
      }
      setBioOnSelected(await isBioEnabled(selected));
    })();
  }, [selected]);

  useEffect(() => {
    setUsePw(false);
    if (!selected) { setHasPin(false); return; }
    pinStore.has(selected).then(setHasPin).catch(() => setHasPin(false));
  }, [selected]);
  // UI-Fix 3.12. (Emulator-Fund, Handy 360×800 dp): die PIN-Tastatur lag teils unter dem Bildschirmrand/der Gestenleiste,
  // Tipps auf die untere Reihe gingen verloren – beim Einblenden ganz nach unten scrollen, damit alle Tasten sichtbar sind.
  const homeScroll = useRef<null | ScrollView>(null);
  // R3: Haupt-Knöpfe der Startseite bleiben bei offener Tastatur in jedem Feld sichtbar
  const aUnlock = useKbAnchor(); const aCreate = useKbAnchor(); const aImport = useKbAnchor();
  // R3 (Punkt 7): bei offener Tastatur im Passwort-Feld „Wallet erstellen“ sichtbar hochscrollen (nach dem Tastatur-Einblenden)
  const scrollFormEnd = () => {
    for (const ms of [120, 450]) setTimeout(() => homeScroll.current?.scrollToEnd({ animated: true }), ms);
  };
  useEffect(() => {
    if (!selected || !hasPin || usePw) return;
    const t = setTimeout(() => homeScroll.current?.scrollToEnd({ animated: true }), 150);
    return () => clearTimeout(t);
  }, [selected, hasPin, usePw]);
  // 15.12. (Karl): nach dem Antippen einer Wallet Passwort-Feld, „Entsperren“ und „Löschen“ ohne eigenes Scrollen zeigen
  const pickedWallet = useRef(false);
  useEffect(() => {
    if (!pickedWallet.current || !selected || mode !== 'list') return;
    const ts = [150, 450, 900].map((ms) => setTimeout(() => homeScroll.current?.scrollToEnd({ animated: true }), ms));
    const done = setTimeout(() => { pickedWallet.current = false; }, 1000);
    return () => { ts.forEach(clearTimeout); clearTimeout(done); };
  }, [selected, hasPin, usePw, mode]);
  // 14.12. (Emulator 360×640 dp): nach dem Sperren beim Verlassen der App lag das Passwort-Feld samt „Entsperren“ unter dem
  // Bildschirmrand. Beim Sperr-Hinweis deshalb bis zum Ende scrollen, damit Feld und Knopf ohne Suchen sichtbar sind.
  useEffect(() => {
    if (!relockedId || selected !== relockedId) return;
    const ts = [150, 500].map((ms) => setTimeout(() => homeScroll.current?.scrollToEnd({ animated: false }), ms));
    return () => ts.forEach(clearTimeout);
  }, [relockedId, selected, hasPin, usePw]);

  // r4: Ein noch nicht gespeicherter neuer Seed (samt Passwort) bleibt nicht im Speicher, wenn die App länger im Hintergrund war.
  const hasPending = pendingNew != null;
  useEffect(() => {
    if (!hasPending) return;
    let since: number | null = null;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') since = Date.now();
      else if (st === 'active' && since != null) {
        if (Date.now() - since >= 120_000) { setPendingNew(null); setPassword(''); setPw2(''); setPassphrase(''); }
        since = null;
      }
    });
    return () => sub.remove();
  }, [hasPending]);

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.gold} />
      </View>
    );
  }

  if (session && lastCreatedWords) {
    return (
      <SafeScroll wrapStyle={styles.wrap}>
        <Text style={styles.kicker}>BACKUP</Text>
        <Text style={styles.title}>{lx(lang, "inline.index.01", (`Schreib die ${lastCreatedWords.split(' ').length} Wörter auf`), (`Write down these ${lastCreatedWords.split(' ').length} words`))}</Text>
        <Text style={styles.words}>
          {lastCreatedWords}
        </Text>
        {session.passphrase ? (
          <Text style={styles.meta}>13: {session.passphrase}</Text>
        ) : null}
        <Tap style={styles.gold} onPress={() => {
          clearLastCreatedWords();
        }}>
          <Text style={styles.goldText}>{t.saved}</Text>
        </Tap>
      </SafeScroll>
    );
  }

  if (session) return <Redirect href="/(tabs)/overview" />;

  if (pendingNew) {
    return (
      <SeedBackup
        lang={lang}
        mnemonic={pendingNew.mnemonic}
        passphrase={pendingNew.passphrase}
        onBack={() => setPendingNew(null)}
        onLater={async () => {
          const p = pendingNew;
          await saveNewWallet(p.name, p.password, p.passphrase, p.mnemonic, false);
          setPendingNew(null);
          setPassword('');
          setPw2('');
          setPassphrase('');
        }}
        onConfirmed={async () => {
          const p = pendingNew;
          await saveNewWallet(p.name, p.password, p.passphrase, p.mnemonic, true);
          setPendingNew(null);
          setPassword('');
          setPw2('');
          setPassphrase('');
        }}
      />
    );
  }

  const run = async (fn: () => Promise<void>) => {
    Keyboard.dismiss(); // 10511: Entsperren/Erstellen/Import: Tastatur zu (auch beim Wechsel in die Uebersicht/Sicherung)
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setErr(errText(lang, e));
    } finally {
      setBusy(false);
    }
  };

  const goList = () => {
    Keyboard.dismiss();
    setMode('list');
    setErr(null);
    setMsg(null);
    setPassword('');
    setSeed('');
    setPassphrase('');
    setHits([]);
    setPathRaw(DEFAULT_PATH);
    setPathTouched(false);
    setAutoChecked('');
    setScanInfo(null);
  };

  const doUnlockPassword = async () => {
    if (!selected) throw new Error(lx(lang, "inline.index.02", ('Wallet wählen'), ('Select wallet')));
    if (!password || password.length < 6) {
      throw new Error(lx(lang, "inline.index.03", ('Passwort eingeben (min. 6)'), ('Enter password (min. 6)')));
    }
    // r4 (Runde 3): ERST entsperren (Passwortprüfung mit Bremse), dann ggf. Biometrie neu einrichten – sonst wäre die Passwortprüfung davor ungebremst
    await unlock(selected, password);
    // Biometrie nach Fingerabdruck-Änderung / altem Speicherformat neu einrichten
    if (bioHw && ((await needsBioReenroll(selected)) || (await hasLegacyBio(selected)))) {
      try {
        await enableBio(selected, password, lx(lang, "inline.index.04", ('Biometrie neu einrichten'), ('Re-enroll biometrics')));
        setBioOnSelected(true);
      } catch {
        /* abgebrochen: Biometrie bleibt aus, Passwort-Login geht trotzdem */
        await disableBio(selected);
        setBioOnSelected(false);
      }
    }
  };

  const doUnlockPin = async (p: string) => {
    if (!selected) return;
    setErr(null);
    setBusy(true);
    try {
      const pw = await pinStore.unlock(selected, p);
      await unlock(selected, pw);
    } catch (e: any) {
      const m = String(e?.message || '');
      if (m === 'PIN_LOCKED') { setHasPin(false); setErr(R('lkPinLocked')); }
      else if (m.startsWith('PIN_WRONG:')) setErr(R('lkPinWrong', { n: m.split(':')[1] }));
      else setErr(errText(lang, e));
      setPinReset((k) => k + 1);
    } finally {
      setBusy(false);
    }
  };

  const doUnlockBio = async () => {
    if (!selected) throw new Error(lx(lang, "inline.index.02", ('Wallet wählen'), ('Select wallet')));
    const r = await unlockWithBio(
      selected,
      lx(lang, "inline.index.05", ('Kallubi entsperren'), ('Unlock Kallubi'))
    );
    if (r.status === 'invalidated') {
      throw new Error(
        lx(lang, "inline.index.06", ('Fingerabdrücke wurden geändert. Bitte einmal mit Passwort entsperren – die Biometrie wird danach neu eingerichtet.'), ('Biometrics changed. Please unlock once with your password – biometrics will be re-enrolled.'))
      );
    }
    if (r.status !== 'ok') {
      throw new Error(lx(lang, "inline.index.07", ('Biometrie abgebrochen'), ('Biometrics cancelled')));
    }
    await unlock(selected, r.password);
  };

  const doEnableBio = async () => {
    if (!selected || !password || password.length < 6) {
      throw new Error(
        lx(lang, "inline.index.08", ('Wallet wählen und Passwort eingeben (min. 6)'), ('Select wallet and password (min. 6)'))
      );
    }
    const w = wallets.find((x) => x.id === selected);
    if (!w) throw new Error(lx(lang, "inline.index.09", ('Wallet nicht gefunden'), ('Wallet not found')));
    // Passwort prüfen OHNE Session → keine Übersicht im Hintergrund
    await checkPassword(w.id, password); // r4 (Runde 3): mit Bremse + Datensatz-Prüfung (wirft bei falschem Passwort)
    await enableBio(
      selected,
      password,
      lx(lang, "inline.index.10", ('Biometrie bestätigen'), ('Confirm biometrics'))
    );
    setBioOnSelected(true);
    setPassword('');
    setMsg(t.bioDone);
  };

  const doDisableBio = async () => {
    if (!selected) return;
    await disableBio(selected);
    setBioOnSelected(false);
    setMsg(t.bioOff);
  };

  return (
    <SafeScroll wrapStyle={styles.wrap} testID="home" scrollRef={homeScroll} kbAnchors={[aUnlock, aCreate, aImport]}>

      <View style={styles.logoWrap}>
        <Logo height={64} testID="home-logo" />
      </View>
      <Text style={styles.title}>Wallet</Text>
      <Text style={styles.sub}>{t.sub}</Text>
      {testnetEnabled() ? (
        <View style={styles.netRow} accessibilityLabel={t.netLabel}>
          <Tap testID="net-main" nativeID="net-main" accessibilityRole="button" accessibilityState={{ selected: network === 'main' }}
            style={[styles.netBtn, network === 'main' && styles.netOnMain]} onPress={() => setNetwork('main')}>
            <Text style={[styles.netText, network === 'main' && styles.netTextOn]}>● MAINNET</Text>
          </Tap>
          <Tap testID="net-test" nativeID="net-test" accessibilityRole="button" accessibilityState={{ selected: network === 'test' }}
            style={[styles.netBtn, network === 'test' && styles.netOnTest]} onPress={() => setNetwork('test')}>
            <Text style={[styles.netText, network === 'test' && styles.netTextOn]}>● TESTNET</Text>
          </Tap>
        </View>
      ) : (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>● MAINNET</Text>
        </View>
      )}
      {network === 'test' ? <Text testID="net-test-hint" style={styles.testHint}>{t.testHint}</Text> : null}
      {offlineNetworkAllowed(network) && offlineEnabled() ? (
        <Tap testID="open-offline" accessibilityRole="button" style={styles.offlineLink} onPress={() => { Keyboard.dismiss(); router.push('/offline'); }}>
          <Text style={styles.offlineLinkText}>{lx(lang, "inline.index.11", ('📴 Offline senden mit Signer (Beta)'), ('📴 Offline sending with signer (beta)'))}</Text>
        </Tap>
      ) : null}
      {/* 15.12.: one button showing the current language; tapping opens the 12 languages in the same look as the derivation picker (restore). The choice is saved through setLang. */}
      <View style={styles.langPick}>
        <Tap testID="start-lang-btn" style={[styles.input, styles.langPickBtn]} accessibilityRole="button" accessibilityState={{ expanded: langOpen }} onPress={() => { Keyboard.dismiss(); setLangOpen((v) => !v); }}>
          <Ionicons name="globe-outline" size={18} color={colors.gold} /><Text style={styles.langPickText}>{langName(lang) + (langOpen ? '  ▴' : '  ▾')}</Text>
        </Tap>
        {langOpen ? (
          <View testID="start-lang-list" style={styles.langPickList}>
            {START_LANGS.map((code) => (
              <Tap key={code} testID={'start-lang-' + code} style={[styles.walletItem, lang === code && styles.walletOn]} accessibilityRole="button" accessibilityState={{ selected: lang === code }} onPress={() => { setLang(code as Lang); setLangOpen(false); }}>
                <Text style={styles.walletName}>{(lang === code ? '✓ ' : '') + langName(code)}</Text>
              </Tap>
            ))}
          </View>
        ) : null}
      </View>

      {mode === 'list' && (
        <View style={styles.card}>
          <Text style={styles.kicker}>WALLETS</Text>
          {relockedId && selected === relockedId ? (
            <Notice kind="info" testID="relocked-note"><Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>{R('lkRelocked')}</Text></Notice>
          ) : null}
          {wallets.length === 0 ? (
            <Text style={styles.muted}>
              {lx(lang, "inline.index.12", ('Noch keine Wallet.'), ('No wallet yet.'))}
            </Text>
          ) : (
            wallets.map((w) => (
              <Tap
                key={w.id}
                style={[styles.walletItem, selected === w.id && styles.walletOn]}
                testID={'wallet-' + w.id}
                onPress={() => {
                  setConfirmDel(false);
                  pickedWallet.current = true;
                  setSelected(w.id);
                  setPassword('');
                  setErr(null);
                  setMsg(null);
                }}
              >
                <Text style={styles.walletName}>{w.name}</Text>
                <Text style={styles.walletAddr}>{w.address}</Text>
                <Text style={styles.meta}>{w.path}</Text>
              </Tap>
            ))
          )}

          {selected ? (
            <>
              {bioHw && bioOnSelected ? (
                <Tap
                  style={styles.gold}
                  disabled={busy}
                  onPress={() => run(doUnlockBio)}
                >
                  {busy ? (
                    <ActivityIndicator color={colors.onGold} />
                  ) : (
                    <Text style={styles.goldText}>{t.bio}</Text>
                  )}
                </Tap>
              ) : null}

              {hasPin && !usePw ? (
                <View style={{ alignItems: 'center', gap: 14, paddingVertical: 6 }} testID="unlock-pin">
                  <Text style={styles.label}>{R('lkPinEnter')}</Text>
                  <PinPad resetKey={pinReset} onComplete={doUnlockPin} disabled={busy} />
                  <Tap testID="use-pw" style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={() => { setUsePw(true); setErr(null); }}><Text style={styles.showBtnText}>{R('lkUsePw')}</Text></Tap>
                </View>
              ) : (
              <>
              <Text style={styles.label}>{t.pw}</Text>
              <View style={styles.pwRow}>
                <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
                  testID="unlock-password"
                  style={[styles.input, { flex: 1, minWidth: 0 }]}
                  secureTextEntry={!showPw}
                  value={password}
                  onChangeText={setPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholderTextColor={colors.muted}
                />
                <Tap
                  style={styles.showBtn}
                  onPress={() => setShowPw((v) => !v)}
                >
                  <Text style={styles.showBtnText}>
                    {showPw ? t.hide : t.show}
                  </Text>
                </Tap>
              </View>

              <Tap
            ref={aUnlock}
                style={styles.gold}
                disabled={busy}
                testID="unlock-btn"
                onPress={() => run(doUnlockPassword)}
              >
                {busy ? (
                  <ActivityIndicator color={colors.onGold} />
                ) : (
                  <Text style={styles.goldText}>{t.unlock}</Text>
                )}
              </Tap>

              {hasPin ? <Tap testID="use-pin" style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={() => { setUsePw(false); setErr(null); }}><Text style={styles.showBtnText}>{R('lkUsePin')}</Text></Tap> : null}
              </>
              )}

              {bioHw ? (
                <Tap
                  style={styles.ghostFull}
                  disabled={busy}
                  onPress={() =>
                    run(async () => {
                      if (bioOnSelected) await doDisableBio();
                      else await doEnableBio();
                    })
                  }
                >
                  <Text style={styles.ghostText}>
                    {bioOnSelected ? t.bioOff : t.bioEnable}
                  </Text>
                </Tap>
              ) : null}

              {!confirmDel ? (
                <Tap testID="wallet-delete" style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={() => { setErr(null); setConfirmDel(true); }}>
                  <Text style={styles.danger}>{t.del}</Text>
                </Tap>
              ) : (
              <Notice kind="danger" title={lx(lang, "inline.index.13", ('Wallet von diesem Handy löschen?'), ('Delete wallet from this phone?'))}>
                <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>
                  {lx(lang, "inline.index.14", ('Ohne deine Seed-Wörter ist das Geld danach weg. Zum Bestätigen oben das Passwort eingeben.'), ('Without your seed words the money is gone afterwards. Enter the password above to confirm.'))}
                </Text>
                <View style={styles.row}>
                  <Tap style={styles.ghost} onPress={() => setConfirmDel(false)}>
                    <Text style={styles.ghostText}>{lx(lang, "inline.index.15", ('Abbrechen'), ('Cancel'))}</Text>
                  </Tap>
              <Tap
                style={styles.ghost}
                testID="wallet-delete-confirm"
                onPress={() =>
                  run(async () => {
                    if (!password || password.length < 6) throw new Error(lx(lang, "inline.index.16", ('Passwort eingeben'), ('Enter password')));
                    if (selected) {
                      const w = wallets.find((x) => x.id === selected);
                      if (w) await checkPassword(w.id, password);
                      await disableBio(selected);
                      await pinStore.remove(selected).catch(() => {});
                      await remove(selected);
                    }
                    setSelected(null);
                    setPassword('');
                    setBioOnSelected(false);
                    setConfirmDel(false);
                  })
                }
              >
                <Text style={styles.danger}>{t.del}</Text>
              </Tap>
                </View>
              </Notice>
              )}
            </>
          ) : null}

          <View style={styles.row}>
            <Tap
              style={styles.ghost}
              testID="mode-new"
              onPress={() => {
                Keyboard.dismiss();
                setMode('new');
                setErr(null);
                setPassword('');
                setPassphrase('');
                setShowPw(false);
              }}
            >
              <Text style={styles.ghostText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} textBreakStrategy="balanced">{t.newW}</Text>
            </Tap>
            <Tap
              style={styles.ghost}
              testID="mode-restore"
              onPress={() => { Keyboard.dismiss(); router.push('/restore'); }}
            >
              {/* R3 (Punkt 8): feste Zeilen „Wallet“ / „wiederherstellen“ – passt ein Wort nicht, wird die Schrift kleiner statt mitten im Wort zu trennen (Emulator zeigte „wiede/rherstellen“) */}
              <Text style={styles.ghostText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} textBreakStrategy="balanced">{lx(lang, "inline.index.17", ('Wallet\nwiederherstellen'), ('Restore\nwallet'))}</Text>
            </Tap>
          </View>
        </View>
      )}

      {mode === 'new' && (
        <View style={styles.card}>
          <Tap style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={goList}>
            <Text style={styles.back}>{t.back}</Text>
          </Tap>
          <Text style={styles.kicker}>{translate(lang, 'newKicker')}</Text>
          <Text style={styles.label}>{t.name}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            testID="new-name"
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={lx(lang, "inline.index.18", ('z. B. Meine Wallet (optional)'), ('e.g. My wallet (optional)'))}
            maxLength={40}
            placeholderTextColor={colors.dim}
          />
          <Text style={styles.label}>{t.pw}</Text>
          <View style={styles.pwRow}>
            <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
              testID="new-password"
              style={[styles.input, { flex: 1 }]}
              secureTextEntry={!showPw}
              value={password}
              onChangeText={setPassword}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={lx(lang, "inline.index.19", ('min. 12 Zeichen'), ('min. 12 characters'))}
              placeholderTextColor={colors.dim}
            />
            <Tap
              style={styles.showBtn}
              onPress={() => setShowPw((v) => !v)}
            >
              <Text style={styles.showBtnText}>{showPw ? t.hide : t.show}</Text>
            </Tap>
          </View>
          {advanced ? (
            <>
          <Text style={styles.label}>{t.p13}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            style={styles.input}
            value={passphrase}
            onChangeText={setPassphrase}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={colors.muted}
          />
            </>
          ) : null}
          <Text style={styles.label}>{lx(lang, "inline.index.20", ('Seed-Länge'), ('Seed length'))}</Text>
          <View style={styles.feeRow}>
            <Tap style={[styles.chip, seedLen===12 && styles.chipOn]} onPress={() => setSeedLen(12)}><Text style={[styles.chipText, seedLen===12 && styles.chipTextOn]}>12</Text></Tap>
            <Tap style={[styles.chip, seedLen===24 && styles.chipOn]} onPress={() => setSeedLen(24)}><Text style={[styles.chipText, seedLen===24 && styles.chipTextOn]}>24</Text></Tap>
          </View>
          <PasswordHint pw={password} de={de} lang={lang} />
          <Text style={styles.label}>{lx(lang, "inline.index.21", ('Passwort bestätigen'), ('Confirm password'))}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" testID="new-password2" onFocus={scrollFormEnd} style={styles.input} secureTextEntry value={pw2} onChangeText={setPw2} placeholderTextColor={colors.muted} />
          <Text style={styles.meta}>
            {lx(lang, "inline.index.22", ('Das Passwort schützt die Wallet nur auf diesem Handy. Wiederherstellen kannst du sie nur mit den Seed-Wörtern (nächster Schritt).'), ('The password only protects the wallet on this phone. You can only restore it with the seed words (next step).'))}
          </Text>
          <Tap
            ref={aCreate}
            style={styles.gold}
            disabled={busy}
            testID="new-create"
            onPress={() =>
              run(async () => {
                if (pwLength(password) < MIN_PASSWORD) throw new Error(lx(lang, "inline.index.23", ('Passwort min. 12 Zeichen'), ('Password min. 12 characters')));
                if (password !== pw2) throw new Error(lx(lang, "inline.index.24", ('Passwörter verschieden'), ('Passwords differ')));
                // r22: Passphrase mit Leerzeichen am Rand VOR dem Seed-Schritt ablehnen (gleiche Regel wie Desktop; vorher still gekürzt)
                if (hasEdgeSpace(passphrase)) throw new Error(lx(lang, "inline.index.25", ('Die Passphrase darf nicht mit einem Leerzeichen beginnen oder enden.'), ('The passphrase must not start or end with a space.')));
                // r2: Seed nur erzeugen – gespeichert wird erst nach der Kontrolle
                setPendingNew({ name, password, passphrase, mnemonic: prepareMnemonic(seedLen) });
              })
            }
          >
            {busy ? (
              <ActivityIndicator color={colors.onGold} />
            ) : (
              <Text style={styles.goldText}>{t.create}</Text>
            )}
          </Tap>
        </View>
      )}

      {mode === 'seed' && (
        <View style={styles.card}>
          <Tap style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8} onPress={goList}>
            <Text style={styles.back}>{t.back}</Text>
          </Tap>
          <Text style={styles.label}>{t.name}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            testID="import-name"
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={lx(lang, "inline.index.18", ('z. B. Meine Wallet (optional)'), ('e.g. My wallet (optional)'))}
            maxLength={40}
            placeholderTextColor={colors.dim}
          />
          <Text style={styles.label}>{t.seed}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            style={[styles.input, { minHeight: 80 }]}
            multiline
            testID="import-seed"
            value={seed}
            onChangeText={setSeed}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={colors.muted}
          />
          <Text style={styles.label}>{t.pw}</Text>
          <View style={styles.pwRow}>
            <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
              testID="import-password"
              style={[styles.input, { flex: 1 }]}
              secureTextEntry={!showPw}
              value={password}
              onChangeText={setPassword}
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor={colors.muted}
            />
            <Tap
              style={styles.showBtn}
              onPress={() => setShowPw((v) => !v)}
            >
              <Text style={styles.showBtnText}>{showPw ? t.hide : t.show}</Text>
            </Tap>
          </View>
          <Text style={styles.label}>{t.p13}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            style={styles.input}
            value={passphrase}
            onChangeText={setPassphrase}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={colors.muted}
          />
          <ToggleRow
            testID="import-advanced"
            title={translate(lang, 'advancedMode')}
            hint={advanced ? undefined : (lx(lang, "inline.index.26", ('Aus: Ableitung (BIP44 / Kallubi) wird beim Import automatisch erkannt.'), ('Off: derivation (BIP44 / Kallubi) is detected automatically on import.')))}
            value={advanced}
            onChange={setAdvanced}
          />
          {advanced ? (
          <>
          <Text style={styles.label}>{lx(lang, "inline.index.27", ('Ableitung'), ('Derivation'))}</Text>
          <Tap style={styles.input} onPress={() => { Keyboard.dismiss(); setPick(pick === 'mode' ? 'none' : 'mode'); }}>
            <Text style={{ color: colors.text }}>{path === 'kallubi' ? 'Kallubi (original)' : (lx(lang, "inline.index.28", ('HD-Pfad'), ('HD path')))}</Text>
          </Tap>
          {pick === 'mode' ? (
            <View>
              <Tap style={styles.walletItem} onPress={() => { setPath('kallubi'); setPick('none'); }}><Text style={styles.walletName}>Kallubi (original)</Text></Tap>
              <Tap style={styles.walletItem} onPress={() => { setPath("m/44'/0'/0'/0/0"); setPick('none'); }}><Text style={styles.walletName}>{lx(lang, "inline.index.28", ('HD-Pfad'), ('HD path'))}</Text></Tap>
            </View>
          ) : null}
          <Text style={styles.label}>{lx(lang, "inline.index.29", ('Pfad'), ('Path'))}</Text>
          <Tap style={styles.input} onPress={() => { Keyboard.dismiss(); if (path !== 'kallubi') setPick(pick === 'path' ? 'none' : 'path'); }}>
            <Text style={{ color: colors.text }}>{path === 'kallubi' ? 'Kallubi (original)' : (customOn ? ((lx(lang, "inline.index.30", ('Eigener Pfad'), ('Custom'))) + ' · ' + path) : ((PATH_PRESETS.find((x) => x.path === path)?.label || 'Custom') + ' · ' + path))}</Text>
          </Tap>
          {customOn && path !== 'kallubi' ? (
            <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
              style={styles.input}
              value={customPath}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="m/44'/0'/0'/0/0"
              placeholderTextColor={colors.muted}
              onChangeText={(v) => { setCustomPath(v); setPath(v.trim()); }}
            />
          ) : null}
          {pick === 'path' ? (
            <View>
              {PATH_PRESETS.filter((x) => x.path !== 'kallubi').map((x) => (
                <Tap key={x.id} style={styles.walletItem} onPress={() => { setCustomOn(false); setPath(x.path); setPick('none'); }}>
                  <Text style={styles.walletName}>{x.label} · {x.path}</Text>
                </Tap>
              ))}
              <Tap style={styles.walletItem} onPress={() => { setCustomOn(true); setPath(customPath); setPick('none'); }}>
                <Text style={styles.walletName}>{lx(lang, "inline.index.31", ('Eigener Pfad…'), ('Custom…'))}</Text>
              </Tap>
            </View>
          ) : null}
          </>
          ) : null}
          <PasswordHint pw={password} de={de} lang={lang} />
          <Text style={styles.label}>{lx(lang, "inline.index.21", ('Passwort bestätigen'), ('Confirm password'))}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" testID="import-password2" style={styles.input} secureTextEntry value={pw2} onChangeText={setPw2} placeholderTextColor={colors.muted} />
          {advanced ? (
          <>
          <Text style={styles.label}>{lx(lang, "inline.index.32", ('Suchtiefe (Gap-Limit)'), ('Search depth (gap limit)'))}</Text>
          <View style={styles.feeRow}>
            {GAP_CHOICES.map((g) => (
              <Tap key={g} style={[styles.chip, gap === g && styles.chipOn]} onPress={() => { setGap(g); setScanGap(g).catch(() => {}); }}>
                <Text style={[styles.chipText, gap === g && styles.chipTextOn]}>{g === 20 ? (lx(lang, "inline.more.12", ('20 Standard'), ('20 default'))) : String(g)}</Text>
              </Tap>
            ))}
          </View>
          <View style={styles.feeRow}>
            <Tap style={styles.ghostFull} disabled={scanning} onPress={async () => {
              Keyboard.dismiss();
              setScanning(true); setErr(null); setScanInfo(null);
              try {
                if (!validateMnemonic(seed)) throw new Error(lx(lang, "inline.index.33", ('Ungültige Wörter'), ('Invalid words')));
                const list = await scanMode1(seed, passphrase);
                setHits(list);
                const best = pickBestPath(list.filter((h) => (h.txCount ?? 0) > 0));
                if (best) setPath(best.path);
                setScanInfo(lx(lang, "inline.index.34", (`${list.filter((h) => (h.txCount ?? 0) > 0).length} benutzte Pfade gefunden`), (`${list.filter((h) => (h.txCount ?? 0) > 0).length} used paths found`)));
              } catch (e) { setErr((lx(lang, "inline.index.35", ('Scan fehlgeschlagen: '), ('Scan failed: '))) + (errText(lang, e))); }
              finally { setScanning(false); }
            }}><Text style={styles.ghostText}>{lx(lang, "inline.index.36", ('Auto-Scan'), ('Auto-Scan paths'))}</Text></Tap>
            <Tap style={styles.ghostFull} disabled={scanning} onPress={async () => {
              Keyboard.dismiss();
              setScanning(true); setErr(null); setScanInfo(null);
              try {
                if (!validateMnemonic(seed)) throw new Error(lx(lang, "inline.index.33", ('Ungültige Wörter'), ('Invalid words')));
                const preset = path === 'kallubi' ? 'kallubi' : PATH_PRESETS.find((x) => x.path === path)?.id || 'centi';
                const list = await scanHd(seed, passphrase, preset, gap, (n) => setScanInfo((lx(lang, "inline.more.14", ('Geprüft: '), ('Checked: '))) + n));
                setHits(list);
                const best = pickBestPath(list);
                if (best) setPath(best.path);
                setScanInfo(lx(lang, "inline.index.37", (`${list.length} benutzte Adressen gefunden (Suchtiefe ${gap})`), (`${list.length} used addresses found (depth ${gap})`)));
              } catch (e) { setErr((lx(lang, "inline.index.35", ('Scan fehlgeschlagen: '), ('Scan failed: '))) + (errText(lang, e))); }
              finally { setScanning(false); }
            }}><Text style={styles.ghostText}>Scan HD</Text></Tap>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, width: '100%' }}>
              {scanning
                ? (scanInfo ?? (lx(lang, "inline.index.38", ('Scanne…'), ('Scanning…'))))
                : scanInfo ?? (lx(lang, "inline.index.39", ('Scan HD sucht bis zu einer Lücke von ' + gap + ' unbenutzten Adressen (Empfang + Wechselgeld).'), ('Scan HD searches until ' + gap + ' unused addresses in a row (receive + change).')))}
            </Text>
          </View>
          </>
          ) : null}
          {hits.map((h) => (
            <Tap
              key={h.path}
              style={[styles.walletItem, path === h.path && styles.walletOn]}
              onPress={() => setPath(h.path)}
            >
              <Text style={styles.walletName}>
                {h.path}
                {h.sats == null
                  ? (h.txCount ?? 0) > 0 ? (lx(lang, "inline.index.40", (' · Saldo unbekannt'), (' · balance unknown'))) : ''
                  : h.sats > 0 ? ` · ${h.sats} sats` : (h.txCount ?? 0) > 0 ? (lx(lang, "inline.index.41", (' · 0 sats (benutzt)'), (' · 0 sats (used)'))) : ''}
              </Text>
              <Text style={styles.walletAddr}>{h.address}</Text>
            </Tap>
          ))}
          <Tap
            ref={aImport}
            testID="import-submit"
            style={styles.gold}
            disabled={busy}
            onPress={() =>
              run(() =>
                (async () => {
                  if (pwLength(password) < MIN_PASSWORD) throw new Error(lx(lang, "inline.index.23", ('Passwort min. 12 Zeichen'), ('Password min. 12 characters')));
                  if (password !== pw2) throw new Error(lx(lang, "inline.index.24", ('Passwörter verschieden'), ('Passwords differ')));
                  if (!validateMnemonic(seed)) throw new Error(lx(lang, "inline.index.42", ('Ungültige Seed-Wörter'), ('Invalid seed words')));
                  // Automatische Erkennung BIP44 vs. Kallubi, wenn der Nutzer nichts selbst gewählt hat
                  const key = `${seed.trim()}|${passphrase}`;
                  if (!pathTouched && autoChecked !== key) {
                    setAutoChecked(key);
                    let r;
                    try {
                      r = await detectDerivation(seed, passphrase, gap);
                    } catch (e) {
                      throw new Error(
                        lx(lang, "inline.index.43", ('Prüfung von BIP44/Kallubi fehlgeschlagen (Netzwerk). Nochmal "Importieren" drücken = Import mit dem angezeigten Pfad.'), ('BIP44/Kallubi check failed (network). Press "Import" again to import with the shown path.'))
                      );
                    }
                    if (r.hits.length >= 2) {
                      setHits(r.hits);
                      const best = pickBestPath(r.hits);
                      if (best) setPathRaw(best.path);
                      setPathTouched(true);
                      throw new Error(
                        isExtraLang(lang)
                          ? xl(lang, 'inline.severalUsed', 'Several used addresses found. Pick one in the list and press "Import" again; import the others the same way afterwards.')
                          : de
                          ? (r.choice === 'both' ? 'BIP44 UND Kallubi-Modus haben Verlauf/Guthaben. ' : 'Mehrere benutzte Adressen gefunden. ') +
                            'Bitte eine Adresse in der Liste wählen und erneut "Importieren" drücken. Die anderen kannst du danach genauso zusätzlich importieren.'
                          : 'Several used addresses found. Pick one in the list and press "Import" again; import the others the same way afterwards.'
                      );
                    }
                    const chosen = r.hits[0]?.path ?? DEFAULT_PATH;
                    setPathRaw(chosen);
                    return importAndUnlock(name, seed, password, passphrase, chosen);
                  }
                  return importAndUnlock(name, seed, password, passphrase, path);
                })()
              )
            }
          >
            {busy ? (
              <ActivityIndicator color={colors.onGold} />
            ) : (
              <Text style={styles.goldText}>{t.import}</Text>
            )}
          </Tap>
        </View>
      )}


      {mode === 'key' && (
        <View style={styles.card}>
          <Tap onPress={() => { Keyboard.dismiss(); setMode('list'); }}><Text style={styles.back}>{t.back}</Text></Tap>
          <Text style={styles.label}>{lx(lang, "inline.index.44", ('AUS SCHLÜSSEL'), ('FROM KEY'))}</Text>
          <Text style={styles.muted}>{lx(lang, "inline.index.45", ('Ein Schlüssel, eine Adresse. Kein Seed, kein Pfad-Scan.'), ('One key, one address. No seed, no path scan.'))}</Text>
          <Text style={styles.label}>{t.name}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} value={name} onChangeText={setName} placeholder={lx(lang, "inline.index.18", ('z. B. Meine Wallet (optional)'), ('e.g. My wallet (optional)'))} maxLength={40} placeholderTextColor={colors.dim} />
          <Text style={styles.label}>WIF / 64-hex</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} value={keyText} onChangeText={setKeyText} autoCapitalize="none" autoCorrect={false} placeholderTextColor={colors.muted} />
          <Text style={styles.label}>{t.pw}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} secureTextEntry value={password} onChangeText={setPassword} placeholderTextColor={colors.muted} />
          <PasswordHint pw={password} de={de} lang={lang} />
          <Text style={styles.label}>{lx(lang, "inline.index.21", ('Passwort bestätigen'), ('Confirm password'))}</Text>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} secureTextEntry value={pw2} onChangeText={setPw2} placeholderTextColor={colors.muted} />
          <Tap style={styles.gold} onPress={() => run(async () => {
            if (pwLength(password) < MIN_PASSWORD) throw new Error(lx(lang, "inline.index.23", ('Passwort min. 12 Zeichen'), ('Password min. 12 characters')));
            if (password !== pw2) throw new Error(lx(lang, "inline.index.24", ('Passwörter verschieden'), ('Passwords differ')));
            await importKey(name, keyText, password);
            setMode('list');
          })}>
            <Text style={styles.goldText}>{lx(lang, "inline.index.46", ('Schlüssel importieren'), ('Import key'))}</Text>
          </Tap>
        </View>
      )}
      {err ? <Text style={styles.danger}>{err}</Text> : null}
      {msg ? <Text style={styles.ok}>{msg}</Text> : null}
    </SafeScroll>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { padding: 24, gap: 12, paddingBottom: 48 },
  center: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langPick: { alignItems: 'center', marginTop: 10, marginBottom: 6, gap: 6 },
  langPickBtn: { minWidth: 200, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingVertical: 10 },
  langPickText: { color: colors.text, fontWeight: '700' },
  langPickList: { alignSelf: 'stretch', gap: 6 },
  langRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 10, marginBottom: 6 },
  langRowWrap: { flexWrap: 'wrap' },
  langBtn: {
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  langOn: { backgroundColor: colors.goldTint, borderColor: colors.gold },
  langText: { color: colors.muted, fontWeight: '700' },
  langTextOn: { color: colors.goldText },
  logoWrap: { alignItems: 'center', marginTop: 8 },
  logoImg: { width: 72, height: 72 },
  title: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
    textAlign: 'center',
  },
  sub: { color: colors.muted, textAlign: 'center' },
  badge: {
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  badgeText: { color: colors.gold, fontWeight: '700', fontSize: 12 },
  netRow: { alignSelf: 'center', flexDirection: 'row', gap: 8 },
  netBtn: { borderWidth: 1, borderColor: colors.line2, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  netOnMain: { borderColor: colors.ok, backgroundColor: colors.okBg },
  netOnTest: { borderColor: colors.gold, backgroundColor: colors.goldTint },
  netText: { color: colors.dim, fontWeight: '800', fontSize: 11, letterSpacing: 0.5 },
  netTextOn: { color: colors.text },
  offlineLink: { borderWidth: 1, borderColor: colors.warnBorder, backgroundColor: colors.warnBg, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, alignSelf: 'center' },
  offlineLinkText: { color: colors.goldText, fontWeight: '700', fontSize: 13 },
  testHint: { color: colors.goldText, textAlign: 'center', fontSize: 12, marginHorizontal: 10 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius,
    padding: 16,
    gap: 12,
  },
  kicker: { color: colors.goldSoft, fontSize: 12, fontWeight: '800' },
  muted: { color: colors.muted },
  meta: { color: colors.muted, fontSize: 12 },
  words: { color: colors.text, fontSize: 18, lineHeight: 28 },
  walletItem: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 12,
    padding: 12,
  },
  walletOn: { borderColor: colors.gold },
  walletName: { color: colors.goldText, fontWeight: '800' },
  walletAddr: { color: colors.muted, fontSize: 12, marginTop: 4 },
  label: { color: colors.muted, fontSize: 12 },
  input: {
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 12,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  pwRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  showBtn: {
    borderWidth: 1,
    borderColor: colors.goldSoft,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.bgElevated,
  },
  showBtnText: { color: colors.goldText, fontWeight: '800', fontSize: 13 },
  row: { flexDirection: 'row', gap: 10 },
  gold: {
    backgroundColor: colors.gold,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  goldText: { color: colors.onGold, fontWeight: '800' },
  ghost: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  feeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  ghostFull: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  ghostText: { color: colors.text, fontWeight: '700', textAlign: 'center' },
  chip: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginRight: 8,
    backgroundColor: colors.card2,
  },
  chipOn: { borderColor: colors.gold, backgroundColor: colors.goldTint },
  chipText: { color: colors.muted, fontWeight: '700', fontSize: 15 },
  chipTextOn: { color: colors.goldText },
  danger: { color: colors.danger, textAlign: 'center', fontWeight: '700' },
  ok: { color: colors.ok, textAlign: 'center', fontWeight: '700' },
  back: { color: colors.goldText, fontWeight: '700', marginBottom: 4 },
}));
