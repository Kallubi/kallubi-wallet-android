/**
 * R3 (Karl-OK 3.12.): Punkte 6, 7, 8, 9, 10, 11, 12 – Nachkommastellen beim Tippen, Rückerstattungs-Hinweis,
 * eigene Meldung bei BSV-Adresse, Wert der BSV-Seite auch in USD, Titel nach dem Quiz, Knopf-Feedback.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { limitAmountInput, maxDecimals, parseAmountInput } from '../src/services/amountInput';
import { refundInfo, looksLikeBsvAddress, checkAddress, COINS } from '../src/services/swap';
import { swapValueText, type Prices } from '../src/services/fiat';
import { deriveAddress } from '../src/services/wallet';

const root = path.join(__dirname, '..');
const R = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

test('Punkt 10: limitAmountInput – BSV 8, USD/EUR 2, sats ganz; Einfügen, Komma/Punkt, mehrere Trenner, Leerzeichen, führende Nullen', () => {
  assert.equal(maxDecimals('bsv'), 8); assert.equal(maxDecimals('usd'), 2); assert.equal(maxDecimals('eur'), 2); assert.equal(maxDecimals('sats'), 0);
  const L = limitAmountInput;
  assert.equal(L('0.123456789', 8), '0.12345678');
  assert.equal(L('0,000000001', 8, '0,00000000'), '0,00000000');
  assert.equal(L('12,345', 2, '12,34'), '12,34');
  assert.equal(L('1 000,50', 2), '1000,50');
  assert.equal(L('1\u00a0000\u202f5', 0), '10005');
  assert.equal(L('0007', 8), '7');
  assert.equal(L(',5', 8), '0,5');
  assert.equal(L('1,2,', 8, '1,2'), '1,2');
  assert.equal(L('1.234,56', 2), '1.234,56');
  assert.equal(L('12.', 0, '12'), '12');
  assert.equal(L('12.5', 0), '12.5');
  assert.equal(L('0,5', 8, '', true), '0.5');
  for (let i = 0; i < 3000; i++) {
    const chars = '0123456789., \u00a0'; let s = '';
    for (let k = 0; k < 1 + (i % 14); k++) s += chars[Math.floor(Math.random() * chars.length)];
    for (const max of [0, 2, 8]) {
      const v = L(s, max);
      assert.ok(!/\s/.test(v));
      if ((v.match(/[.,]/g) ?? []).length === 1 && max > 0) assert.ok(v.split(/[.,]/)[1].length <= max, s + ' → ' + v);
    }
  }
  // Desktop und Android identisch
  const KH = require('../../desktop/ui-helpers.js');
  for (const [raw, max, prev, dot] of [['0.123456789', 8, '', false], ['1.234,56', 2, '', false], ['12.', 0, '12', false], [',5', 8, '', true], ['1,2,', 8, '1,2', false], ['007,10', 2, '', false]] as const) {
    assert.equal(KH.limitAmountInput(raw, max, prev, dot), L(raw, max, prev, dot), raw);
  }
});

test('Punkt 10: alle Betragsfelder nutzen die Begrenzung (Senden, Empfänger, Tresor, Ziel, Aufstocken, Tausch, Zahlungsanfrage, Offline)', () => {
  assert.ok((R('src/app/(tabs)/send.tsx').match(/limitAmountInput\(/g) ?? []).length >= 2);
  assert.ok((R('src/app/(tabs)/timelock.tsx').match(/limitAmountInput\(/g) ?? []).length >= 3);
  assert.match(R('src/features/swap/SwapScreen.tsx'), /limitAmountInput\(/);
  assert.match(R('src/app/(tabs)/receive.tsx'), /limitAmountInput\(/);
  assert.match(R('src/features/offline/OfflineScreen.tsx'), /limitAmountInput\(/);
  void parseAmountInput;
});

test('Punkt 11: Rückerstattungs-Hinweis mit Netz und Präfix; BSV-Adresse erkannt; Prüfung nicht gelockert', () => {
  const usdt = Object.keys(COINS).find((c) => c.startsWith('usdt'));
  const eth = refundInfo('eth');
  assert.ok(eth && eth.prefixes.includes('0x'));
  assert.ok(!/\(.*\(/.test(eth!.net), 'keine Klammer in der Klammer');
  const btc = refundInfo('btc'); assert.deepEqual(btc?.prefixes, ['bc1', '1', '3']);
  assert.equal(refundInfo('nicht-da'), null);
  if (usdt) assert.ok(refundInfo(usdt)?.prefixes.length);
  const addr = deriveAddress('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', undefined, '', 'main' as never);
  const taddr = deriveAddress('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', undefined, '', 'test' as never);
  assert.equal(looksLikeBsvAddress(taddr), true);
  assert.equal(looksLikeBsvAddress(addr.slice(0, -1) + (addr.endsWith('a') ? 'b' : 'a')), false, 'falsche Prüfsumme');
  assert.equal(looksLikeBsvAddress(addr), true);
  assert.equal(looksLikeBsvAddress('0x52908400098527886E0F7030069857D2E4169EE7'), false);
  assert.equal(looksLikeBsvAddress(''), false);
  assert.equal(checkAddress(addr, 'eth'), false);
  const sw = R('src/i18n/swap.ts');
  assert.match(sw, /swErrIsBsv: 'This is a BSV address\. Here you need your \{c\} address\.'/);
  assert.match(sw, /swRefundHint: 'Your own \{c\} address \(\{n\}\{x\}\) that you send from\. Not your BSV address\.'/);
  assert.match(sw, /swErrIsBsv: 'Das ist eine BSV-Adresse\. Hier brauchst du deine \{c\}-Adresse\.'/);
  const scr = R('src/features/swap/SwapScreen.tsx');
  assert.match(scr, /testID="swap-refund-hint"/);
  assert.match(scr, /const pr = refundProblem\(refund, coin, mine\);/); // Karl-OK B2: Live-Hinweis über refundProblem (enthält die BSV-Erkennung)
  assert.match(R('src/services/swap.ts'), /if \(!checkAddress\(a, coin\) && looksLikeBsvAddress\(a\)\) return 'bsv';/);
});

test('Punkt 12: Wert der BSV-Seite immer auch in USD', () => {
  const p: Prices = { USD: 50, EUR: 43.5, at: Date.now(), source: 'coingecko' };
  const de = swapValueText(20_000_000, p, 'EUR' as never, 'DE')!;
  assert.match(de, /^≈ /); assert.match(de, /10,00/); assert.match(de, /\$/); assert.match(de, /8,70/); assert.match(de, /€/);
  const usdOnly = swapValueText(20_000_000, p, 'USD' as never, 'EN')!;
  assert.ok(!/€/.test(usdOnly) && /10\.00/.test(usdOnly));
  assert.equal(swapValueText(1000, null, 'EUR' as never, 'DE'), null);
  assert.match(R('src/features/swap/SwapScreen.tsx'), /swapValueText\(Math\.round\(bsvAmt \* 1e8\)/);
});

test('Punkt 6/7/8/9: Quiz-Titel, Scrollen bei Tastatur, Umbruch „Wiederherstellen“, sofortiger gedrückter Zustand', () => {
  const r4 = R('src/i18n/r4.ts');
  assert.match(r4, /bkDoneTitle: 'Sicherung erledigt'/); assert.match(r4, /bkDoneTitle: 'Backup done'/);
  const idx = R('src/app/index.tsx');
  assert.match(idx, /scrollFormEnd/);
  assert.ok((idx.match(/numberOfLines=\{2\} adjustsFontSizeToFit/g) ?? []).length >= 2);
  const tap = R('src/components/Tap.tsx');
  assert.match(tap, /opacity: 0\.6/); assert.match(tap, /noteActivity/);
  // keine nackten Pressable mehr in den Bildschirmen
  for (const f of ['src/app/index.tsx', 'src/app/(tabs)/more.tsx', 'src/app/(tabs)/send.tsx', 'src/features/swap/SwapScreen.tsx']) assert.doesNotMatch(R(f), /<Pressable[\s>]/, f);
});

test('Punkt 9: Btn zeigt bei async onPress sofort den Ladekreis und sperrt Doppel-Tipps', () => {
  const ui = R('src/components/ui.tsx');
  assert.match(ui, /onPress\?: \(\) => void \| Promise<unknown>/);
  assert.match(ui, /guardedPress\(lock, onPress, setAutoBusy, alive\)/); assert.match(R('src/components/pressGuard.ts'), /setBusy\(true\)/); // Prüfer A2
  assert.match(ui, /busy = busy \|\| autoBusy/);
  assert.match(ui, /disabled=\{disabled \|\| busy\}/);
  assert.match(ui, /onPressIn=\{\(\) => noteActivity\(\)\}/);
});

test('Zusatz (Knöpfe bei offener Tastatur): Hinweis-Banner liegen über dem Inhalt (kein Layout-Sprung), alle Scroll-Flächen nehmen Tipps bei offener Tastatur an', () => {
  const lay = R('src/app/(tabs)/_layout.tsx');
  const ov = lay.indexOf('style={styles.overlay}');
  assert.ok(ov > 0 && lay.indexOf('testID="net-offline"') > ov && lay.indexOf('<UpdateBanner') > ov, 'Banner im Overlay');
  assert.match(lay, /overlay: \{ position: 'absolute', top: 0, left: 0, right: 0/);
  assert.ok(lay.indexOf('<Slot />') < ov, 'Inhalt vor dem Overlay, Banner schiebt ihn nicht');
  // jede ScrollView/FlatList mit Tipp-Zielen: keyboardShouldPersistTaps="handled" (Screen setzt es als Standard)
  const files = ['src/components/safe.tsx', 'src/app/(tabs)/send.tsx', 'src/features/swap/CoinPicker.tsx'];
  for (const f of files) {
    const s = R(f);
    const opens = (s.match(/<(ScrollView|FlatList)\s+(?!\|)/g) || []).length;
    const handled = (s.match(/keyboardShouldPersistTaps(=\{keyboardShouldPersistTaps\}|="handled")/g) || []).length;
    assert.ok(opens > 0 && handled >= opens, f + ': ' + handled + '/' + opens);
  }
  assert.match(R('src/components/safe.tsx'), /keyboardShouldPersistTaps = 'handled'/);
});

test('Zusatz (Karl): Haupt-Knopf bei offener Tastatur in JEDEM Feld sichtbar – Rechnung kbLiftFor + Anmeldung der Knöpfe', async () => {
  const { kbLiftFor } = await import('../src/components/kbLift');
  // Feld oben (y 300), Knopf weit darunter (y 900–950), Tastatur ab 700, sichtbarer Bereich ab 80
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 900, h: 50 }], 700, 80), 212); // 950+12-700 = 262, Platz bis Feld 300-88 = 212 → Feld bleibt sichtbar
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 500, h: 50 }], 700, 80), 0); // Knopf schon sichtbar
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 100, h: 50 }, { y: 800, h: 50 }, { y: 1200, h: 50 }], 700, 80), 162); // nächster Knopf UNTER dem Feld
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 100, h: 50 }], 700, 80), 0); // nur Knöpfe darüber → nichts
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 900, h: 50 }], 0, 80), 0); // keine Tastatur
  const ui = R('src/components/ui.tsx'); const idx = R('src/app/index.tsx'); const safe = R('src/components/safe.tsx');
  assert.match(ui, /useKbAnchor\(kind === 'gold' \|\| kind === 'danger'\)/); assert.match(ui, /ref=\{kbAnchor\}/);
  for (const a of ['aUnlock', 'aCreate', 'aImport']) assert.match(idx, new RegExp('ref=\\{' + a + '\\}'));
  assert.match(safe, /KbAnchorCtx\.Provider/); assert.match(safe, /keyboardDidShow/);
  // Nachtest: Feldwechsel bei offener Tastatur (kein neues keyboardDidShow) hebt ebenfalls; Tastatur zu → Beobachtung endet
  // Nachtest abends: Startseite ruft useKbAnchor AUSSERHALB der SafeScroll auf → Knöpfe direkt übergeben (sonst nie angemeldet)
  assert.match(idx, /kbAnchors=\{\[aUnlock, aCreate, aImport\]\}/); assert.match(safe, /kbAnchorsRef\.current \?\? \[\]/); assert.match(safe, /setTimeout\(run, 2500\)/);
  assert.match(safe, /cur !== lastInput/); assert.match(safe, /keyboardDidHide[\s\S]*clearInterval\(poll\)/);
});

test('Karl-OK 21:39: ChangeNOW-Hinweis (Hashrate) – Wortlaut DE/EN genau, unter dem Betrag bei Ziel BSV, im Status-Fenster, nicht wegklickbar', async () => {
  const { sw } = await import('../src/i18n/swap');
  assert.equal(sw('EN', 'swHashNote' as any), 'Please note: due to the low network hash rate, the exchange process might take up to 2 days. Around 250 confirmations are necessary for the deposit to be fully completed. Thank you for understanding.');
  assert.equal(sw('DE', 'swHashNote' as any), 'Bitte beachte: Wegen der niedrigen Netzwerk-Hashrate kann der Tausch bis zu 2 Tage dauern. Für den vollständigen Abschluss der Einzahlung sind etwa 250 Bestätigungen nötig. Danke für dein Verständnis.');
  assert.equal(sw('DE', 'swHashSrc' as any), 'Quelle: ChangeNOW'); assert.equal(sw('EN', 'swHashSrc' as any), 'Source: ChangeNOW');
  const s = R('src/features/swap/SwapScreen.tsx');
  assert.match(s, /testID="swap-amount"[\s\S]{0,800}\{dir !== 'out' \? <HashNote L=\{L\} testID="swap-hash-note" \/> : null\}/);
  assert.match(s, /active\.to === 'bsv' \? <HashNote L=\{L\} testID="swap-hash-note-active" \/>/);
  const comp = s.slice(s.indexOf('function HashNote'), s.indexOf('export default function SwapScreen'));
  assert.match(comp, /information-circle-outline/); assert.doesNotMatch(comp, /onPress|Check|Tap/);
  assert.match(s, /hashNote: \{ borderWidth: 1, borderColor: colors\.gold/); assert.match(s, /swRateNote/);
  // gleich wie Desktop
  const d = fs.readFileSync(path.join(__dirname, '../../desktop/ui-r4.js'), 'utf8');
  assert.ok(d.includes(sw('DE', 'swHashNote' as any)) && d.includes(sw('EN', 'swHashNote' as any)));
});

test('Nachtest 3.12. 23:2x: Wiederherstellen – Knopf als Leiste über der Tastatur, wenn Feld und Knopf nicht zusammen ins Bild passen', async () => {
  const { kbLiftPlan, kbLiftFor } = await import('../src/components/kbLift');
  // gemessen im Emulator: Seed-Feld y=232, Knopf y=1545 (h≈96), Tastatur ab y=1002, oben frei ab ≈80
  const p = kbLiftPlan({ y: 232, h: 150 }, [{ y: 1545, h: 96 }], 1002, 80);
  assert.equal(p.covered, true); assert.equal(p.d, 144); // so weit wie möglich heben, Feld bleibt sichtbar, Rest über die Leiste
  assert.deepEqual(kbLiftPlan({ y: 300, h: 50 }, [{ y: 500, h: 50 }], 700, 80), { d: 0, covered: false });
  assert.equal(kbLiftPlan({ y: 300, h: 50 }, [{ y: 900, h: 50 }], 700, 80).covered, true);
  assert.equal(kbLiftPlan({ y: 400, h: 50 }, [{ y: 800, h: 50 }], 700, 80).covered, false); // passt nach Heben
  assert.equal(kbLiftFor({ y: 300, h: 50 }, [{ y: 900, h: 50 }], 700, 80), 212);
  const safe = R('src/components/safe.tsx'); const rs = R('src/app/restore.tsx'); const ui = R('src/components/ui.tsx');
  assert.match(safe, /if \(hasBar\.current\) setBarOn\(!!pl\.covered\)/); assert.match(safe, /keyboardDidHide', \(\) => \{ setBarOn\(false\)/);
  assert.match(safe, /barOn && kbBar \?/); assert.match(ui, /kbBar=\{kbBar\}/);
  assert.match(rs, /<Screen testID="restore" kbBar=\{step === 'input' \? <Btn testID="restore-go-kb"[^>]*disabled=\{!canGo\} onPress=\{go\}/);
});

test('Nachtest 4.12.: Feld wächst beim Tippen (Seed mehrzeilig, Erkennungszeile) → bei offener Tastatur neu messen (Knopf/Leiste)', () => {
  const safe = R('src/components/safe.tsx');
  // Höhe des fokussierten Felds und Lage des ersten Haupt-Knopfs werden beobachtet; Änderung → run() erneut
  assert.match(safe, /cur\.measureInWindow\(\(_x: number, _y: number, _w: number, h: number\)/);
  assert.match(safe, /if \(lastLay && lay !== lastLay\) timers\.push\(setTimeout\(run, 120\)\)/);
  // zurückgesetzt bei Feldwechsel und beim Schließen der Tastatur; läuft nur, solange die Tastatur offen ist (poll wird dort beendet)
  assert.match(safe, /lastInput = cur; lastLay = '';/);
  assert.match(safe, /keyboardDidHide', \(\) => \{ setBarOn\(false\); kbTop = -1; lastInput = null; lastLay = '';[^}]*clearInterval\(poll\)/);
  // Konvergenz: nach dem Heben liegt das Feld oben (room≈0) → kein weiteres Scrollen, nur noch Leiste
  return import('../src/components/kbLift').then(({ kbLiftPlan }) => {
    const grown = kbLiftPlan({ y: 88, h: 420 }, [{ y: 1100, h: 96 }], 1002, 80);
    assert.equal(grown.d, 0); assert.equal(grown.covered, true);
  });
});

test('Nachtest 4.12.: Senden und Tausch – gleiche Knopfleiste über der Tastatur; Leiste aus, sobald der normale Knopf wieder sichtbar ist', () => {
  const safe = R('src/components/safe.tsx');
  const send = R('src/app/(tabs)/send.tsx');
  const swap = R('src/features/swap/SwapScreen.tsx');
  // Leiste folgt der Messung: covered true → an, covered false (normaler Knopf sichtbar) → aus
  assert.match(safe, /if \(hasBar\.current\) setBarOn\(!!pl\.covered\)/);
  assert.match(send, /<Screen testID="send" kbBar=\{<Btn testID="send-review-kb"[^>]*disabled=\{warn === 'blocked'\} onPress=\{openConfirm\}/);
  assert.match(swap, /<Screen testID="swap" kbBar=\{<Btn testID="swap-create-kb"[^>]*disabled=\{!!cfgErr \|\| !cfg \|\| inactive\} onPress=\{create\}/);
  return import('../src/components/kbLift').then(({ kbLiftPlan }) => {
    assert.equal(kbLiftPlan({ y: 400, h: 50 }, [{ y: 800, h: 50 }], 700, 80).covered, false);
    assert.equal(kbLiftPlan({ y: 300, h: 50 }, [{ y: 900, h: 50 }], 700, 80).covered, true);
  });
});
