import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useWallet } from '@/context/WalletContext';
import { colors, mono, themed } from '@/theme/kallubi';
import { Card, Notice, Screen, Tap } from '@/components/ui';
import { copyWithAutoClear } from '@/services/clipboard';
import { useT } from '@/i18n';
import { FEATURES } from '@/config/features';
import { Logo } from '@/components/Logo';
import { useR4 } from '@/components/useR4';
import { approxFiat } from '@/services/fiat';
import { MASK } from '@/components/Money';
import { formatBsvDisplay } from '@/services/bsvAmount';
import { lx } from '@/i18n/lang';
import { dateLocale } from '@/i18n/locale';

export default function OverviewScreen() {
  const { session, sats, balAt, balStale, refreshAll, lang, loading, error, advanced, hideAmounts: hidden, setHideAmounts, prices, currency, receive } = useWallet();
  const router = useRouter();
  const t = useT();
  const R = useR4();
  const [laterHidden, setLaterHidden] = useState(false);
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // r2: beim Öffnen der Übersicht sofort neu laden (wie der Verlauf)
  useFocusEffect(
    useCallback(() => {
      refreshAll().catch(() => {});
    }, [refreshAll])
  );

  if (!session?.wallet) return null;
  const de = lang === 'DE';
  const rot = !!(receive && receive.rotating && receive.address); // 1.0.5: rotating receive address
  const addr = (rot ? receive!.address : session.wallet.address) || '';
  const spendable = sats == null ? null : sats;
  const short = addr.length > 22 ? `${addr.slice(0, 10)}…${addr.slice(-10)}` : addr;
  const fiatText = spendable != null ? approxFiat(spendable, prices, currency, lang) : null;
  const needsBackup = session.wallet.path !== 'wif' && session.wallet.backupConfirmed !== true && !laterHidden;

  const doRefresh = async () => {
    setRefreshing(true);
    try { await refreshAll(true); } catch {}
    setRefreshing(false);
  };

  // r4-UX: Hauptaktionen; Verlauf und Kaufen sind Tabs der unteren Leiste (kein doppelter Zugang)
  const actions = [
    { id: 'send', icon: 'arrow-up', label: t('navSend'), href: '/(tabs)/send' },
    { id: 'receive', icon: 'arrow-down', label: t('navReceive'), href: '/(tabs)/receive' },
  ];

  return (
    <Screen testID="overview" onRefresh={doRefresh} refreshing={refreshing}>
      <View style={{ alignItems: 'center', paddingVertical: 4 }}><Logo height={44} testID="ov-logo" /></View>
      {needsBackup ? (
        <Notice kind="warn" title={'⚠ ' + R('bkBanner')} testID="ov-backup-banner">
          <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>{R('bkBannerSub')}</Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
            <Tap testID="ov-backup-do" style={styles.copyBtn} onPress={() => router.push('/backup')}><Text style={styles.copyText}>{R('bkDo')}</Text></Tap>
            <Tap style={styles.copyBtn} onPress={() => setLaterHidden(true)}><Text style={styles.copyText}>{R('bkLater')}</Text></Tap>
          </View>
        </Notice>
      ) : null}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <Text style={styles.availLabel}>{lx(lang, "inline.overview.01", ('VERFÜGBAR'), ('AVAILABLE'))}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Tap testID="ov-hide" style={styles.round} onPress={() => setHideAmounts(!hidden)} accessibilityLabel={hidden ? t('show') : t('hide')}>
              <Ionicons name={hidden ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.muted} />
            </Tap>
            <Tap testID="ov-refresh" style={styles.round} onPress={doRefresh} disabled={refreshing} accessibilityLabel={t('refresh')}>
              {refreshing ? <ActivityIndicator color={colors.goldText} size="small" /> : <Ionicons name="refresh" size={18} color={colors.muted} />}
            </Tap>
          </View>
        </View>
        <View style={styles.amtRow}>
          <Text style={styles.heroAmt} testID="ov-balance" accessibilityLabel={hidden ? (lx(lang, "inline.overview.02", ('Betrag verborgen'), ('Amount hidden'))) : undefined} adjustsFontSizeToFit numberOfLines={1}>
            {hidden ? MASK : spendable == null ? (loading ? '…' : '—') : formatBsvDisplay(spendable, lang)}
          </Text>
          <Text style={styles.heroUnit}>BSV</Text>
        </View>
        <Text style={styles.fiat} testID="ov-fiat">
          {hidden ? '≈ ' + MASK : fiatText ?? (prices ? ' ' : spendable != null && !loading ? R('priceUnknown') : ' ')}
        </Text>
      </View>
      {spendable != null && balStale && balAt ? (
        // Nachtrag 9 (gleich wie Desktop): letzter vollständiger Stand bleibt sichtbar, mit Uhrzeit; neuer Versuch automatisch (30-s-Takt)
        <Text style={styles.stamp} testID="ov-bal-stamp">
          {(lx(lang, "inline.overview.03", ('Stand: '), ('As of '))) + new Date(balAt).toLocaleTimeString(dateLocale(lang), { hour: '2-digit', minute: '2-digit' }) + ' · ' +
            (loading
              ? (lx(lang, "inline.overview.04", ('wird aktualisiert…'), ('updating…')))
              : /429|RATE_LIMITED/.test(String(error ?? ''))
                ? (lx(lang, "inline.overview.05", ('Datendienst ausgelastet – neuer Versuch automatisch'), ('data service busy – retrying automatically')))
                : (lx(lang, "inline.overview.06", ('Aktualisierung gerade nicht möglich – neuer Versuch automatisch'), ('update not possible right now – retrying automatically'))))}
        </Text>
      ) : null}
      {spendable == null && !loading && error ? (
        <Notice kind="danger">{lx(lang, "inline.overview.07", ('Saldo unbekannt – Netzwerkfehler. Bitte aktualisieren.'), ('Balance unknown – network error. Please refresh.'))}</Notice>
      ) : null}

      {spendable === 0 && !loading ? (
        <Notice kind="info" title={lx(lang, "inline.overview.08", ('Noch kein Guthaben'), ('No balance yet'))} testID="ov-empty-hint">
          {(lx(lang, "inline.overview.09", ('Starte mit „Empfangen“ und sende BSV an deine Adresse'), ('Start with “Receive” and send BSV to your address')))
            + (FEATURES.SWAP ? (lx(lang, "inline.overview.10", (' – oder nutze „Kaufen“.'), (' – or use “Buy”.'))) : '.')}
        </Notice>
      ) : null}
      <View style={styles.actions}>
        {actions.map((a) => (
          <Tap key={a.id} testID={'ov-' + a.id} style={styles.action} onPress={() => router.push(a.href as any)}>
            <View style={[styles.actIcon, a.id === 'send' && styles.actIconMain]}>
              <Ionicons name={a.icon as any} size={22} color={a.id === 'send' ? colors.onGold : colors.goldText} />
            </View>
            <Text style={styles.actText}>{a.label}</Text>
          </Tap>
        ))}
      </View>

      <Card>
        <Text style={styles.addrLabel}>{t('address').toUpperCase()}</Text>
        <Text style={styles.addrValue} testID="ov-address">{short}</Text>
        <Text style={styles.addrMeta}>
          {session.wallet.name}
          {advanced ? ' · ' + (rot && receive!.path ? receive!.path : session.wallet.path) : ''}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Tap
            style={styles.copyBtn}
            testID="ov-copy"
            onPress={async () => { await copyWithAutoClear(addr); setCopied(true); setTimeout(() => setCopied(false), 2500); }}
          >
            <Ionicons name="copy-outline" size={15} color={colors.text} />
            <Text style={styles.copyText}>{copied ? t('copied') : t('copy')}</Text>
          </Tap>
          <Tap style={styles.copyBtn} onPress={() => router.push('/(tabs)/receive')}>
            <Ionicons name="qr-code-outline" size={15} color={colors.text} />
            <Text style={styles.copyText}>QR</Text>
          </Tap>
        </View>
      </Card>

      <Notice kind="info" title={lx(lang, "inline.overview.11", ('Sicherheit'), ('Security'))}>
        {lx(lang, "inline.overview.12", ('Kallubi fragt nie nach deinen Seed-Wörtern. Teile sie mit niemandem – auch nicht mit "Support".'), ('Kallubi never asks for your seed words. Never share them – not even with "support".'))}
      </Notice>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  hero: { backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.cardBorder, padding: 20, gap: 6 },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  availLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  round: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.line2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card2 },
  amtRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6 },
  heroAmt: { color: colors.text, fontSize: 34, fontWeight: '800', fontFamily: mono, flexShrink: 1 },
  heroUnit: { color: colors.gold, fontWeight: '800', fontSize: 16 },
  fiat: { color: colors.muted, fontSize: 14 },
  stamp: { color: colors.muted, fontSize: 12, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 12 },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line2, borderRadius: 16, paddingVertical: 14 },
  actIcon: { width: 40, height: 40, borderRadius: 14, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  actIconMain: { backgroundColor: colors.gold, borderColor: colors.gold },
  actText: { color: colors.text, fontSize: 15, fontWeight: '800' },
  addrLabel: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  addrMeta: { color: colors.muted, fontSize: 12 },
  addrValue: { color: colors.text, fontSize: 15, fontWeight: '700', fontFamily: mono },
  copyBtn: { flexDirection: 'row', gap: 6, alignItems: 'center', borderWidth: 1, borderColor: colors.line2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.card2 },
  copyText: { color: colors.text, fontSize: 12, fontWeight: '700' },
}));
