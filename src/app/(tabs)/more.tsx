import { EXTRA_LANGS, LANG_NAMES } from '@/locales/langs';
import { SafeScroll } from '@/components/safe';
import { offlineNetworkAllowed } from '@/services/offline/net';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform ,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { withSystemDialog } from '@/services/appLock';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useWallet } from '@/context/WalletContext';
import { colors, radius, themed } from '@/theme/kallubi';
import { loadWallets, upsertWallet, StoredWallet } from '@/services/storage';
import { parseImportFileAsync } from '@/services/importFile';
import { backupBody, backupFileName, saveBackupToFolder, saveErrorText } from '@/services/saveBackup';

// Nur für Web-Screenshots des Harness (zeigt den Ordner-Knopf, der im Web sonst fehlt); im Android-Release ohne Wirkung.
const SHOW_FOLDER_BTN = Platform.OS === 'web' && process.env.EXPO_PUBLIC_KALLUBI_SHOT_FOLDER === '1';
import { pickImportFile } from '@/services/pickFile';
import { checkImportFile } from '@/services/importCheck';
import { accountBaseFromPath, scanAccount, ScanHit } from '@/services/scan';
import { GAP_CHOICES, getScanGap, setScanGap } from '@/services/settings';
import { AUTO_LOCK_CHOICES, GAP_LIMIT_CHANGE, SEED_AUTO_HIDE_MS } from '@/config/wallet';
import { SeedWords } from '@/components/SeedBackup';
import { Chip, Notice, ToggleRow, Tap } from '@/components/ui';
import { offlineEnabled } from '@/config/features';
import { getNetwork } from '@/services/network';
import { PasswordHint } from '@/components/PasswordHint';
import { translate } from '@/i18n';
import { SettingsR4, SettingsSection } from '@/components/SettingsR4';
import { useObscuredTouchGuard } from '@/components/touchGuard';
import { Ionicons } from '@expo/vector-icons';
import { errText } from '@/i18n/errors';
import { useR4 } from '@/components/useR4';
import { lx, isExtraLang } from '@/i18n/lang';
import { xl } from '@/locales/langs';

