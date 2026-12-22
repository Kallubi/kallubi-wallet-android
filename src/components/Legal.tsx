import { EXTRA_LANGS, LANG_NAMES } from '@/locales/langs';
/** r4 – Haftungshinweis: Text (EN/DE) + einmalige Zustimmung (Gate) + Ansicht unter Einstellungen → Rechtliches. */
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeScroll } from '@/components/safe';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWallet } from '@/context/WalletContext';
import { colors, themed } from '@/theme/kallubi';
import { Btn, Card, Check, Chip, Notice } from '@/components/ui';
import { Logo } from '@/components/Logo';
import { LEGAL, SOURCE_LICENSE, legalFor } from '@/config/legal';
import { getDisclaimerAccepted, setDisclaimerAccepted } from '@/services/settings';
import { useR4 } from '@/components/useR4';
import { lx } from '@/i18n/lang';

export function LegalText() {
  const { lang } = useWallet();
  const R = useR4();
  const d = legalFor(lang);
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.intro}>{d.intro}</Text>
      {d.points.map((p, i) => (
        <View key={i} style={s.point}>
          <Text style={s.pointT}>{i + 1}. {p.title}</Text>
          <Text style={s.pointB}>{p.body}</Text>
        </View>
      ))}
      <Text style={s.small}>{R('legalSource').replace('Apache-2.0', SOURCE_LICENSE)} · {R('legalNotAdvice')}</Text>
    </View>
  );
}

/** Vollbild-Sperre vor der ersten Nutzung (vor dem Erstellen/Wiederherstellen einer Wallet). */
export function DisclaimerGate({ children }: { children: React.ReactNode }) {
  const { lang, setLang } = useWallet();
  const [state, setState] = useState<'loading' | 'need' | 'ok'>('loading');
  const [agree, setAgree] = useState(false);
  const insets = useSafeAreaInsets();
  const [moreBelow, setMoreBelow] = useState(false);
  const onScrollInfo = useCallback((i: { y: number; viewH: number; contentH: number }) => {
    if (!i.viewH || !i.contentH) return;
    setMoreBelow(i.contentH - i.viewH - i.y > 12);
  }, []);
  useEffect(() => {
    getDisclaimerAccepted().then((a) => setState(a ? 'ok' : 'need')).catch(() => setState('need'));
  }, []);
  if (state === 'ok') return <>{children}</>;
  if (state === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  const d = legalFor(lang);
  return (
    <View style={s.gate} testID="disclaimer-gate">
      <SafeScroll wrapStyle={s.gateWrap} testID="disclaimer-scroll" onScrollInfo={onScrollInfo}>
        <View style={{ alignItems: 'center', gap: 10 }}>
          <Logo height={44} />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Chip testID="disc-lang-de" title="Deutsch" on={lang === 'DE'} onPress={() => setLang('DE')} />
            <Chip testID="disc-lang-en" title="English" on={lang === 'EN'} onPress={() => setLang('EN')} />
            {EXTRA_LANGS.map((code) => <Chip key={code} testID={'disc-lang-' + code} title={LANG_NAMES[code]} on={lang === code} onPress={() => setLang(code)} />)}
          </View>
        </View>
        <Text style={s.h}>{d.heading}</Text>
        <Card><LegalText /></Card>
        <Check testID="disc-agree" label={d.accept} value={agree} onChange={setAgree} />
        <Btn testID="disc-accept" title={lx(lang, "inline.legal.01", ('Weiter'), ('Continue'))} disabled={!agree}
          onPress={async () => { await setDisclaimerAccepted(); setState('ok'); }} />
      </SafeScroll>
      {/* 8.12. Karl-OK 11:34: Hinweis "Bitte nach unten scrollen" wie Desktop. Liegt unter dem Scrollbereich (verdeckt nichts, keine Tippflaeche),
          verschwindet, sobald das Ende erreicht ist. Keine Auswirkung auf Haken/Weiter. */}
      {moreBelow ? (
        <View pointerEvents="none" style={[s.scrollHintBar, { paddingBottom: Math.max(insets.bottom, 8), paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]} testID="disc-scroll-hint" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={s.scrollHintPill}>
            <Text style={s.scrollHintText}>{lx(lang, "inline.legal.02", ('Bitte nach unten scrollen'), ('Please scroll down'))} ↓</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  gate: { flex: 1, backgroundColor: colors.bg },
  gateWrap: { padding: 22, gap: 14, paddingTop: 28, paddingBottom: 40 },
  h: { color: colors.text, fontSize: 22, fontWeight: '800' },
  intro: { color: colors.text, fontSize: 14, lineHeight: 21 },
  point: { gap: 2 },
  pointT: { color: colors.goldText, fontWeight: '800', fontSize: 14 },
  pointB: { color: colors.text, fontSize: 13.5, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  scrollHintBar: { alignItems: 'center', paddingTop: 6, backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.cardBorder },
  scrollHintPill: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line2, backgroundColor: colors.card },
  scrollHintText: { color: colors.text, fontSize: 12.5, fontWeight: '700' },
}));
export { Notice };
