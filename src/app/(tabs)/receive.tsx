import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { RECEIVE_CHECK_MS } from '@/config/wallet';
import { AppState, Keyboard, Platform, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { withSystemDialog } from '@/services/appLock';
import QRCode from 'react-native-qrcode-svg';
import { copyWithAutoClear } from '@/services/clipboard';
import { useWallet } from '@/context/WalletContext';
import { colors, mono, radius, themed } from '@/theme/kallubi';
import { walletNet } from '@/services/storage';
import { Btn, Card, Field, ui, Tap } from '@/components/ui';
import { useR4 } from '@/components/useR4';
import { buildPaymentUri } from '@/services/bip21';
import { bsvToSats } from '@/services/bsvAmount';
import { approxFiat } from '@/services/fiat';
import { saveBackupToFolder, saveErrorText } from '@/services/saveBackup';
import { SafeScroll } from '@/components/safe';
import { limitAmountInput } from '@/services/amountInput';
import { lx } from '@/i18n/lang';
import { amountMachine } from '@/services/amountInput';

export default function ReceiveScreen() {
  const { session, lang, prices, currency, receive, checkReceive } = useWallet();
  // 1.0.5: check the shown address right away and every 10 s while this screen is open (app in the foreground)
  useFocusEffect(
    useCallback(() => {
      checkReceive().catch(() => {});
      const t = setInterval(() => { if (AppState.currentState === 'active') checkReceive().catch(() => {}); }, RECEIVE_CHECK_MS);
      return () => clearInterval(t);
    }, [checkReceive])
  );
  const R = useR4();
  const [copied, setCopied] = useState(false);
  const [reqOpen, setReqOpen] = useState(false);
  const [reqAmt, setReqAmt] = useState('');
  const [reqLabel, setReqLabel] = useState('');
  const [reqCopied, setReqCopied] = useState(false);
  const qrRef = useRef<any>(null);
  const [qrMsg, setQrMsg] = useState<string | null>(null);
  const [qrErr, setQrErr] = useState<string | null>(null);
  if (!session) return null;
  const de = lang === 'DE';
  // 1.0.5: rotating receive address (HD wallets); fixed wallets keep their one address
  const rotating = !!(receive && receive.rotating && receive.address);
  const address = rotating ? receive!.address : session.wallet.address;
  // Zahlungsanfrage (BIP21-Stil): bitcoin:<Adresse>?amount=<BSV>&label=<Notiz>
  let reqSats: number | undefined;
  let reqErr = false;
  if (reqAmt.trim()) {
    try { reqSats = bsvToSats(amountMachine(reqAmt) ?? ''); } catch { reqErr = true; }
  }
  const reqUri = reqOpen && !reqErr && (reqSats || reqLabel.trim()) ? buildPaymentUri({ address, amountSats: reqSats, label: reqLabel.trim() || undefined }) : null;
  const qrValue = reqUri ?? address;
  // r4: QR als PNG speichern (Ordner, Android-SAF) oder teilen. Inhalt = öffentliche Adresse bzw. Zahlungsanfrage; Dateiname ohne Adresse.
  const exportQr = async (how: 'save' | 'share') => {
    Keyboard.dismiss(); // Ordner-/Teilen-Dialog ist ein System-Dialog
    setQrMsg(null); setQrErr(null);
    const name = reqUri ? 'kallubi-payment-request-qr.png' : 'kallubi-address-qr.png';
    try {
      const b64: string = await new Promise((res, rej) => { if (!qrRef.current?.toDataURL) return rej(new Error('qr')); qrRef.current.toDataURL((d: string) => res(d)); });
      if (how === 'save') {
        const r = await saveBackupToFolder(FileSystem.StorageAccessFramework as any, b64, name, FileSystem.EncodingType.Base64, 'image/png');
        setQrMsg(r.status === 'saved' ? (lx(lang, "inline.receive.01", (`Gespeichert: ${r.name}`), (`Saved: ${r.name}`))) : (lx(lang, "inline.receive.02", ('Abgebrochen – nichts gespeichert.'), ('Cancelled – nothing saved.'))));
      } else {
        const path = FileSystem.cacheDirectory + name;
        try {
          await FileSystem.writeAsStringAsync(path, b64, { encoding: FileSystem.EncodingType.Base64 });
          await withSystemDialog('share', () => Sharing.shareAsync(path, { mimeType: 'image/png', dialogTitle: 'Kallubi QR', UTI: 'public.png' }));
        } finally { await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {}); }
      }
    } catch (e) { setQrErr(how === 'save' ? saveErrorText(lang, e) : (lx(lang, "inline.more.05", ('Teilen nicht möglich.'), ('Could not share.')))); }
  };
  return (
    <SafeScroll wrapStyle={styles.wrap} testID="receive">
      <Text style={styles.title}>{lx(lang, "inline.history.10", ('Empfangen'), ('Receive'))}</Text>
      <Text style={styles.sub}>
        {walletNet(session.wallet) === 'test'
          ? (lx(lang, "inline.receive.03", ('Nur BSV-Testnet-Coins an diese Adresse (Testgeld ohne Wert)'), ('BSV testnet coins only to this address (test money, no value)')))
          : (lx(lang, "inline.receive.04", ('Nur BSV · Mainnet an diese Adresse'), ('BSV only · Mainnet to this address')))}
      </Text>

      <View style={styles.card}>
        <View style={styles.qrBox}>
          <QRCode value={qrValue} size={220} backgroundColor="#fff" color="#000" getRef={(c: any) => { qrRef.current = c; }} />
        </View>
        <Text style={styles.kicker}>{lx(lang, "inline.receive.05", ('DEINE ADRESSE'), ('YOUR ADDRESS'))}</Text>
        <Text selectable style={styles.addr} testID="rc-address">
          {address}
        </Text>
        {rotating ? (
          <Text style={styles.hint} testID="rc-rotate-hint">
            {lx(lang, "inline.receive.06", ('Neue Adresse für jede Zahlung – alte Adressen bleiben gültig.'), ('New address for each payment – old addresses stay valid.'))}
          </Text>
        ) : null}
        <Tap
          style={styles.gold}
          onPress={async () => {
            await copyWithAutoClear(address); // r2: Zwischenablage nach 60 s leeren
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
          }}
        >
          <Text style={styles.goldText}>
            {copied ? (lx(lang, "inline.receive.07", ('Kopiert ✓ (wird in 60 s geleert)'), ('Copied ✓ (cleared in 60 s)'))) : lx(lang, "inline.receive.08", ('Adresse kopieren'), ('Copy address'))}
          </Text>
        </Tap>
        {Platform.OS === 'android' ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.hint}>{lx(lang, "inline.receive.09", ('QR-Code als Bild (enthält nur die öffentliche Adresse bzw. die Zahlungsanfrage, keine Schlüssel):'), ('QR code as image (contains only the public address or payment request, no keys):'))}</Text>
            <Btn testID="rc-qr-save" kind="ghost" title={lx(lang, "inline.receive.10", ('QR in Ordner speichern'), ('Save QR to folder'))} onPress={() => exportQr('save')} />
            <Btn testID="rc-qr-share" kind="ghost" title={lx(lang, "inline.receive.11", ('QR teilen'), ('Share QR'))} onPress={() => exportQr('share')} />
            {qrMsg ? <Text style={ui.ok}>{qrMsg}</Text> : null}
            {qrErr ? <Text style={ui.err}>{qrErr}</Text> : null}
          </View>
        ) : null}
        <Text style={styles.hint}>
          {lx(lang, "inline.receive.12", ('Unbestätigte Eingänge erscheinen nach Refresh (confirmed + mempool).'), ('Unconfirmed deposits show after refresh (confirmed + mempool).'))}
        </Text>
      </View>

      <Card testID="receive-request">
        <Btn testID="rc-request-toggle" kind="ghost" title={(reqOpen ? '▲ ' : '▼ ') + R('rcRequest')} onPress={() => { Keyboard.dismiss(); setReqOpen((v) => !v); }} />
        {reqOpen ? (
          <>
            <Text style={ui.hint}>{R('rcRequestSub')}</Text>
            <Field testID="rc-amount" label={R('rcAmount')} value={reqAmt} keyboardType="decimal-pad" placeholder="0.001"
              onChangeText={(v) => setReqAmt((p) => limitAmountInput(v, 8, p, true))} />
            {reqErr ? <Text style={ui.err}>{R('rcAmtBad')}</Text> : reqSats ? <Text style={ui.hint}>{approxFiat(reqSats, prices, currency, lang) ?? ''}</Text> : null}
            <Field testID="rc-label" label={R('rcLabel')} value={reqLabel} maxLength={60} onChangeText={setReqLabel} />
            {reqUri ? (
              <>
                <Text selectable style={[ui.mono, { fontSize: 11 }]} testID="rc-uri">{reqUri}</Text>
                <Btn testID="rc-copy" title={reqCopied ? '✓' : R('rcCopyReq')} onPress={async () => { await copyWithAutoClear(reqUri); setReqCopied(true); setTimeout(() => setReqCopied(false), 2500); }} />
              </>
            ) : null}
            <Btn kind="link" title={R('rcClear')} onPress={() => { setReqAmt(''); setReqLabel(''); }} />
          </>
        ) : null}
      </Card>
    </SafeScroll>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { padding: 18, gap: 12, paddingBottom: 40 },
  brand: { color: colors.goldText, fontWeight: '700' },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  sub: { color: colors.muted, marginBottom: 4 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius,
    padding: 22,
    gap: 14,
    alignItems: 'center',
  },
  qrBox: {
    backgroundColor: '#fff',
    padding: 18,
    borderRadius: 16,
    marginVertical: 8,
  },
  qr: { width: 240, height: 240 },
  kicker: {
    color: colors.goldSoft,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    alignSelf: 'flex-start',
  },
  addr: { color: colors.text, fontSize: 14, lineHeight: 21, alignSelf: 'stretch', fontFamily: mono, textAlign: 'center' },
  gold: {
    backgroundColor: colors.gold,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  goldText: { color: colors.onGold, fontWeight: '800', fontSize: 16 },
  hint: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 4 },
}));
