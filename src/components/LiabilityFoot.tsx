import { x } from '@/i18n/lang';
/** Kurze Haftungszeile wie in der Desktop-Fußzeile (Desktop 6ca014f), Wortlaut identisch EN/DE.
 *  Steht im scrollbaren Inhalt (nach dem letzten Element), also nie über der unteren Tab-Leiste oder Systemleiste; nicht antippbar. */
import { StyleSheet, Text } from 'react-native';
import { colors, themed } from '@/theme/kallubi';

export const LIABILITY_FOOT: Record<'EN' | 'DE', string> = {
  EN: 'Kallubi · no warranty · use at your own risk',
  DE: 'Kallubi · ohne Gewähr · Nutzung auf eigene Gefahr',
};

export function LiabilityFoot({ lang, testID = 'liability-foot' }: { lang: 'EN' | 'DE' | string; testID?: string }) {
  return (
    <Text style={s.foot} testID={testID} accessible accessibilityRole="text">
      {x(lang, 'liabilityFoot', LIABILITY_FOOT.EN) ?? (lang === 'DE' ? LIABILITY_FOOT.DE : LIABILITY_FOOT.EN)}
    </Text>
  );
}

const s = themed(() => StyleSheet.create({
  foot: { color: colors.dim, fontSize: 11, lineHeight: 16, textAlign: 'center', paddingTop: 4, paddingBottom: 4, paddingHorizontal: 4 },
}));
