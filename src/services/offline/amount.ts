import { amountMachine } from '../amountInput';
/** Exakte Betragseingabe (BSV, Punkt oder Komma, höchstens 8 Nachkommastellen) → Satoshis als bigint; null bei Ungültigem. Keine Fließkomma-Rechnung. */
export function parseBsvAmount(text: string): bigint | null {
  const t = amountMachine(text);
  if (t == null) return null;
  const m = /^(\d{1,8})(?:\.(\d{0,8}))?$/.exec(t) ?? /^\.(\d{1,8})$/.exec(t);
  if (!m) return null;
  const whole = t.startsWith('.') ? '0' : (m[1] as string);
  const frac = t.startsWith('.') ? (m[1] as string) : (m[2] ?? '');
  const sats = BigInt(whole) * 100_000_000n + BigInt(frac.padEnd(8, '0') || '0');
  return sats > 0n ? sats : null;
}

export function formatBsvExact(sats: bigint): string {
  const neg = sats < 0n;
  const v = neg ? -sats : sats;
  return `${neg ? '-' : ''}${v / 100_000_000n}.${(v % 100_000_000n).toString().padStart(8, '0')}`;
}

export function formatSatsGrouped(sats: bigint): string {
  return sats.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Adresse in 4er-Gruppen (Anzeige; erste und letzte Gruppe werden hervorgehoben). */
export function groups4(address: string): string[] {
  return address.match(/.{1,4}/g) ?? [];
}
