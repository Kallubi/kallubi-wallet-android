import { isExtraLang, lx } from '@/i18n/lang';
/** r4: Update-Banner (oben in der App) und Update-Karte (Einstellungen → Über & Updates). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { colors, themed } from '@/theme/kallubi';
import { Btn, ToggleRow, Tap } from '@/components/ui';
import { updateErrorText } from '@/services/update';
import { getAutoUpdatePref, setAutoUpdatePref } from '@/services/settings';
import { checkNow, dismissUpdate, downloadUpdate, installedVersionName, openInstaller, updateSupported, useUpdateState } from './updateRuntime';

const pct = (p: number) => `${Math.round(p * 100)} %`;

/** Gemeinsamer Inhalt: Version, Hinweise, Knöpfe je nach Phase. */
function UpdateBody({ de, lang }: { de: boolean; lang: string }) {
  const u = useUpdateState();
  const m = u.manifest;
  return (
    <View style={{ gap: 8 }}>
      {m && (u.phase === 'available' || u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'ready' || u.phase === 'error') ? (
        <>
          <Text style={s.title}>{lx(lang, "inline.updateui.01", ('Update verfügbar'), ('Update available'))}: {m.versionName}</Text>
          <Text style={s.hint}>{lang === 'DE' ? m.notes.de : m.notes.en}</Text>
        </>
      ) : null}
      {u.phase === 'checking' ? <View style={s.row}><ActivityIndicator color={colors.gold} /><Text style={s.hint}>{lx(lang, "inline.updateui.02", ('Suche nach Updates …'), ('Checking for updates …'))}</Text></View> : null}
      {u.phase === 'uptodate' ? <Text testID="upd-uptodate" style={s.ok}>{lx(lang, "inline.updateui.03", ('Du hast die neueste Version.'), ('You have the latest version.'))}</Text> : null}
      {u.phase === 'available' ? (
        <>
          <Text style={s.hint}>{lx(lang, "inline.updateui.04", ('Die Datei wird geladen und mit der signierten Prüfsumme verglichen. Installiert wird nur nach deiner Bestätigung.'), ('The file is downloaded and checked against the signed checksum. It is only installed after you confirm.'))}</Text>
          <Btn testID="upd-download" title={lx(lang, "inline.updateui.05", ('Herunterladen & prüfen'), ('Download & verify'))} onPress={() => { downloadUpdate(); }} />
        </>
      ) : null}
      {u.phase === 'downloading' ? <View style={s.row}><ActivityIndicator color={colors.gold} /><Text style={s.hint}>{lx(lang, "inline.updateui.06", ('Lade herunter'), ('Downloading'))} … {pct(u.progress)}</Text></View> : null}
      {u.phase === 'verifying' ? <View style={s.row}><ActivityIndicator color={colors.gold} /><Text style={s.hint}>{lx(lang, "inline.updateui.07", ('Prüfe Prüfsumme …'), ('Verifying checksum …'))}</Text></View> : null}
      {u.phase === 'ready' ? (
        <>
          <Text testID="upd-verified" style={s.ok}>{lx(lang, "inline.updateui.08", ('✓ Datei geprüft (Größe + SHA-256 stimmen mit der signierten Update-Information überein).'), ('✓ File verified (size + SHA-256 match the signed update information).'))}</Text>
          <Text style={s.hint}>{lx(lang, "inline.updateui.09", ('Android prüft zusätzlich, dass das Update mit demselben Schlüssel signiert ist wie diese App, und lässt keine älteren Versionen zu. Dein Wallet bleibt erhalten.'), ('Android additionally checks that the update is signed with the same key as this app and refuses older versions. Your wallet is kept.'))}</Text>
          <Btn testID="upd-install" title={lx(lang, "inline.updateui.10", ('Installieren'), ('Install'))} onPress={() => { openInstaller(); }} />
        </>
      ) : null}
      {u.phase === 'error' ? <Text testID="upd-error" style={(u.error as any)?.code === 'UPDATE_NONE' ? s.ok : s.err}>{updateErrorText(isExtraLang(lang) ? lang : de, u.error)}</Text> : null}
    </View>
  );
}

/** Banner oben: erscheint nur, wenn ein geprüftes, neueres Update gemeldet wurde; startet die tägliche Prüfung. */
export function UpdateBanner({ lang }: { lang: string }) {
  const u = useUpdateState();
  const de = lang === 'DE';
  useEffect(() => { if (updateSupported()) checkNow(false); }, []);
  if (!updateSupported() || u.dismissed || !['available', 'downloading', 'verifying', 'ready'].includes(u.phase)) return null;
  return (
    <View style={s.banner} testID="update-banner">
      <UpdateBody de={de} lang={lang} />
      {u.phase === 'available' || u.phase === 'ready' ? (
        <Tap onPress={dismissUpdate} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} hitSlop={8}><Text style={s.later}>{lx(lang, "inline.updateui.11", ('Später'), ('Later'))}</Text></Tap>
      ) : null}
    </View>
  );
}

/** Einstellungen: Version, manuelle Prüfung, automatische Prüfung an/aus. */
export function UpdateCard({ lang }: { lang: string }) {
  const de = lang === 'DE';
  const u = useUpdateState();
  const [auto, setAuto] = useState(true);
  useEffect(() => { getAutoUpdatePref().then(setAuto); }, []);
  if (!updateSupported()) return null;
  return (
    <View style={{ gap: 10 }} testID="update-card">
      <Text style={s.hint}>{lx(lang, "inline.updateui.12", ('Installierte Version'), ('Installed version'))}: {installedVersionName()}</Text>
      <UpdateBody de={de} lang={lang} />
      {u.phase !== 'downloading' && u.phase !== 'verifying' && u.phase !== 'checking' ? (
        <Btn testID="upd-check" kind="ghost" title={lx(lang, "inline.updateui.13", ('Nach Updates suchen'), ('Check for updates'))} onPress={() => { checkNow(true); }} />
      ) : null}
      <ToggleRow testID="upd-auto" title={lx(lang, "inline.updateui.14", ('Automatisch prüfen (1× täglich)'), ('Check automatically (once a day)'))}
        hint={lx(lang, "inline.updateui.15", ('Fragt nur die Update-Information ab. Es wird nie ohne deine Bestätigung installiert.'), ('Only fetches the update information. Nothing is ever installed without your confirmation.'))}
        value={auto} onChange={(v) => { setAuto(v); setAutoUpdatePref(v); }} />
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  banner: { marginHorizontal: 12, marginTop: 8, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.goldSoft, backgroundColor: colors.goldTint, gap: 8 },
  title: { color: colors.text, fontWeight: '800', fontSize: 15 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  ok: { color: colors.ok, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  err: { color: colors.danger, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  later: { color: colors.goldText, fontWeight: '700', fontSize: 13, paddingVertical: 4 },
}));
