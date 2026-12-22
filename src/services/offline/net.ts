/**
 * Offline senden: welches Netz ist erlaubt, und passt der Signer zum aktiven Netz der Wallet?
 * Die EINE Freigabe für Mainnet ist MAINNET_ENABLED im gemeinsamen Protokollcode (vendor/kallubi-offline/policy).
 * Solange sie false ist, bleibt Mainnet hier überall gesperrt (Oberfläche, Kette, Protokoll).
 */
import { MAINNET_ENABLED, limitsFor, type Network } from '@/vendor/kallubi-offline/kallubi-offline';
import type { Net } from '../network';
import { offlineMainnetEnabled } from '@/config/features';

export function offlineNetworkAllowed(net: Net): boolean {
  // R3: Mainnet nur, wenn Protokoll UND App-Schalter (ab 1.0.5 Standard AN) freigeben
  return net === 'test' || (net === 'main' && MAINNET_ENABLED === true && offlineMainnetEnabled());
}

export const protocolNet = (net: Net): Network => (net === 'main' ? 'mainnet' : 'testnet');
export const walletNetOf = (n: Network): Net | null => (n === 'mainnet' ? 'main' : n === 'testnet' ? 'test' : null);

/** Fehler mit festem Code (strings.ts e_<CODE>). */
export function coded(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/** Der Signer muss im selben Netz arbeiten wie die aktive Wallet-Ansicht – sonst wird nichts geprüft, gebaut oder gesendet. */
export function assertSameNetwork(signerNet: Network, active: Net): void {
  if (!offlineNetworkAllowed(active) || walletNetOf(signerNet) !== active) throw coded('NET_MISMATCH');
}

/** Größtes erlaubtes Senden pro Zahlung (Sats) im aktiven Netz. */
export const maxSendSatsFor = (net: Net): bigint => limitsFor(protocolNet(net)).maxSendSats;