export default function MoreScreen() {
  const { session, lang, setLang, changePassword, revealSeed, addPathWallet, advanced, setAdvanced, autoLockMin, setAutoLockMin, receive } = useWallet();
  const [gap, setGap] = useState(20);
  const [deepBusy, setDeepBusy] = useState(false);
  const [deepInfo, setDeepInfo] = useState<string | null>(null);
  const [deepHits, setDeepHits] = useState<ScanHit[]>([]);
  const [deepPw, setDeepPw] = useState('');
  useEffect(() => {
    getScanGap().then(setGap).catch(() => {});
  }, []);
  const [words, setWords] = useState<string | null>(null);
  // r2: angezeigte Seed-Wörter nach 60 s automatisch verbergen
  useEffect(() => {
    if (!words) return;
    const tm = setTimeout(() => setWords(null), SEED_AUTO_HIDE_MS);
    return () => clearTimeout(tm);
  }, [words]);
  const router = useRouter();
  const [pw, setPw] = useState('');
  const [fileText, setFileText] = useState('');
  const [passwordGuess, setPasswordGuess] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fileMsg, setFileMsg] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // 1.0.4 (11.12.): Sicherung – Meldungen je Karte, Import eingeklappt
  const [seedErr, setSeedErr] = useState<string | null>(null);
  const [impErr, setImpErr] = useState<string | null>(null);
  const [impMsg, setImpMsg] = useState<string | null>(null);
  const [impOpen, setImpOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const R = useR4();
  // UI-Fix 2.12.: Passwort-Prüfungen rechnen scrypt (Sekunden) → Ladekreis im Knopf, keine Doppel-Taps
  const [kdfBusy, setKdfBusy] = useState<string | null>(null);
  const withKdf = async (k: string, fn: () => Promise<void>) => { Keyboard.dismiss(); if (kdfBusy) return; setKdfBusy(k); try { await fn(); } finally { setKdfBusy(null); } };

  const params = useLocalSearchParams<{ s?: string }>();
  const sectionKey = String(params.s ?? '');
  // Meldungen gehören zur jeweiligen Unterseite
  const [seenKey, setSeenKey] = useState(sectionKey);
  const section: SettingsSection | null = (SECTIONS as readonly string[]).includes(String(params.s)) ? (params.s as SettingsSection) : null;
  useObscuredTouchGuard(section === 'security' || section === 'backup');
  if (seenKey !== sectionKey) { setSeenKey(sectionKey); setErr(null); setMsg(null); setFileMsg(null); setFileErr(null); setSeedErr(null); setImpErr(null); setImpMsg(null); }
  if (!session) return null;
  const de = lang === 'DE';
  const sectionTitle = section ? isExtraLang(lang) ? xl(lang, "more." + section + "T", SECTION_TITLE[section][1]) : SECTION_TITLE[section][de ? 0 : 1] : (lx(lang, "inline.more.01", ('Mehr'), ('More')));
  const backupOpen = session?.wallet.path !== 'wif' && session?.wallet.backupConfirmed !== true;
  const isWif = session.wallet.path === 'wif';

  // Fix 5: Datei prüfen (Felder, Adresse aus Seed neu berechnet), immer neue id, nichts überschreiben
  const importText = async (text: string) => {
    setImpMsg(null);
    checkImportFile('wallet.json', undefined, undefined, text, lang);
    const existing = await loadWallets();
    // R3: Ableitung im Hintergrund (nativ/noble-async), Oberfläche bleibt bedienbar
    const { wallets: fresh, skipped } = await parseImportFileAsync(text, passwordGuess || pw, existing);
    for (const w of fresh) await upsertWallet(w as StoredWallet);
    setImpMsg(
      lx(lang, "inline.more.02", (`${fresh.length} Wallet(s) importiert${skipped ? `, ${skipped} schon vorhanden (übersprungen)` : ''}. Zum Benutzen: abmelden und neue Wallet wählen.`), (`${fresh.length} wallet(s) imported${skipped ? `, ${skipped} already present (skipped)` : ''}. To use: log out and pick the wallet.`))
    );
    setFileText('');
  };

  // 1.0.4 (11.12.): Handlungen der Seite „Sicherung“ (Funktion unverändert, nur aus der Oberfläche herausgezogen)
  const saveToFolder = async () => {
    Keyboard.dismiss();
    setFileMsg(null); setFileErr(null);
    try {
      const list = await loadWallets();
      const body = backupBody(list, session.wallet.id);
      const r = await saveBackupToFolder(FileSystem.StorageAccessFramework as any, body, backupFileName(), FileSystem.EncodingType.UTF8);
      if (r.status === 'cancelled') { setFileMsg(lx(lang, "inline.more.03", ('Abgebrochen – es wurde nichts gespeichert.'), ('Cancelled – nothing was saved.'))); return; }
      setFileMsg(lx(lang, "inline.more.04", (`Gespeichert: ${r.name}. Die Datei ist verschlüsselt; du brauchst das Wallet-Passwort zum Wiederherstellen.`), (`Saved: ${r.name}. The file is encrypted; you need the wallet password to restore it.`)));
    } catch (e) { setFileErr(saveErrorText(lang, e)); }
  };
  const shareFile = async () => {
    Keyboard.dismiss();
    setFileMsg(null); setFileErr(null);
    const list = await loadWallets();
    const body = backupBody(list, session.wallet.id);
    if (Platform.OS === 'web') {
      const blob = new Blob([body], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'kallubi-wallet.json'; a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const path = FileSystem.cacheDirectory + 'kallubi-wallet.json';
    try {
      await FileSystem.writeAsStringAsync(path, body, { encoding: FileSystem.EncodingType.UTF8 });
      await withSystemDialog('share', () => Sharing.shareAsync(path, { mimeType: 'application/json', dialogTitle: 'Kallubi wallet', UTI: 'public.json' }));
    } catch (e) {
      setFileErr(lx(lang, "inline.more.05", ('Teilen nicht möglich.'), ('Could not share.')));
    } finally {
      // r2: temporäre Kopie im Cache wieder entfernen
      await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
    }
  };
  const pickAndImport = async () => {
    Keyboard.dismiss();
    setImpErr(null); setImpMsg(null);
    try {
      const picked = await pickImportFile(lang);
      if (!picked) return;
      await importText(picked.text);
    } catch (e) { setImpErr(errText(lang, e)); }
  };
  const importPasted = async () => {
    Keyboard.dismiss();
    setImpErr(null); setImpMsg(null);
    try {
      await importText(fileText);
    } catch (e) { setImpErr(errText(lang, e)); }
  };

  return (
    <SafeScroll wrapStyle={styles.wrap} testID="more">
      <Text style={styles.title} testID="more-title">{sectionTitle}</Text>
      {section === null ? <MoreHub de={de} lang={lang} backupOpen={backupOpen} advancedOn={advanced} /> : null}

      {section === 'display' ? (
      <View style={styles.card} testID="settings-general">
        <Text style={styles.kicker}>{lx(lang, "inline.more.06", ('SPRACHE'), ('LANGUAGE'))}</Text>
        <View style={styles.langRow}>
          <Chip testID="set-lang-de" title="Deutsch" on={de} onPress={() => setLang('DE')} />
          <Chip testID="set-lang-en" title="English" on={lang === 'EN'} onPress={() => setLang('EN')} />
          {/* i18n-105: additional languages, each in its own language */}
          {EXTRA_LANGS.map((code) => <Chip key={code} testID={'set-lang-' + code} title={LANG_NAMES[code]} on={lang === code} onPress={() => setLang(code)} />)}
        </View>
      </View>
      ) : null}
      {section === 'advanced' ? (
      <View style={styles.card} testID="settings-advanced">
        <Text style={styles.kicker}>{lx(lang, "inline.more.07", ('ERWEITERTER MODUS'), ('ADVANCED MODE'))}</Text>
        <ToggleRow testID="set-advanced" title={translate(lang, 'advancedMode')} hint={translate(lang, 'advancedHint')} value={advanced} onChange={setAdvanced} />
      </View>
      ) : null}

      {section ? <SettingsR4 section={section} /> : null}

{section === 'security' ? (
      <View style={styles.card} testID="settings-security">
        <Text style={styles.kicker}>{lx(lang, "inline.more.08", ('SICHERHEIT'), ('SECURITY'))}</Text>
        <Text style={styles.label}>{translate(lang, 'autoLock')}</Text>
        <View style={styles.langRow}>
          {AUTO_LOCK_CHOICES.map((m) => (
            <Chip key={m} testID={'set-lock-' + m} on={autoLockMin === m} onPress={() => setAutoLockMin(m)}
              title={m === 0 ? translate(lang, 'immediately') : translate(lang, 'minutes', { m })} />
          ))}
        </View>
        <Text style={styles.hint}>{translate(lang, 'autoLockHint')}</Text>
        <Text style={styles.hint}>
          {lx(lang, "inline.more.09", ('• Screenshots und Bildschirmaufnahmen sind in der App gesperrt.\n• Kopierte Adressen werden nach 60 s aus der Zwischenablage gelöscht.\n• Seeds werden nie kopiert oder an einen Server geschickt.'), ('• Screenshots and screen recording are blocked in the app.\n• Copied addresses are removed from the clipboard after 60 s.\n• Seeds are never copied or sent to a server.'))}
        </Text>
      </View>
) : null}

      {section === 'advanced' && advanced ? (
      <View style={styles.card}>
        <Text style={styles.kicker}>{lx(lang, "inline.more.10", ('TIEFENSUCHE'), ('DEEP SCAN'))}</Text>
        <Text style={styles.hint}>
          {lx(lang, "inline.more.11", ('Sucht weitere benutzte Adressen dieses Seeds (Empfang + Wechselgeld). Standard: Abbruch nach 20 unbenutzten Adressen in Folge. Für alte Wallets mit vielen Adressen höher wählen. Fragt nur den Blockchain-Datendienst ab.'), ('Finds more used addresses of this seed (receive + change). Default: stop after 20 unused in a row. Choose more for old wallets. Queries the blockchain data service only.'))}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {GAP_CHOICES.map((g) => (
            <Tap key={g} style={[styles.showBtn, gap === g && { borderColor: colors.gold }]} onPress={() => { setGap(g); setScanGap(g).catch(() => {}); }}>
              <Text style={[styles.showBtnText, gap === g && { color: colors.gold }]}>{g === 20 ? (lx(lang, "inline.more.12", ('20 Standard'), ('20 default'))) : String(g)}</Text>
            </Tap>
          ))}
        </View>
        <Tap style={styles.gold} disabled={deepBusy} onPress={async () => {
          Keyboard.dismiss();
          setErr(null); setDeepInfo(null); setDeepHits([]);
          const base = accountBaseFromPath(session.wallet.path);
          if (!base) {
            setErr(lx(lang, "inline.more.13", ('Für diese Wallet (Kallubi-Modus / Schlüssel / Einzelpfad) gibt es keine weiteren Adressen.'), ('This wallet type has no further addresses.')));
            return;
          }
          setDeepBusy(true);
          try {
            const hits = await scanAccount(session.mnemonic, session.passphrase, base, gap, Math.max(GAP_LIMIT_CHANGE, gap), (n) => setDeepInfo((lx(lang, "inline.more.14", ('Geprüft: '), ('Checked: '))) + n));
            setDeepHits(hits);
            setDeepInfo(lx(lang, "inline.more.15", (`${hits.length} benutzte Adressen gefunden (Suchtiefe ${gap}, Konto ${base})`), (`${hits.length} used addresses found (depth ${gap}, account ${base})`)));
          } catch (e) {
            setErr((lx(lang, "inline.more.16", ('Tiefensuche fehlgeschlagen: '), ('Deep scan failed: '))) + (errText(lang, e)));
          } finally {
            setDeepBusy(false);
          }
        }}>
          <Text style={styles.goldText}>{deepBusy ? (lx(lang, "inline.more.17", ('Suche läuft…'), ('Scanning…'))) : (lx(lang, "inline.more.18", ('Tiefensuche starten'), ('Start deep scan')))}</Text>
        </Tap>
        {deepInfo ? <Text style={styles.hint}>{deepInfo}</Text> : null}
        {err ? <Text style={styles.err}>{err}</Text> : null}
        {msg ? <Text style={styles.ok}>{msg}</Text> : null}
        {deepHits.length ? (
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.input} value={deepPw} onChangeText={setDeepPw} secureTextEntry placeholder={lx(lang, "inline.more.19", ('Passwort (zum Hinzufügen)'), ('Password (to add)'))} placeholderTextColor={colors.muted} />
        ) : null}
        {deepHits.map((h) => (
          <View key={h.path} style={{ gap: 4 }}>
            <Text style={styles.hint}>
              {h.path} · {h.sats == null ? (lx(lang, "inline.more.20", ('Saldo unbekannt'), ('balance unknown'))) : `${h.sats} sats`} · {h.txCount ?? 0} TX
              {h.address === session.wallet.address ? (lx(lang, "inline.more.21", (' · (diese Wallet)'), (' · (this wallet)'))) : receive?.rotating && h.address === receive.address ? (lx(lang, "inline.more.22", (' · (aktuelle Empfangsadresse)'), (' · (current receive address)'))) : ''}
            </Text>
            <Text selectable style={styles.hint}>{h.address}</Text>
            {h.address !== session.wallet.address ? (
              <Tap style={styles.showBtn} disabled={!!kdfBusy} onPress={() => withKdf('path', async () => {
                setErr(null); setMsg(null);
                try {
                  await addPathWallet(h.path, deepPw);
                  setMsg(lx(lang, "inline.more.23", (`Als eigene Wallet gespeichert: ${h.path}. Zum Benutzen abmelden und auswählen.`), (`Saved as wallet: ${h.path}. Log out and select it to use.`)));
                } catch (e) { setErr(errText(lang, e)); }
              })}>
                <Text style={styles.showBtnText}>{lx(lang, "inline.more.24", ('Als Wallet hinzufügen'), ('Add as wallet'))}</Text>
              </Tap>
            ) : null}
          </View>
        ))}
      </View>
      ) : null}

{section === 'backup' ? (
        <View style={{ gap: 14 }} testID="backup-hub">
          <Text style={styles.hint} testID="bs-intro">{R('bsIntro')}</Text>

          {/* 1.0.4 (11.12.): 1) EMPFOHLEN – Seed-Wörter (Status, Sicherung mit Kontrolle, erneut ansehen) */}
          <View style={[styles.card, bs.primary]} testID="bs-seed">
            <Text style={styles.kicker}>{R('bsRecommended')}</Text>
            <Text style={bs.cardTitle}>{isWif ? R('bsKeyTitle') : R('bsSeedTitle')}</Text>
            <Text style={styles.hint}>{isWif ? R('bsKeySub') : R('bsSeedSub')}</Text>
            {!isWif ? (
              <View style={bs.status} testID="bs-status">
                <Ionicons name={backupOpen ? 'alert-circle' : 'checkmark-circle'} size={18} color={backupOpen ? colors.danger : colors.ok} />
                <Text style={[bs.statusText, { color: backupOpen ? colors.danger : colors.ok }]}>{backupOpen ? R('bkStatusOpen') : R('bkStatusOk')}</Text>
              </View>
            ) : null}
            {backupOpen ? (
              <View style={{ gap: 6 }}>
                <Tap testID="bs-do" accessibilityRole="button" style={styles.gold} onPress={() => { Keyboard.dismiss(); router.push('/backup'); }}>
                  <Text style={styles.goldText}>{R('bkDo')}</Text>
                </Tap>
                <Text style={[styles.hint, { textAlign: 'center' }]}>{R('bsDoSub')}</Text>
              </View>
            ) : null}
            <View style={bs.sep} />
            <Text style={bs.subTitle}>{isWif ? R('bsShowKeyTitle') : R('bsShowTitle')}</Text>
            <Text style={styles.hint}>{R('bsShowSub')}</Text>
            <Text style={styles.label}>{lx(lang, "inline.more.25", ('Wallet-Passwort'), ('Wallet password'))}</Text>
            <View style={styles.pwRow}>
              <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
                testID="reveal-pw"
                style={[styles.input, { flex: 1, minWidth: 0 }]}
                secureTextEntry={!showPw}
                value={pw}
                onChangeText={setPw}
                autoCapitalize="none"
                autoCorrect={false}
                placeholderTextColor={colors.muted}
              />
              <Tap style={[styles.showBtn, bs.showBtn]} onPress={() => setShowPw((v) => !v)} accessibilityRole="button">
                <Text style={styles.showBtnText}>
                  {showPw ? (lx(lang, "inline.more.26", ('Verbergen'), ('Hide'))) : lx(lang, "inline.more.27", ('Anzeigen'), ('Show'))}
                </Text>
              </Tap>
            </View>
            <Tap
              style={backupOpen ? bs.ghost : styles.gold}
              testID="reveal-go"
              accessibilityRole="button"
              disabled={!!kdfBusy}
              onPress={() => withKdf('reveal', async () => {
                setSeedErr(null);
                setWords(null);
                try {
                  const w = await revealSeed(pw);
                  setWords(w);
                  setPw('');
                } catch (e) {
                  setSeedErr(errText(lang, e));
                }
              })}
            >
              {kdfBusy === 'reveal' ? <ActivityIndicator color={backupOpen ? colors.gold : colors.onGold} /> : <Text style={backupOpen ? bs.ghostText : styles.goldText}>
                {isWif ? R('bsShowKey') : isExtraLang(lang) ? (words ? xl(lang, 'inline.showNWords', 'Show {n} words').split('{n}').join(String(words.trim().split(/\s+/).length)) : xl(lang, 'inline.showSeedWords', 'Show seed words')) : de ? (words ? words.trim().split(/\s+/).length + ' Wörter anzeigen' : 'Wörter anzeigen') : (words ? 'Show ' + words.trim().split(/\s+/).length + ' words' : 'Show seed words')}
              </Text>}
            </Tap>
            {seedErr ? <Text style={styles.err} testID="reveal-err">{seedErr}</Text> : null}
            {words ? (
              <>
                <Notice kind="danger">
                  {lx(lang, "inline.more.28", ('Niemand darf zusehen. Kein Screenshot, kein Foto. Wird nach 60 s automatisch verborgen.'), ('Nobody may watch. No screenshot, no photo. Hidden automatically after 60 s.'))}
                </Notice>
                {/* r2: nicht markierbar (kein Kopieren), Raster wie bei der Sicherung */}
                {isWif ? (
                  <Text style={styles.words} selectable={false}>{words}</Text>
                ) : (
                  <SeedWords words={words.trim().split(/\s+/)} testID="reveal-words" />
                )}
                <Tap style={[styles.showBtn, bs.showBtn]} onPress={() => setWords(null)} accessibilityRole="button">
                  <Text style={[styles.showBtnText, { textAlign: 'center' }]}>{isWif ? R('bsHideKey') : lx(lang, "inline.more.29", ('Wörter verbergen'), ('Hide words'))}</Text>
                </Tap>
              </>
            ) : null}
          </View>

          {/* 2) ZUSÄTZLICH – verschlüsselte Wallet-Datei speichern */}
          <View style={styles.card} testID="bs-file">
            <Text style={styles.kicker}>{R('bsExtra')}</Text>
            <Text style={bs.cardTitle}>{R('bsFileTitle')}</Text>
            <Text style={styles.hint}>{R('bsFileSub')}</Text>
            <View style={bs.list}>
              {/* r4: direkt in einen Ordner speichern (Android SAF) – Teilen bleibt als zweite Möglichkeit */}
              {Platform.OS === 'android' || SHOW_FOLDER_BTN ? (
                <ActionRow testID="file-save-folder" icon="folder-open-outline" title={R('bsFolder')} sub={R('bsFolderSub')} onPress={saveToFolder} />
              ) : null}
              <ActionRow testID="file-share" icon={Platform.OS === 'web' ? 'download-outline' : 'share-social-outline'} sep={Platform.OS === 'android' || SHOW_FOLDER_BTN}
                title={Platform.OS === 'web' ? R('bsDownload') : R('bsShare')} sub={Platform.OS === 'web' ? R('bsDownloadSub') : R('bsShareSub')} onPress={shareFile} />
            </View>
            {fileMsg ? <Text testID="file-msg" style={styles.ok}>{fileMsg}</Text> : null}
            {fileErr ? <Text testID="file-err" style={styles.err}>{fileErr}</Text> : null}
          </View>

          {/* 3) Wallet-Datei importieren – eingeklappt, damit die Seite ruhig bleibt (Funktion unverändert) */}
          <View style={styles.card} testID="bs-import">
            <Tap testID="bs-import-toggle" accessibilityRole="button" accessibilityState={{ expanded: impOpen }} style={bs.toggle} onPress={() => { Keyboard.dismiss(); setImpOpen((v) => !v); }}>
              <Ionicons name="enter-outline" size={22} color={colors.goldText} />
              <View style={{ flex: 1 }}>
                <Text style={bs.rowTitle}>{R('bsImpTitle')}</Text>
                <Text style={bs.rowSub}>{R('bsImpSub')}</Text>
              </View>
              <Ionicons name={impOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.dim} />
            </Tap>
            {impOpen ? (
              <View style={{ gap: 10 }}>
                <Text style={styles.label}>{R('bsImpPw')}</Text>
                <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" testID="import-pw" style={styles.input} value={passwordGuess} onChangeText={setPasswordGuess} placeholder={R('bsImpPw')} placeholderTextColor={colors.muted} secureTextEntry autoCapitalize="none" autoCorrect={false} />
                <View style={bs.list}>
                  <ActionRow testID="file-import" icon="document-text-outline" title={R('bsImpPick')} sub={R('bsImpPickSub')} onPress={pickAndImport} />
                </View>
                <Tap testID="import-paste-toggle" accessibilityRole="button" style={bs.linkBtn} hitSlop={6} onPress={() => { Keyboard.dismiss(); setPasteOpen((v) => !v); }}>
                  <Text style={styles.showBtnText}>{pasteOpen ? R('bsImpPasteClose') : R('bsImpPasteOpen')}</Text>
                </Tap>
                {pasteOpen ? (
                  <>
                    <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" testID="import-text" style={[styles.input, { minHeight: 96, textAlignVertical: 'top' }]} value={fileText} onChangeText={setFileText} placeholder={R('bsImpPastePh')} placeholderTextColor={colors.muted} multiline />
                    <Tap testID="import-text-go" accessibilityRole="button" style={bs.ghost} disabled={!fileText.trim()} onPress={importPasted}>
                      <Text style={[bs.ghostText, !fileText.trim() && { color: colors.dim }]}>{R('bsImpPasteGo')}</Text>
                    </Tap>
                  </>
                ) : null}
                {impErr ? <Text style={styles.err} testID="import-err">{impErr}</Text> : null}
                {impMsg ? <Text style={styles.ok} testID="import-msg">{impMsg}</Text> : null}
              </View>
            ) : null}
          </View>
        </View>
) : null}

{section === 'security' ? (
      <View style={styles.card}>
        <Text style={styles.kicker}>
          {lx(lang, "inline.more.30", ('PASSWORT ÄNDERN'), ('CHANGE PASSWORD'))}
        </Text>
        <Text style={styles.label}>{lx(lang, "inline.more.31", ('Altes Passwort'), ('Old password'))}</Text>
        <View style={styles.pwRow}>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            style={[styles.input, { flex: 1 }]}
            secureTextEntry={!showOld}
            value={oldPw}
            onChangeText={setOldPw}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={colors.muted}
          />
          <Tap style={styles.showBtn} onPress={() => setShowOld((v) => !v)}>
            <Text style={styles.showBtnText}>
              {showOld ? (lx(lang, "inline.more.26", ('Verbergen'), ('Hide'))) : lx(lang, "inline.more.27", ('Anzeigen'), ('Show'))}
            </Text>
          </Tap>
        </View>
        <Text style={styles.label}>{lx(lang, "inline.more.32", ('Neues Passwort'), ('New password'))}</Text>
        <PasswordHint pw={newPw} de={de} lang={lang} />
        <View style={styles.pwRow}>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no"
            style={[styles.input, { flex: 1 }]}
            secureTextEntry={!showNew}
            value={newPw}
            onChangeText={setNewPw}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={colors.muted}
          />
          <Tap style={styles.showBtn} onPress={() => setShowNew((v) => !v)}>
            <Text style={styles.showBtnText}>
              {showNew ? (lx(lang, "inline.more.26", ('Verbergen'), ('Hide'))) : lx(lang, "inline.more.27", ('Anzeigen'), ('Show'))}
            </Text>
          </Tap>
        </View>
        <Tap
          style={styles.gold}
          testID="chpw-go"
          disabled={!!kdfBusy}
          onPress={() => withKdf('chpw', async () => {
            setErr(null);
            setMsg(null);
            try {
              await changePassword(oldPw, newPw);
              setMsg(lx(lang, "inline.more.33", ('Passwort geändert'), ('Password changed')));
              setOldPw('');
              setNewPw('');
            } catch (e) {
              setErr(errText(lang, e));
            }
          })}
        >
          {kdfBusy === 'chpw' ? <ActivityIndicator color={colors.onGold} /> : <Text style={styles.goldText}>
            {lx(lang, "inline.more.34", ('Passwort ändern'), ('Change password'))}
          </Text>}
        </Tap>
      </View>
) : null}

      {err ? <Text style={styles.err}>{err}</Text> : null}
      {msg ? <Text style={styles.ok}>{msg}</Text> : null}
    </SafeScroll>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { padding: 18, gap: 14, paddingBottom: 48, maxWidth: 640 },
  brand: { color: colors.goldText, fontWeight: '700', fontSize: 16 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius,
    padding: 16,
    gap: 10,
  },
  kicker: { color: colors.goldSoft, fontSize: 12, fontWeight: '800' },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  langRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  langBtn: {
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  langOn: { backgroundColor: colors.gold, borderColor: colors.gold },
  langText: { color: colors.text, fontWeight: '700' },
  langTextOn: { color: colors.onGold },
  pwRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 10,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  showBtn: {
    borderWidth: 1,
    borderColor: colors.goldSoft,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  showBtnText: { color: colors.goldText, fontWeight: '700', fontSize: 12 },
  gold: {
    backgroundColor: colors.gold,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  goldText: { color: colors.onGold, fontWeight: '800' },
  words: { color: colors.text, fontSize: 14, lineHeight: 22, fontFamily: 'monospace' },
  err: { color: colors.danger },
  ok: { color: colors.ok },
}));


const SECTIONS = ['security', 'backup', 'display', 'advanced', 'about'] as const;
const SECTION_TITLE: Record<SettingsSection, [string, string]> = {
  security: ['Sicherheit', 'Security'],
  backup: ['Sicherung', 'Backup'],
  display: ['Anzeige', 'Display'],
  advanced: ['Erweitert', 'Advanced'],
  about: ['Über Kallubi & Updates', 'About Kallubi & updates'],
};

type HubRow = { id: string; icon: string; de: [string, string]; en: [string, string]; href: string; badge?: boolean; dKey?: string };
function MoreHub({ de, lang, backupOpen, advancedOn }: { de: boolean; lang: string; backupOpen: boolean; advancedOn: boolean }) {
  const router = useRouter();
  const groups: { de: string; en: string; rows: HubRow[] }[] = [
    { de: 'FUNKTIONEN', en: 'FEATURES', rows: [
      { id: 'contacts', icon: 'people-outline', de: ['Adressbuch', 'Gespeicherte Empfänger'], en: ['Address book', 'Saved recipients'], href: '/(tabs)/contacts' },
      { id: 'timelock', icon: 'lock-closed-outline', de: ['Spar-Tresor', 'BSV bis zu einem Datum sperren'], en: ['Savings vault', 'Lock BSV until a date'], href: '/(tabs)/timelock' },
      ...(offlineEnabled() && offlineNetworkAllowed(getNetwork()) ? [{ id: 'offline', icon: 'phone-portrait-outline', de: ['Offline senden (Beta)', 'Mit Signer auf einem alten Handy, nur Testnet'], en: ['Offline sending (beta)', 'With a signer on an old phone, testnet only'], href: '/offline' } as HubRow] : []),
    ] },
    { de: 'EINSTELLUNGEN', en: 'SETTINGS', rows: [
      { id: 'security', icon: 'shield-checkmark-outline', de: ['Sicherheit', 'PIN, Fingerabdruck, Auto-Sperre, Passwort'], en: ['Security', 'PIN, fingerprint, auto-lock, password'], href: '/(tabs)/more?s=security' },
      { id: 'backup', icon: 'document-lock-outline', de: ['Sicherung', 'Seed-Wörter, Wallet-Datei speichern/importieren'], en: ['Backup', 'Seed words, save/import wallet file'], href: '/(tabs)/more?s=backup', badge: backupOpen },
      { id: 'display', icon: 'color-palette-outline', de: ['Anzeige', 'Sprache, Hell/Dunkel, Währung, Privat-Modus'], en: ['Display', 'Language, light/dark, currency, privacy mode'], href: '/(tabs)/more?s=display' },
      { id: 'advanced', icon: 'options-outline', de: ['Erweitert', advancedOn ? 'Erweiterter Modus an' : 'Erweiterter Modus aus'], en: ['Advanced', advancedOn ? 'Advanced mode on' : 'Advanced mode off'], href: '/(tabs)/more?s=advanced', dKey: advancedOn ? 'more.advancedDOn' : 'more.advancedDOff' },
    ] },
    { de: 'INFO', en: 'INFO', rows: [
      { id: 'support', icon: 'help-buoy-outline', de: ['Hilfe & Support', 'Antwort meist innerhalb von 24 h'], en: ['Help & support', 'Usually answered within 24 h'], href: '/support' },
      { id: 'legal', icon: 'document-text-outline', de: ['Rechtliches', 'Haftungshinweis, Quellcode'], en: ['Legal', 'Disclaimer, source code'], href: '/legal' },
      { id: 'about', icon: 'information-circle-outline', de: ['Über Kallubi & Updates', 'Version, Nach Updates suchen'], en: ['About Kallubi & updates', 'Version, check for updates'], href: '/(tabs)/more?s=about' },
    ] },
  ];
  return (
    <View style={{ gap: 16 }} testID="more-hub">
      {groups.map((g) => (
        <View key={g.de} style={{ gap: 6 }}>
          <Text style={hub.group}>{isExtraLang(lang) ? xl(lang, HUB_GROUP[g.en] ?? '', g.en) : de ? g.de : g.en}</Text>
          <View style={hub.box}>
            {g.rows.map((r, i) => (
              <Tap key={r.id} testID={'more-' + r.id} onPress={() => router.push(r.href as any)} accessibilityRole="button" accessibilityLabel={hubRow(lang, r).join(', ') + (r.badge ? (isExtraLang(lang) ? xl(lang, 'inline.more.35', ' – to do') : de ? ' – offen' : ' – to do') : '')} style={[hub.row, i > 0 && hub.rowSep]}>
                <Ionicons name={r.icon as any} size={22} color={colors.goldText} />
                <View style={{ flex: 1 }}>
                  <Text style={hub.rowTitle}>{hubRow(lang, r)[0]}</Text>
                  <Text style={hub.rowSub} numberOfLines={4}>{hubRow(lang, r)[1]}</Text>
                </View>
                {r.badge ? <View style={hub.badge}><Text style={hub.badgeText}>{lx(lang, "inline.more.36", ('Offen'), ('To do'))}</Text></View> : null}
                <Ionicons name="chevron-forward" size={18} color={colors.dim} />
              </Tap>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
const hub = themed(() => StyleSheet.create({
  group: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginLeft: 4 },
  box: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 16 },
  rowSep: { borderTopWidth: 1, borderTopColor: colors.cardBorder },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  rowSub: { color: colors.muted, fontSize: 12.5, marginTop: 1 },
  badge: { backgroundColor: colors.danger, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
}));

/** 1.0.4 (11.12.): ruhige Handlungs-Zeile (Symbol, Titel, 1 Zeile Erklärung) – Tippfläche mind. 56 px */
function ActionRow({ icon, title, sub, onPress, testID, sep }: { icon: string; title: string; sub: string; onPress: () => void; testID?: string; sep?: boolean }) {
  return (
    <Tap testID={testID} accessibilityRole="button" accessibilityLabel={title + ', ' + sub} onPress={onPress} style={[bs.row, sep && bs.rowSep]}>
      <Ionicons name={icon as any} size={22} color={colors.goldText} />
      <View style={{ flex: 1 }}>
        <Text style={bs.rowTitle}>{title}</Text>
        <Text style={bs.rowSub}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.dim} />
    </Tap>
  );
}
const bs = themed(() => StyleSheet.create({
  primary: { borderColor: colors.goldSoft },
  cardTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
  subTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  statusText: { fontWeight: '700', fontSize: 14, flexShrink: 1 },
  sep: { height: 1, backgroundColor: colors.cardBorder, marginVertical: 4 },
  list: { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.card2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, paddingHorizontal: 14, minHeight: 56 },
  rowSep: { borderTopWidth: 1, borderTopColor: colors.cardBorder },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  rowSub: { color: colors.muted, fontSize: 12.5, lineHeight: 17, marginTop: 1 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  ghost: { borderWidth: 1, borderColor: colors.goldSoft, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  ghostText: { color: colors.goldText, fontWeight: '800', fontSize: 15 },
  showBtn: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  linkBtn: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
}));

// i18n-105: hub texts of the "More" screen in the additional languages
const HUB_GROUP: Record<string, string> = { FEATURES: 'more.grpFeatures', SETTINGS: 'more.grpSettings', INFO: 'more.grpInfo' };
function hubRow(lang: string, r: { id: string; de: [string, string]; en: [string, string]; dKey?: string }): [string, string] {
  if (isExtraLang(lang)) {
    const t = xl(lang, 'more.' + r.id + 'T', r.en[0]);
    const d = r.en[1] == null ? r.en[1] : xl(lang, r.dKey ?? 'more.' + r.id + 'D', r.en[1]);
    return [t, d];
  }
  return lang === 'DE' ? r.de : r.en;
}
