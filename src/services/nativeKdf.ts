/**
 * R3 (Karl-OK 3.12.): Schlüssel-Ableitung nativ (Android: lokales Modul „KallubiKdf“, Bouncy Castle) statt in JS.
 * Sicherheit: gleiche Parameter, gleiches Ergebnis (Differenztest). Vor der ersten Nutzung ein Selbsttest mit festen
 * Prüfwerten; passt er nicht oder fehlt das Modul, bleibt die App beim bisherigen noble-Weg (async, gleiches Ergebnis).
 */
import { requireOptionalNativeModule } from 'expo';
import { setNativeKdf, type NativeKdf } from './crypto';

type Mod = {
  // Karl-OK B5: Bytes in beide Richtungen (Uint8Array ↔ Kotlin ByteArray), kein Hex-Text
  scrypt(pw: Uint8Array, salt: Uint8Array, log2n: number, r: number, p: number, dkLen: number): Promise<Uint8Array>;
  pbkdf2Sha256(pw: Uint8Array, salt: Uint8Array, iterations: number, dkLen: number): Promise<Uint8Array>;
};

export function installNativeKdf(): void {
  try {
    const m = requireOptionalNativeModule<Mod>('KallubiKdf');
    if (!m || typeof m.scrypt !== 'function' || typeof m.pbkdf2Sha256 !== 'function') return;
    const impl: NativeKdf = {
      scrypt: (pw, salt, log2n, r, p, dkLen) => m.scrypt(pw, salt, log2n, r, p, dkLen),
      pbkdf2Sha256: (pw, salt, c, dkLen) => m.pbkdf2Sha256(pw, salt, c, dkLen),
    };
    setNativeKdf(impl);
  } catch {
    /* Modul fehlt → noble */
  }
}
