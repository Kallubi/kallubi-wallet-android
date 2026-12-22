import { useEffect, useRef, useState } from 'react';
import { nextOfflineShown } from '@/components/bannerState';
import { BackHandler, Keyboard, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabInsetsContext } from '@/components/safe';
import { Redirect, Slot, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Logo } from '@/components/Logo';
import { useWallet } from '@/context/WalletContext';
import { colors, themed } from '@/theme/kallubi';
import { swapEnabled } from '@/config/features';
import { walletNet } from '@/services/storage';
import { UpdateBanner } from '@/features/update/UpdateUI';
import { Tap } from '@/components/Tap';
import { LiabilityFoot } from '@/components/LiabilityFoot';
import { lx, isExtraLang } from '@/i18n/lang';
import { xl } from '@/locales/langs';

/**
 * r4-UX: Navigation in 3 Ebenen, jede Seite hat genau EINEN Zugang.
 *  Untere Leiste (nur Hauptbereiche): Übersicht · Verlauf · [Kaufen, nur wenn Tausch-Flag an] · Mehr
 *  Senden / Empfangen: große Knöpfe auf der Übersicht.  Adressbuch, Spar-Tresor, Einstellungen: unter „Mehr“.
 *  Unterseiten haben oben links einen Zurück-Pfeil (und Android-Zurück geht dieselbe Stufe zurück).
 */
type Tab = { href: string; id: string; icon: string; de: string; en: string };
const ALL_TABS: Tab[] = [
  { href: '/(tabs)/overview', id: 'overview', icon: 'home-outline', de: 'Übersicht', en: 'Overview' },
  { href: '/(tabs)/history', id: 'history', icon: 'time-outline', de: 'Verlauf', en: 'History' },
  { href: '/(tabs)/swap', id: 'swap', icon: 'swap-horizontal-outline', de: 'Kaufen', en: 'Buy' },
  { href: '/(tabs)/more', id: 'more', icon: 'ellipsis-horizontal-circle-outline', de: 'Mehr', en: 'More' },
];
const TABS = ALL_TABS.filter((x) => x.id !== 'swap' || swapEnabled());
/** Welcher Tab leuchtet für welche Seite (Senden/Empfangen gehören zur Übersicht; Adressbuch/Tresor zu „Mehr“). */
const TAB_OF: Record<string, string> = { overview: 'overview', send: 'overview', receive: 'overview', history: 'history', swap: 'swap', more: 'more', contacts: 'more', timelock: 'more' };

export function backTarget(current: string): string | null {
  if (current === 'contacts' || current === 'timelock') return '/(tabs)/more';
  if (current === 'send' || current === 'receive') return '/(tabs)/overview';
  return null;
}

