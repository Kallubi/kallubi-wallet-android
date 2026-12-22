/** r4: Mindestlänge + Stärke-Hinweis unter Passwort-Feldern (nur bei neuen Passwörtern). */
import { StyleSheet, Text, View } from 'react-native';
import { colors, themed } from '@/theme/kallubi';
import { MIN_WALLET_PASSWORD, passwordStrength } from '@/services/passwordStrength';
import { lx, isExtraLang } from '@/i18n/lang';
import { xl } from '@/locales/langs';

export function PasswordHint({ pw, de, lang }: { pw: string; de: boolean; lang?: string }) {
  const st = passwordStrength(pw);
  const L0 = lang ?? (de ? 'DE' : 'EN');
  const labels = isExtraLang(L0) ? [0, 1, 2, 3].map((i) => xl(L0, 'pwStrength.' + i, ['Too short', 'Weak', 'OK', 'Strong'][i])) : de ? ['Zu kurz', 'Schwach', 'Okay', 'Stark'] : ['Too short', 'Weak', 'OK', 'Strong'];
  const col = st.level === 3 ? colors.ok : st.level === 2 ? colors.goldText : colors.danger;
  return (
    <View style={s.box} testID="pw-hint">
      <View style={s.bars}>{[0, 1, 2].map((i) => <View key={i} style={[s.bar, pw.length > 0 && i < st.level && { backgroundColor: col }]} />)}</View>
      <Text style={[s.txt, pw.length > 0 && { color: col }]}>{pw.length > 0 ? labels[st.level] + ' · ' : ''}{lx(lang ?? (de ? 'DE' : 'EN'), "inline.passwordhint.01", (`mindestens ${MIN_WALLET_PASSWORD} Zeichen`), (`at least ${MIN_WALLET_PASSWORD} characters`))}</Text>
      <Text style={s.tip}>{lx(lang ?? (de ? 'DE' : 'EN'), "inline.passwordhint.02", ('Tipp: ein langer Satz oder 4 zufällige Wörter. Die Sicherungsdatei ist nur so sicher wie dieses Passwort.'), ('Tip: a long sentence or 4 random words. The backup file is only as safe as this password.'))}</Text>
    </View>
  );
}
const s = themed(() => StyleSheet.create({
  box: { gap: 4 },
  bars: { flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line2 },
  txt: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  tip: { color: colors.muted, fontSize: 12, lineHeight: 17 },
}));
