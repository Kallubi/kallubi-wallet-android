/**
 * r2: gemeinsame Bausteine im "Clean Dark"-Look (wie Desktop r4).
 */
import React from 'react';
import {
  ActivityIndicator, Pressable, StyleProp, StyleSheet, Switch, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { colors, mono, radius, themed } from '@/theme/kallubi';
import { SafeScroll, useKbAnchor } from './safe';
import { noteActivity } from '@/services/activity';
import { guardedPress } from './pressGuard';
export { ModalBackdrop, SafeScroll, contentCol, useSafePad } from './safe';
export { Tap } from './Tap';
import { TAP_PRESSED } from './Tap';

export function Screen({ children, testID, onRefresh, refreshing, kbBar }: { children: React.ReactNode; testID?: string; onRefresh?: () => void; refreshing?: boolean; kbBar?: React.ReactNode }) {
  // UI-Fix 2.12.: sichere Ränder (Status-/Navigationsleiste, Aussparung, Querformat) + mittige Spalte auf Tablets
  return (
    <SafeScroll wrapStyle={s.wrap} testID={testID} onRefresh={onRefresh} refreshing={refreshing} kbBar={kbBar}>
      {children}
    </SafeScroll>
  );
}

export function Header({ kicker, title, sub }: { kicker?: string; title: string; sub?: string }) {
  return (
    <View style={{ gap: 4, marginBottom: 2 }}>
      {kicker ? <Text style={s.kicker}>{kicker}</Text> : null}
      <Text style={s.title}>{title}</Text>
      {sub ? <Text style={s.sub}>{sub}</Text> : null}
    </View>
  );
}

export function Card({ children, style, testID }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  return <View style={[s.card, style]} testID={testID}>{children}</View>;
}

export function Label({ children }: { children: React.ReactNode }) {
  return <Text style={s.label}>{children}</Text>;
}

export function Btn({
  title, onPress, kind = 'gold', disabled, busy, testID, small, style,
}: {
  title: string; onPress?: () => void | Promise<unknown>; kind?: 'gold' | 'ghost' | 'danger' | 'link'; disabled?: boolean; busy?: boolean;
  testID?: string; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  // R3 (Punkt 9): gibt onPress ein Promise zurück, zeigt der Knopf sofort den Ladekreis und nimmt keinen zweiten Tipp an, bis die Arbeit fertig ist
  const [autoBusy, setAutoBusy] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; }, []);
  const lock = React.useRef(false); // Prüfer A2: greift sofort, nicht erst nach dem Neuzeichnen
  const press = onPress ? guardedPress(lock, onPress, setAutoBusy, alive) : undefined;
  busy = busy || autoBusy;
  // R3: Haupt-Knöpfe bleiben bei offener Tastatur sichtbar (siehe safe.tsx useKbAnchor)
  const kbAnchor = useKbAnchor(kind === 'gold' || kind === 'danger');
  const box = kind === 'gold' ? s.gold : kind === 'danger' ? s.dangerBtn : kind === 'link' ? s.link : s.ghost;
  const txt = kind === 'gold' ? s.goldText : kind === 'danger' ? s.dangerText : kind === 'link' ? s.linkText : s.ghostText;
  return (
    <Pressable
      ref={kbAnchor}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      onPress={press}
      disabled={disabled || busy}
      hitSlop={kind === 'link' ? 8 : 4}
      style={({ pressed }) => [box, small && s.small, (disabled || busy) && { opacity: 0.45 }, pressed && !(disabled || busy) && TAP_PRESSED, style]}
      onPressIn={() => noteActivity()}
    >
      {/* UI-Fix 2.12.: Inhalt nimmt keine Berührungen an – die GANZE Fläche des Knopfs reagiert */}
      <View pointerEvents="none" style={[s.btnInner, kind === 'link' && { alignItems: 'flex-start' }]}>
        {busy ? <ActivityIndicator color={kind === 'gold' ? colors.onGold : colors.gold} /> : <Text style={[txt, kind !== 'link' && { textAlign: 'center' }]}>{title}</Text>}
      </View>
    </Pressable>
  );
}

export function Chip({ title, on, onPress, testID, compact }: { title: string; on?: boolean; onPress?: () => void; testID?: string; compact?: boolean }) {
  return (
    <Pressable testID={testID} onPress={onPress} onPressIn={() => noteActivity()} style={({ pressed }) => [s.chip, compact && s.chipCompact, on && s.chipOn, pressed && TAP_PRESSED]} accessibilityRole="button" accessibilityState={{ selected: !!on }} hitSlop={6}>
      <View pointerEvents="none"><Text style={[s.chipText, on && s.chipTextOn]}>{title}</Text></View>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label?: string; mono?: boolean; ref?: React.Ref<TextInput> }) {
  const { label, mono: m, style, onChangeText, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.dim}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="off"
        importantForAutofill="no"
        {...rest}
        onChangeText={onChangeText ? (v: string) => { noteActivity(); onChangeText(v); } : undefined}
        style={[s.input, m && { fontFamily: mono, fontSize: 13 }, style]}
      />
    </View>
  );
}

/** Roh-Text in <Text> legen – mehrere aneinandergehängte Strings wären sonst ein Array und stürzen nativ ab. */
export function noticeBody(children: React.ReactNode): React.ReactNode {
  if (typeof children === 'string' || typeof children === 'number') return <Text style={s.nText}>{children}</Text>;
  if (Array.isArray(children)) {
    const parts = children.filter((c) => c != null && c !== false && c !== true);
    if (parts.length && parts.every((c) => typeof c === 'string' || typeof c === 'number')) {
      return <Text style={s.nText}>{parts.join('')}</Text>;
    }
  }
  return children;
}

