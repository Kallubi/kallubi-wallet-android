/**
 * r2: Seed-Sicherung für NEUE Wallets (wie Desktop r3/r4):
 * Warnung → Wörter (verborgen bis Tippen, nicht markierbar) → Häkchen → Kontrolle mit 3 Wörtern.
 * Die Wallet wird erst nach bestandener Kontrolle gespeichert (onConfirmed).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { Btn, Card, Check, Field, Header, Notice, Screen, ui } from './ui';
import { colors, mono, themed } from '@/theme/kallubi';
import { translate } from '@/i18n';
import { checkQuiz, pickQuizPositions } from '@/services/seedQuiz';
import { SEED_AUTO_HIDE_MS } from '@/config/wallet';
import { errText } from '@/i18n/errors';
import { r4 } from '@/i18n/r4';
import { Tap } from '@/components/Tap';
import { lx } from '@/i18n/lang';

export function SeedWords({ words, testID }: { words: string[]; testID?: string }) {
  return (
    <View style={st.grid} testID={testID}>
      {words.map((w, i) => (
        <View key={i} style={st.cell}>
          <Text style={st.num}>{i + 1}</Text>
          <Text style={st.word} selectable={false}>{w}</Text>
        </View>
      ))}
    </View>
  );
}

export default function SeedBackup({
  lang, mnemonic, passphrase, onBack, onConfirmed, onLater,
}: {
  lang: string; mnemonic: string; passphrase: string; onBack: () => void; onConfirmed: () => Promise<void>;
  /** r4: Wallet jetzt speichern, Sicherung später (Erinnerung bleibt, bis das Quiz bestanden ist) */
  onLater?: () => Promise<void>;
}) {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);
  const words = useMemo(() => mnemonic.trim().split(/\s+/), [mnemonic]);
  const [step, setStep] = useState<'show' | 'quiz'>('show');
  const [visible, setVisible] = useState(false);
  const [written, setWritten] = useState(false);
  const [positions, setPositions] = useState<number[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const quizRefs = useRef<(TextInput | null)[]>([]);

  // Wörter nach 60 s automatisch wieder verbergen
  useEffect(() => {
    if (!visible) return;
    const tm = setTimeout(() => setVisible(false), SEED_AUTO_HIDE_MS);
    return () => clearTimeout(tm);
  }, [visible]);

  const toQuiz = () => {
    const p = pickQuizPositions(words.length, 3);
    setPositions(p);
    setAnswers(Object.fromEntries(p.map((i) => [i, ''])));
    setErr(null);
    setVisible(false);
    setStep('quiz');
  };

  const submitQuiz = async () => {
    Keyboard.dismiss(); // Kontrolle abgeschickt: Tastatur zu (Ergebnis/Fehlertext sichtbar, kein Offenbleiben nach dem Speichern)
    if (busy || positions.some((i) => !(answers[i] ?? '').trim())) return;
    const wrong = checkQuiz(mnemonic, answers);
    if (wrong.length) {
      setErr(t('quizWrong', { list: wrong.map((i) => i + 1).join(', ') }));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await onConfirmed();
    } catch (e) {
      setErr(errText(lang, e));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'quiz') {
    return (
      <Screen testID="seed-quiz">
        <Header kicker={t('quizKicker')} title={t('quizTitle')} sub={t('quizSub')} />
        <Card>
          {positions.map((i, idx) => (
            <Field
              key={i}
              ref={(el: TextInput | null) => { quizRefs.current[idx] = el; }}
              // UI-Fix 2.12. (Geräte-Fund 1): Eingabe/„Weiter“ der Tastatur springt ins nächste Wort, beim letzten Wort wird geprüft
              returnKeyType={idx < positions.length - 1 ? 'next' : 'done'}
              submitBehavior={idx < positions.length - 1 ? 'submit' : 'blurAndSubmit'}
              onSubmitEditing={() => { if (idx < positions.length - 1) quizRefs.current[idx + 1]?.focus(); else submitQuiz(); }}
              testID={'quiz-' + (i + 1)}
              label={t('quizWord', { n: i + 1 })}
              value={answers[i] ?? ''}
              onChangeText={(v) => setAnswers((a) => ({ ...a, [i]: v }))}
              autoComplete="off"
              importantForAutofill="no"
              keyboardType="visible-password"
            />
          ))}
          {err ? <Text style={ui.err}>{err}</Text> : null}
          <Btn
            testID="quiz-save"
            title={t('quizSave')}
            busy={busy}
            disabled={positions.some((i) => !(answers[i] ?? '').trim())}
            onPress={submitQuiz}
          />
          <Btn kind="link" title={t('quizBack')} onPress={() => { Keyboard.dismiss(); setStep('show'); setWritten(false); setErr(null); }} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen testID="seed-backup">
      <Header kicker={t('seedKicker')} title={t('seedTitle')} />
      <Notice kind="danger" title={'⚠ ' + t('seedWarnTitle')} testID="seed-warning">
        <View style={{ gap: 6 }}>
          {(['seedWarn1', 'seedWarn2', 'seedWarn3', 'seedWarn4'] as const).map((k) => (
            <Text key={k} style={st.bullet}>• {t(k)}</Text>
          ))}
        </View>
      </Notice>
      <Card>
        {visible ? (
          <>
            <SeedWords words={words} testID="seed-words" />
            {passphrase ? (
              <View style={{ gap: 4 }}>
                <Text style={ui.hint}>{t('seedPassphrase')}</Text>
                <Text style={st.pp} selectable={false} testID="seed-passphrase">{passphrase}</Text>
              </View>
            ) : null}
            <Btn kind="ghost" small title={t('seedHide')} onPress={() => setVisible(false)} />
          </>
        ) : (
          <Tap style={st.hidden} onPress={() => setVisible(true)} testID="seed-reveal">
            <Text style={st.eye}>👁</Text>
            <Text style={st.hiddenTitle}>{t('seedReveal')}</Text>
            <Text style={[ui.hint, { textAlign: 'center' }]}>{t('seedHiddenHint')}</Text>
          </Tap>
        )}
      </Card>
      <Check testID="seed-written" label={t('seedWritten')} value={written} onChange={setWritten} />
      <Btn testID="seed-to-quiz" title={t('seedToQuiz')} disabled={!written} onPress={toQuiz} />
      {onLater ? (
        <>
          <Btn testID="seed-later" kind="ghost" busy={busy} title={r4(lang, 'bkLater')}
            onPress={async () => { setBusy(true); try { await onLater(); } catch (e) { setErr(errText(lang, e)); } finally { setBusy(false); } }} />
          {err ? <Text style={ui.err}>{err}</Text> : null}
        </>
      ) : null}
      <Btn kind="link" title={lx(lang, "inline.seedbackup.01", ('← Zurück (nichts wird gespeichert)'), ('← Back (nothing is saved)'))} onPress={() => { Keyboard.dismiss(); onBack(); }} />
    </Screen>
  );
}

const st = themed(() => StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  cell: { width: '48.5%', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card2, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 10 },
  num: { color: colors.dim, fontSize: 12, width: 20, textAlign: 'right', fontFamily: mono },
  word: { color: colors.text, fontSize: 15, fontWeight: '700', fontFamily: mono },
  pp: { color: colors.goldText, fontFamily: mono, fontSize: 15 },
  hidden: { alignItems: 'center', gap: 8, paddingVertical: 28, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line2, borderRadius: 12, backgroundColor: colors.card2 },
  eye: { fontSize: 28 },
  hiddenTitle: { color: colors.goldText, fontWeight: '800', fontSize: 16 },
  bullet: { color: colors.text, fontSize: 13, lineHeight: 19 },
}));
