import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  Keyboard,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { withSystemDialog } from '@/services/appLock';
import { useWallet } from '@/context/WalletContext';
import { fetchAddressHistory, HistoryItem } from '@/services/chain';
import { ownAddresses } from '@/services/walletFunds';
import { createLoadGate } from '@/services/balanceLoad';
import { colors, radius, themed } from '@/theme/kallubi';
import { txExplorerUrl } from '@/services/network';
import { walletNet } from '@/services/storage';
import { errText } from '@/i18n/errors';
import { useMoney } from '@/components/Money';
import { SafeScroll } from '@/components/safe';
import { Tap } from '@/components/Tap';
import { lx } from '@/i18n/lang';
import { dateLocale } from '@/i18n/locale';

export default function HistoryScreen() {
  const router = useRouter();
  const { session, walletCtx, lang, chainTick, advanced } = useWallet();
  const money = useMoney();
  const loadSeq = useRef(0);
  const histGate = useRef(createLoadGate());
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'in' | 'out'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const de = lang === 'DE';
  const fromTs = from ? Date.parse(from + 'T00:00:00') : 0;
  const toTs = to ? Date.parse(to + 'T23:59:59') : 0;
  const shown = items.filter((h) => {
    if (filter === 'in' && h.direction !== 'in') return false;
    if (filter === 'out' && h.direction !== 'out') return false;
    if (!h.time) return !from && !to;
    const ms = h.time * 1000;
    if (fromTs && ms < fromTs) return false;
    if (toTs && ms > toTs) return false;
    return true;
  });
  async function exportCsv() {
    Keyboard.dismiss(); // Teilen-Dialog ist ein System-Dialog; Datumsfelder duerfen nicht offen bleiben
    // r2: Gebühr und Wechselgeld als eigene Spalten
    const head = 'date,direction,amount_bsv,fee_bsv,change_bsv,txid,height';
    const b = (v?: number) => (v != null ? (v / 1e8).toFixed(8) : '');
    const lines = shown.map((h) => {
      const date = h.time ? new Date(h.time * 1000).toISOString() : '';
      return [date, h.direction ?? '', b(h.valueSats), b(h.feeSats), b(h.changeSats), h.txid, h.height].join(',');
    });
    const csv = [head, ...lines].join('\n');
    if (Platform.OS === 'web') {
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kallubi-transactions.csv';
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const path = FileSystem.cacheDirectory + 'kallubi-transactions.csv';
    await FileSystem.writeAsStringAsync(path, csv, { encoding: FileSystem.EncodingType.UTF8 });
    try {
      await withSystemDialog('share', () => Sharing.shareAsync(path, { mimeType: 'text/csv', dialogTitle: lx(lang, "inline.history.01", ('Kallubi Transaktionen'), ('Kallubi transactions')), UTI: 'public.comma-separated-values-text' }));
    } finally {
      // r2: Kopie im Cache nicht liegen lassen
      await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
    }
  }

  // Saldo-Fix: kein neuer Ladevorgang, solange einer läuft (Takt/Fokus überspringen); Ziehen lädt danach einmal neu
  const load = useCallback((force = false) => histGate.current.run(() => loadNow(), force), [session, walletCtx]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadNow = async () => {
    if (!session) return;
    const id = ++loadSeq.current;
    setLoading(true);
    setErr(null);
    try {
      // r4 (Runde 4): Verlauf der Empfangsadresse UND der Wechselgeld-Adressen (…/1/i) vereinigt
      const mine = await ownAddresses(walletCtx!);
      const list = await fetchAddressHistory(session.wallet.address, mine.filter((a) => a !== session.wallet.address));
      if (id === loadSeq.current) setItems(list);
    } catch (e) {
      if (id === loadSeq.current) setErr(errText(lang, e));
    } finally {
      if (id === loadSeq.current) setLoading(false);
    }
  };

  // r2: gleicher Auslöser wie die Übersicht (Senden, 30-s-Takt, App wieder aktiv)
  useEffect(() => {
    if (chainTick > 0) load();
  }, [chainTick, load]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (!session) return null;

  return (
    <SafeScroll wrapStyle={styles.wrap} testID="history" onRefresh={() => load(true)} refreshing={loading}>
      {/* r2: Markenzeile steht jetzt im Kopf */}
      <Text style={styles.title}>{lx(lang, "inline.history.02", ('Transaktionen'), ('History'))}</Text>
      <Text style={styles.sub}>{(session && walletNet(session.wallet) === 'test' ? 'Testnet' : 'Mainnet') + (lx(lang, "inline.history.03", (' · zum Aktualisieren nach unten ziehen'), (' · pull down to refresh')))}</Text>
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <View style={styles.card}>
        <View style={styles.row}>
          <Tap style={[styles.filterBtn, filter === 'all' && styles.filterOn]} onPress={() => setFilter('all')}>
            <Text style={[styles.filterText, filter === 'all' && styles.filterTextOn]}>{lx(lang, "inline.history.04", ('Alle'), ('All'))}</Text>
          </Tap>
          <Tap style={[styles.filterBtn, filter === 'in' && styles.filterOn]} onPress={() => setFilter('in')}>
            <Text style={[styles.filterText, filter === 'in' && styles.filterTextOn]}>{lx(lang, "inline.history.05", ('Eingang'), ('In'))}</Text>
          </Tap>
          <Tap style={[styles.filterBtn, filter === 'out' && styles.filterOn]} onPress={() => setFilter('out')}>
            <Text style={[styles.filterText, filter === 'out' && styles.filterTextOn]}>{lx(lang, "inline.history.06", ('Ausgang'), ('Out'))}</Text>
          </Tap>
        </View>
        <Text style={styles.muted}>{lx(lang, "inline.history.07", ('Von / Bis (JJJJ-MM-TT)'), ('From / to (YYYY-MM-DD)'))}</Text>
        <View style={styles.dateRow}>
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.date} value={from} onChangeText={setFrom} placeholder="2026-01-01" placeholderTextColor={colors.muted} />
          <TextInput spellCheck={false} autoComplete="off" importantForAutofill="no" style={styles.date} value={to} onChangeText={setTo} placeholder="2026-12-31" placeholderTextColor={colors.muted} />
        </View>
        <Tap style={styles.export} onPress={() => exportCsv().catch((e) => setErr(errText(lang, e)))}>
          <Text style={styles.exportText}>{lx(lang, "inline.history.08", ('CSV exportieren'), ('Export CSV'))}</Text>
        </Tap>
      </View>
      {loading && items.length === 0 ? <ActivityIndicator color={colors.gold} /> : null}
      {shown.length === 0 && !loading ? (
        <View style={styles.card}>
          <Text style={styles.muted}>
            {lx(lang, "inline.history.09", ('Noch keine Transaktionen für diese Adresse. Nächster Schritt: BSV empfangen.'), ('No transactions yet for this address. Next step: receive some BSV.'))}
          </Text>
          <Tap testID="hist-empty-receive" style={styles.export} onPress={() => { Keyboard.dismiss(); router.push('/(tabs)/receive'); }} accessibilityRole="button">
            <Text style={styles.exportText}>{lx(lang, "inline.history.10", ('Empfangen'), ('Receive'))}</Text>
          </Tap>
        </View>
      ) : (
        shown.map((h) => {
          const dir =
            h.direction === 'in'
              ? lx(lang, "inline.history.11", ('Eingang'), ('Received'))
              : h.direction === 'out'
                ? lx(lang, "inline.history.12", ('Ausgang'), ('Sent'))
                : h.direction === 'self'
                  ? lx(lang, "inline.history.13", ('An mich selbst'), ('To myself'))
                  : lx(lang, "inline.history.14", ('Transaktion (Details fehlen)'), ('Transaction (details missing)'));
          const dirColor =
            h.direction === 'in' ? colors.ok : h.direction === 'out' || h.direction === 'self' ? colors.danger : colors.muted;
          const state = h.local
            ? lx(lang, "inline.history.15", ('gerade gesendet · wird bestätigt'), ('just sent · confirming'))
            : h.height > 0 ? null : lx(lang, "inline.history.16", ('unbestätigt'), ('unconfirmed'));
          return (
            <Tap
              key={`${h.txid}-${h.height}`}
              testID={'hist-' + (h.direction ?? 'unknown')}
              style={styles.card}
              onPress={() => Linking.openURL(txExplorerUrl(h.txid, walletNet(session!.wallet)))}
            >
              <View style={styles.row}>
                <Text style={[styles.dir, { color: dirColor }]}>{dir}</Text>
                <Text style={[styles.height, { color: dirColor }]}>
                  {h.time ? new Date(h.time * 1000).toLocaleString(dateLocale(lang)) : (lx(lang, "inline.history.17", ('Zeit unbekannt'), ('Time unknown')))}
                </Text>
              </View>
              {h.valueSats != null && h.valueSats > 0 ? (
                <Text style={[styles.amount, { color: dirColor }]}>
                  {h.direction === 'in' ? '+' : h.direction === 'out' ? '−' : ''}
                  {money.bsv(h.valueSats)} BSV{money.fiat(h.valueSats) ? '  ' + money.fiat(h.valueSats) : ''}
                </Text>
              ) : null}
              {/* r2: Netzgebühr getrennt vom Betrag (nur bei eigenen Ausgängen) */}
              {(h.direction === 'out' || h.direction === 'self') && h.feeSats != null ? (
                <Text style={styles.muted} testID="hist-fee">
                  {lx(lang, "inline.history.18", ('Netzgebühr'), ('Network fee'))}: {h.feeSats} sats
                  {advanced && h.changeSats ? ` · ${lx(lang, "inline.history.19", ('Wechselgeld'), ('Change'))}: ${money.bsv(h.changeSats)} BSV` : ''}
                </Text>
              ) : null}
              {state ? <Text style={styles.muted}>{state}</Text> : null}
              <Text selectable style={styles.txid}>
                {h.txid}
              </Text>
              <Text style={styles.link}>{lx(lang, "inline.history.20", ('Im Kallubi Explorer ansehen ›'), ('View in Kallubi Explorer ›'))}</Text>
            </Tap>
          );
        })
      )}
    </SafeScroll>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { padding: 20, gap: 12, paddingBottom: 40 },
  brand: { color: colors.goldText, fontWeight: '700' },
  title: { color: colors.text, fontSize: 26, fontWeight: '800' },
  sub: { color: colors.muted },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  date: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 10, color: colors.text, padding: 10 },
  export: { marginTop: 8, borderWidth: 1, borderColor: colors.gold, borderRadius: 10, padding: 10, alignItems: 'center' },
  exportText: { color: colors.goldText, fontWeight: '700' },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius,
    padding: 16,
    gap: 6,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dir: { fontWeight: '800', fontSize: 14 },
  height: { color: colors.goldSoft, fontSize: 12, fontWeight: '700' },
  amount: { color: colors.text, fontSize: 20, fontWeight: '800', marginTop: 2 },
  txid: { color: colors.muted, fontSize: 12 },
  link: { color: colors.goldText, fontSize: 12, marginTop: 4 },
  muted: { color: colors.muted },
  err: { color: colors.danger },
  filterBtn: { flex: 1, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  filterOn: { borderColor: colors.gold, backgroundColor: 'rgba(212,160,23,0.15)' },
  filterText: { color: colors.muted, fontWeight: '600', fontSize: 13 },
  filterTextOn: { color: colors.goldText },
}));