export function Notice({ kind = 'warn', title, children, testID }: { kind?: 'warn' | 'danger' | 'ok' | 'info'; title?: string; children: React.ReactNode; testID?: string }) {
  const box = kind === 'danger' ? s.nDanger : kind === 'ok' ? s.nOk : kind === 'info' ? s.nInfo : s.nWarn;
  const col = kind === 'danger' ? colors.danger : kind === 'ok' ? colors.ok : kind === 'info' ? colors.muted : colors.goldText;
  return (
    <View style={[s.notice, box]} testID={testID}>
      {title ? <Text style={[s.nTitle, { color: col }]}>{title}</Text> : null}
      {noticeBody(children)}
    </View>
  );
}

export function ToggleRow({ title, hint, value, onChange, testID }: { title: string; hint?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Pressable style={({ pressed }) => [s.toggleRow, pressed && TAP_PRESSED]} hitSlop={4} onPressIn={() => noteActivity()} onPress={() => onChange(!value)} testID={testID} accessibilityRole="switch" accessibilityState={{ checked: value }}>
      <View style={{ flex: 1, gap: 2 }} pointerEvents="none">
        <Text style={s.toggleTitle}>{title}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.goldSoft, false: colors.line2 }} thumbColor={value ? colors.gold : '#888'} />
    </Pressable>
  );
}

export function Check({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Pressable style={({ pressed }) => [s.checkRow, pressed && TAP_PRESSED]} hitSlop={6} onPressIn={() => noteActivity()} onPress={() => onChange(!value)} testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: value }}>
      {/* UI-Fix 2.12.: ganze Zeile (Kästchen UND Text, bis zum rechten Rand) ist tippbar */}
      <View pointerEvents="none" style={[s.box, value && s.boxOn]}>{value ? <Text style={s.boxTick}>✓</Text> : null}</View>
      <View pointerEvents="none" style={{ flex: 1 }}><Text style={s.checkText}>{label}</Text></View>
    </Pressable>
  );
}

export function KV({ k, v, monoV, strong }: { k: string; v: string; monoV?: boolean; strong?: boolean }) {
  return (
    <View style={s.kv}>
      <Text style={s.kvK}>{k}</Text>
      <Text style={[s.kvV, monoV && { fontFamily: mono, fontSize: 12 }, strong && { color: colors.goldText, fontWeight: '800' }]} numberOfLines={monoV && v.length > 30 ? undefined : 2}>{v}</Text>
    </View>
  );
}

export const ui = themed(() => StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  err: { color: colors.danger, fontWeight: '700', lineHeight: 19 },
  ok: { color: colors.ok, fontWeight: '700' },
  mono: { fontFamily: mono, color: colors.text, fontSize: 13 },
}));

const s = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { padding: 18, gap: 14, paddingBottom: 40 },
  btnInner: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  kicker: { color: colors.goldSoft, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  sub: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius, padding: 16, gap: 12 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
  input: {
    backgroundColor: colors.input, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 12,
    color: colors.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15,
  },
  gold: { backgroundColor: colors.gold, borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', minHeight: 50 },
  goldText: { color: colors.onGold, fontWeight: '800', fontSize: 15 },
  ghost: { borderWidth: 1, borderColor: colors.line2, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card2, minHeight: 48 },
  ghostText: { color: colors.text, fontWeight: '700', fontSize: 14 },
  dangerBtn: { borderWidth: 1, borderColor: colors.dangerBorder, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14, alignItems: 'center', backgroundColor: colors.dangerBg },
  dangerText: { color: colors.danger, fontWeight: '800' },
  link: { paddingVertical: 8, alignItems: 'flex-start', alignSelf: 'flex-start', paddingRight: 8, minHeight: 40, justifyContent: 'center' },
  linkText: { color: colors.goldText, fontWeight: '700' },
  small: { minHeight: 38, paddingVertical: 8, paddingHorizontal: 12 },
  chip: { minHeight: 36, justifyContent: 'center', borderWidth: 1, borderColor: colors.line2, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.card2 },
  chipCompact: { paddingHorizontal: 8 },
  chipOn: { borderColor: colors.gold, backgroundColor: colors.goldTint },
  chipText: { color: colors.muted, fontWeight: '700', fontSize: 13 },
  chipTextOn: { color: colors.goldText },
  notice: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  nWarn: { backgroundColor: colors.warnBg, borderColor: colors.warnBorder },
  nDanger: { backgroundColor: colors.dangerBg, borderColor: colors.dangerBorder },
  nOk: { backgroundColor: colors.okBg, borderColor: 'rgba(52,211,153,0.4)' },
  nInfo: { backgroundColor: colors.card2, borderColor: colors.cardBorder },
  nTitle: { fontWeight: '800', fontSize: 14 },
  nText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  toggleTitle: { color: colors.text, fontWeight: '700', fontSize: 15 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  checkRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', alignSelf: 'stretch', paddingVertical: 8, minHeight: 44 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.line2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: colors.gold, borderColor: colors.gold },
  boxTick: { color: colors.onGold, fontWeight: '900', fontSize: 14, lineHeight: 16 },
  checkText: { color: colors.text, lineHeight: 20, fontSize: 14 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.cardBorder },
  kvK: { color: colors.muted, fontSize: 13 },
  kvV: { color: colors.text, fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
}));
