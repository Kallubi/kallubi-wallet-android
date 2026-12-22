/**
 * UI-Fix 2.12.2026 – Auswahlmenü für die Coin beim Kaufen (statt vieler Chips, Rückmeldung: „sonst sieht die Seite zu voll aus“).
 * Ein Feld zeigt die gewählte Coin + Netz; Tippen öffnet eine durchsuchbare Liste (Beliebt / Stablecoins / Weitere).
 * Anzeige-Namen/Netze kommen fest aus der App (swapCoins.ts); welche Coins gerade gehen, bestimmt der Proxy.
 */
import { useMemo, useState } from 'react';
import { FlatList, Keyboard, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, mono, radius, themed } from '@/theme/kallubi';
import { modalCardBox, useModalPad } from '@/components/safe';
import { Btn, Tap } from '@/components/ui';
import { sw } from '@/i18n/swap';
import type { SwapCoin } from '@/services/swapCoins';
import { coinMatches } from '@/services/swap';
import { lx } from '@/i18n/lang';
export { coinMatches };

const GROUPS: SwapCoin['group'][] = ['top', 'stable', 'more'];

export function CoinPicker({ coins, value, onChange, lang, testID = 'swap-coin' }: {
  coins: SwapCoin[]; value: string; onChange: (id: string) => void; lang: string; testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const pad = useModalPad();
  const cur = coins.find((c) => c.id === value) ?? coins[0];
  const rows = useMemo(() => {
    const out: ({ k: string; head: string } | { k: string; coin: SwapCoin })[] = [];
    for (const g of GROUPS) {
      const list = coins.filter((c) => c.group === g && coinMatches(c, q));
      if (!list.length) continue;
      out.push({ k: 'h-' + g, head: sw(lang, g === 'top' ? 'swGrpTop' : g === 'stable' ? 'swGrpStable' : 'swGrpMore') });
      for (const c of list) out.push({ k: c.id, coin: c });
    }
    return out;
  }, [coins, q, lang]);
  const close = () => { Keyboard.dismiss(); setOpen(false); setQ(''); }; // Suchfeld im Dialog: Tastatur mit schliessen
  return (
    <>
      <Tap testID={testID} accessibilityRole="button" accessibilityLabel={sw(lang, 'swPick') + ': ' + (cur ? cur.sym + ', ' + cur.net : '')}
        onPress={() => { Keyboard.dismiss(); setOpen(true); }} style={({ pressed }) => [st.field, pressed && { opacity: 0.85 }]}>
        <View pointerEvents="none" style={st.fieldInner}>
          <Text style={st.sym}>{cur?.sym ?? '—'}</Text>
          <View style={{ flex: 1 }}>
            <Text style={st.name} numberOfLines={1}>{cur?.name ?? ''}</Text>
            <Text style={st.net} numberOfLines={1}>{cur ? sw(lang, 'swNet', { n: cur.net }) : ''}</Text>
          </View>
          <Text style={st.chev}>▾</Text>
        </View>
      </Tap>
      <Modal visible={open} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={close}>
        <View style={[st.bg, pad]}>
          <View style={[st.card, modalCardBox]} testID={testID + '-list'}>
            <Text style={st.title}>{sw(lang, 'swPick')}</Text>
            <TextInput testID={testID + '-search'} value={q} onChangeText={setQ} placeholder={sw(lang, 'swSearch')} placeholderTextColor={colors.dim}
              autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no" style={st.search} />
            <FlatList
              data={rows}
              keyExtractor={(r) => r.k}
              keyboardShouldPersistTaps="handled"
              style={{ flexGrow: 0, flexShrink: 1 }}
              ListEmptyComponent={<Text style={st.empty}>{sw(lang, 'swNoHit')}</Text>}
              renderItem={({ item }) => 'head' in item ? (
                <Text style={st.head}>{item.head}</Text>
              ) : (
                <Tap testID={testID + '-' + item.coin.id} accessibilityRole="button" accessibilityState={{ selected: item.coin.id === value }}
                  onPress={() => { onChange(item.coin.id); close(); }}
                  style={({ pressed }) => [st.row, item.coin.id === value && st.rowOn, pressed && { opacity: 0.8 }]}>
                  <View pointerEvents="none" style={st.fieldInner}>
                    <Text style={[st.sym, { minWidth: 58 }]}>{item.coin.sym}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={st.name} numberOfLines={1}>{item.coin.name}</Text>
                      <Text style={st.net} numberOfLines={1}>{item.coin.net}{item.coin.memo ? ' · Memo' : ''}</Text>
                    </View>
                    {item.coin.id === value ? <Text style={st.tick}>✓</Text> : null}
                  </View>
                </Tap>
              )}
            />
            <Btn kind="ghost" title={lx(lang, "inline.coinpicker.01", ('Schließen'), ('Close'))} onPress={close} testID={testID + '-close'} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const st = themed(() => StyleSheet.create({
  field: { minHeight: 56, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.input, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center' },
  fieldInner: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch' },
  sym: { color: colors.goldText, fontWeight: '800', fontSize: 16, fontFamily: mono },
  name: { color: colors.text, fontWeight: '700', fontSize: 14 },
  net: { color: colors.muted, fontSize: 12 },
  chev: { color: colors.goldText, fontSize: 18, fontWeight: '800' },
  bg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center' },
  card: { backgroundColor: colors.panel, borderRadius: radius, borderWidth: 1, borderColor: colors.cardBorder, padding: 16, gap: 10 },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  search: { backgroundColor: colors.input, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 12, color: colors.text, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  head: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginTop: 10, marginBottom: 4 },
  row: { minHeight: 52, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, justifyContent: 'center' },
  rowOn: { backgroundColor: colors.goldTint },
  tick: { color: colors.gold, fontWeight: '900', fontSize: 16 },
  empty: { color: colors.muted, paddingVertical: 12 },
}));
