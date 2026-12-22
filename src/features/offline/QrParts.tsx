import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { withSystemDialog } from '@/services/appLock';
import { colors, themed } from '@/theme/kallubi';
import { Chip, ui } from '@/components/ui';
import { FrameAssembler, KsError } from '@/vendor/kallubi-offline/kallubi-offline';
import { ot } from './strings';

type Lang = string; // i18n-105

/** Animierter Mehrteil-QR: zeigt die Teile der Reihe nach, mit Fortschrittsbalken. Weiß auf Schwarz, hoher Kontrast (Kamera des alten Handys). */
export function AnimatedQr({ frames, lang, size = 280, intervalMs = 700 }: { frames: string[]; lang: Lang; size?: number; intervalMs?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (frames.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % frames.length), intervalMs);
    return () => clearInterval(t);
  }, [frames, intervalMs]);
  // Wechselt der Inhalt (neue Anfrage), setzt der Aufrufer per key neu an; der Index bleibt immer im gültigen Bereich
  const value = frames[Math.min(i, frames.length - 1)] ?? ' ';
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <View style={st.qrBox} testID="offline-qr">
        <QRCode value={value} size={size} ecl="L" quietZone={8} backgroundColor="#ffffff" color="#000000" />
      </View>
      {frames.length > 1 ? (
        <>
          <View style={st.progress}>{frames.map((_, k) => <View key={k} style={[st.seg, k <= i && st.segOn]} />)}</View>
          <Text style={ui.hint} testID="offline-qr-label">{ot(lang, 'qrPart', { a: i + 1, b: frames.length })}</Text>
        </>
      ) : null}
    </View>
  );
}

/**
 * Kamera, die einen (animierten) Mehrteil-QR einsammelt. Jedes Teil wird streng geprüft (Prüfsumme, Sitzung, Größe);
 * ein fremdes Teil startet neu, ein verlesenes Teil wird einfach ignoriert. Ruft onMessage GENAU EINMAL mit den fertigen Bytes.
 */
export function MultiScan({ lang, onMessage, onError }: { lang: Lang; onMessage: (bytes: Uint8Array) => void; onError?: (text: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const asm = useRef(new FrameAssembler());
  const done = useRef(false);
  const [prog, setProg] = useState<{ a: number; b: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  const last = useRef('');

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) withSystemDialog('camera-permission', () => requestPermission()).catch(() => undefined); // 1.0.4: sperrt nicht
  }, [permission, requestPermission]);

  const onCode = ({ data }: { data: string }) => {
    if (done.current || typeof data !== 'string' || data === last.current) return;
    last.current = data;
    try {
      let s;
      try {
        s = asm.current.add(data);
      } catch (e) {
        if (e instanceof KsError && e.code === 'WRONG_SESSION') {
          asm.current.reset();
          setNote(ot(lang, 'e_WRONG_SESSION'));
          s = asm.current.add(data);
        } else throw e;
      }
      setProg({ a: s.received, b: s.total });
      if (s.complete) {
        done.current = true;
        onMessage(asm.current.message());
      }
    } catch (e) {
      const code = e instanceof KsError ? e.code : '';
      if (code === 'BAD_CHECKSUM') setNote(ot(lang, 'e_BAD_CHECKSUM'));
      else if (code === 'BAD_QR' || code === 'BAD_VERSION' || code === 'BAD_BASE45') setNote(ot(lang, 'e_BAD_QR'));
      else {
        setNote(ot(lang, 'e_BAD_QR'));
        onError?.(ot(lang, 'e_BAD_QR'));
      }
    }
  };

  if (!permission?.granted) {
    return <Text style={ui.err} testID="offline-cam-perm">{ot(lang, 'cameraNeeded')}</Text>;
  }
  return (
    <View style={{ gap: 10 }}>
      <View style={st.camera}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          zoom={zoom}
          autofocus="on"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={onCode}
        />
      </View>
      <Text style={[ui.hint, { textAlign: 'center' }]}>{ot(lang, 'scanHint')}</Text>
      <Text style={[st.prog, { textAlign: 'center' }]} testID="offline-scan-progress">{prog ? ot(lang, 'scanPart', prog) : ot(lang, 'scanWaiting')}</Text>
      {note ? <Text style={[ui.err, { textAlign: 'center' }]}>{note}</Text> : null}
      <View style={[ui.wrapRow, { justifyContent: 'center' }]}>
        {[0, 0.2, 0.4, 0.6].map((z) => (
          <Chip key={z} on={zoom === z} onPress={() => setZoom(z)} title={z === 0 ? '1×' : z === 0.2 ? '1.5×' : z === 0.4 ? '2×' : '3×'} />
        ))}
      </View>
    </View>
  );
}

const st = themed(() => StyleSheet.create({
  qrBox: { backgroundColor: '#ffffff', padding: 6, borderRadius: 14 },
  progress: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'center', maxWidth: 300 },
  seg: { width: 14, height: 5, borderRadius: 3, backgroundColor: colors.line2 },
  segOn: { backgroundColor: colors.gold },
  camera: { height: 320, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000', borderWidth: 1, borderColor: colors.line2 },
  prog: { color: colors.goldText, fontWeight: '800', fontSize: 14 },
}));