export default function TabsLayout() {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ s?: string }>();
  const router = useRouter();
  const { lang, logout, session, ready, noteActivity, error, loading, refreshAll } = useWallet();
  // Prüfer B3: Platz für die Hinweise oben (gemessene Höhe)
  const [bannerH, setBannerH] = useState(0);
  // R3: Während eines neuen Versuchs (alle 30 s) bleibt der Hinweis stehen, statt kurz zu verschwinden und wiederzukommen –
  // sonst springt der Inhalt zweimal und ein Tipp trifft das Falsche (Ursache des verlorenen 'Weiter'-Tipps)
  const wasOffline = useRef(false);
  const showOffline = nextOfflineShown(error, loading, wasOffline.current);
  wasOffline.current = showOffline;
  const de = lang === 'DE';
  // r2: Android-Navigationsleiste/Statusleiste freihalten (Edge-to-Edge)
  const insets = useSafeAreaInsets();

  const current = (pathname.split('/').pop() || 'overview').toLowerCase();
  const section = typeof params.s === 'string' && params.s ? params.s : null;
  const onTabRoot = (current === 'overview' || current === 'history' || current === 'swap' || current === 'more') && !(current === 'more' && section);
  const back = (): boolean => {
    // UI-Fix 2.12.: Seiten AUSSERHALB der Tabs (Sicherung, Offline senden, Hilfe, Rechtliches) liegen über diesem Layout.
    // Dort entscheidet die Seite selbst bzw. der Stapel (vorher sprang Android-Zurück hier hart zur Übersicht und
    // überging z. B. den eigenen Zurück-Schritt von „Offline senden“).
    if (!(current in TAB_OF)) return false;
    if (current === 'more' && section) { router.replace('/(tabs)/more'); return true; }
    const t = backTarget(current);
    if (t) { router.replace(t as any); return true; }
    if (current !== 'overview') { router.replace('/(tabs)/overview'); return true; }
    return false; // Übersicht: Android beendet die App wie gewohnt
  };
  // 10511: Seitenwechsel (Tab, Zurueck-Pfeil, Android-Zurueck, Unterseite) schliesst immer die Tastatur
  useEffect(() => { Keyboard.dismiss(); }, [pathname, section]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  });

  if (!ready) return null;
  if (!session) return <Redirect href="/" />;

  const activeTab = TAB_OF[current] ?? 'overview';
  const backupOpen = session.wallet.path !== 'wif' && session.wallet.backupConfirmed !== true;

  return (
    // onTouchStart: jede Bedienung setzt die Auto-Sperre zurück
    <View style={styles.root} onTouchStart={noteActivity}>
      <View style={[styles.header, { paddingTop: Math.max(insets.top + 8, 20), paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
        {onTabRoot ? (
          <Logo variant="mark" height={34} testID="hdr-logo" />
        ) : (
          <Tap testID="hdr-back" onPress={back} style={styles.backBtn} accessibilityRole="button" accessibilityLabel={lx(lang, "inline.layout.01", ('Zurück'), ('Back'))}>
            <Ionicons name="chevron-back" size={22} color={colors.goldText} />
          </Tap>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.logoText} numberOfLines={1}>{session.wallet.name}</Text>
          <Text testID="net-badge" style={[styles.net, walletNet(session.wallet) === 'test' && styles.netTest]}>{walletNet(session.wallet) === 'test' ? '● TESTNET' : '● MAINNET'}</Text>
        </View>
        <Tap testID="lock-btn" onPress={() => { Keyboard.dismiss(); logout(); router.replace('/'); }} style={styles.lockBtn} accessibilityRole="button" accessibilityLabel={lx(lang, "inline.layout.02", ('Sperren & abmelden'), ('Lock & log out'))}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.goldText} />
          <Text maxFontSizeMultiplier={1.2} style={styles.lockText}>{lx(lang, "inline.layout.03", ('Sperren'), ('Lock'))}</Text>
        </Tap>
      </View>

      <View style={styles.main}>
        {/* Prüfer B3: oben genau so viel Platz frei wie die Hinweise hoch sind – nichts liegt verdeckt darunter */}
        <View style={[styles.main, { paddingTop: bannerH }]}>
          <TabInsetsContext.Provider value={true}><Slot /></TabInsetsContext.Provider>
        </View>
        {/* R3: Hinweise bleiben oben fest (gleiches Aussehen); ihre Höhe wird gemessen und oben im Inhalt frei gehalten */}
        <View pointerEvents="box-none" style={styles.overlay} onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); setBannerH((o) => (Math.abs(o - h) > 1 ? h : o)); }}>
          {showOffline ? (
            <Tap testID="net-offline" onPress={() => { refreshAll().catch(() => {}); }} accessibilityRole="button" style={[styles.offline, { marginLeft: 12 + insets.left, marginRight: 12 + insets.right }]}>
              <Ionicons name="cloud-offline-outline" size={18} color={colors.danger} />
              <Text style={styles.offlineText}>{lx(lang, "inline.layout.04", ('Keine Verbindung zum Datendienst. Saldo und Verlauf können veraltet sein, Senden geht erst wieder mit Verbindung. Tippen = erneut versuchen.'), ('No connection to the data service. Balance and history may be outdated; sending works again once connected. Tap to retry.'))}</Text>
            </Tap>
          ) : null}
          <View style={styles.opaque}><UpdateBanner lang={lang} /></View>
        </View>
      </View>

      {/* Kurze Haftungszeile wie Desktop-Fusszeile (6ca014f): fest ueber der Tab-Leiste, auf allen Hauptseiten sichtbar; nicht antippbar, ausserhalb des Scrollbereichs */}
      <View pointerEvents="none" style={[styles.liabFoot, { paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right }]}>
        <LiabilityFoot lang={lang} testID="tab-liability-foot" />
      </View>

      <View style={[styles.tabbar, { paddingBottom: Math.max(insets.bottom + 6, 14), paddingLeft: insets.left, paddingRight: insets.right }]}>
        {TABS.map((it) => {
          const on = activeTab === it.id;
          return (
            <Tap key={it.id} testID={'tab-' + it.id} style={styles.tab} onPress={() => router.replace(it.href as any)} accessibilityRole="tab" accessibilityLabel={(tabLabel(lang, it)) + (it.id === 'more' && backupOpen ? (lx(lang, "inline.layout.05", (' – Sicherung offen'), (' – backup to do'))) : '')} accessibilityState={{ selected: on }}>
              <View>
                <Ionicons name={it.icon as any} size={24} color={on ? colors.gold : colors.dim} />
                {it.id === 'more' && backupOpen ? <View testID="more-dot" style={styles.dot} /> : null}
              </View>
              <Text maxFontSizeMultiplier={1.2} style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={2}>{tabLabel(lang, it)}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 44, paddingBottom: 10, gap: 10, backgroundColor: colors.bgElevated, borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
  logoText: { color: colors.text, fontWeight: '800', fontSize: 16 },
  net: { color: colors.ok, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  netTest: { color: colors.gold },
  backBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.line2, alignItems: 'center', justifyContent: 'center' },
  lockBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: colors.line2, borderRadius: 10 },
  lockText: { color: colors.goldText, fontWeight: '700', fontSize: 12 },
  offline: { flexDirection: 'row', gap: 10, alignItems: 'center', marginHorizontal: 12, marginTop: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.bgElevated },
  offlineText: { color: colors.text, fontSize: 12.5, lineHeight: 17, flex: 1 },
  main: { flex: 1, minHeight: 0, overflow: 'hidden' }, // Haftungszeile fest darunter: Inhalt darf nicht darunter laufen (Web)
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, elevation: 20 },
  opaque: { backgroundColor: colors.bg },
  tabbar: { flexDirection: 'row', backgroundColor: colors.bgElevated, borderTopWidth: 1, borderTopColor: colors.cardBorder, paddingBottom: 14, paddingTop: 8 },
  liabFoot: { backgroundColor: colors.bg, paddingTop: 2 },
  tab: { flex: 1, alignItems: 'center', gap: 3, minHeight: 48, justifyContent: 'center' },
  tabText: { color: colors.dim, fontSize: 11, fontWeight: '700', textAlign: 'center' },
  tabTextOn: { color: colors.gold },
  dot: { position: 'absolute', top: -1, right: -4, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger },
}));

// i18n-105
function tabLabel(lang: string, it: { id: string; de: string; en: string }): string {
  if (isExtraLang(lang)) return xl(lang, 'tab.' + it.id, it.en);
  return lang === 'DE' ? it.de : it.en;
}
