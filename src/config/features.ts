/**
 * r3 – Funktions-Schalter (Feature-Flags) dieser Build-Variante.
 * Werte kommen zur BUILD-Zeit aus EXPO_PUBLIC_*-Variablen (Metro setzt sie fest in den Code ein;
 * zur Laufzeit lässt sich nichts umschalten). Ohne Variable gilt der sichere Standard.
 *
 *  SWAP            Tausch-Tab + Tausch-Seite (Standard AUS: Store-Version enthält keinen Tausch).
 *                  Zum Einschalten: EXPO_PUBLIC_KALLUBI_SWAP=1
 *  SELL            Verkauf BSV → X über Exolix (nur zusammen mit SWAP). Standard AUS.
 *                  EXPO_PUBLIC_KALLUBI_SELL=1 – erst, wenn der Exolix-Schlüssel im Proxy existiert.
 *  SWAP_URL        EXPO_PUBLIC_KALLUBI_SWAP_URL = Adresse des Swap-Proxys (https), fest im Build, nicht in der App änderbar
 *  NODE_BROADCAST  'auto' = Senden über den eigenen Kallubi-Node, ABER nur wenn dessen Status „vollständig
 *                           synchronisiert“ meldet (sonst automatisch der bisherige Weg). Nur Mainnet. Standard, wie Desktop.
 *                  'off'  = Senden nur über den Datendienst.
 *                  Zum Ausschalten: EXPO_PUBLIC_KALLUBI_NODE=off
 *  TESTNET         Netzwechsel Mainnet/Testnet auf dem Startbildschirm (Standard AN, wie Desktop).
 *                  Zum Ausschalten: EXPO_PUBLIC_KALLUBI_TESTNET=0
 *  OFFLINE         Watch-only + „Offline senden“ mit dem Kallubi-Signer (alter Offline-Handy). 1.0.5: in diesem Release
 *                  Standard AUS (keine Einstiege sichtbar, Code bleibt). Zum Einschalten: EXPO_PUBLIC_KALLUBI_OFFLINE=1
 *  OFFLINE_MAINNET R3 (3.12.): „Offline senden“ auch im Mainnet (mit kallubi-sign Mainnet-Beta, eigener Warn- und
 *                  Haftungshinweis). Ab 1.0.5 Standard AN (Mainnet-Test KB-54 bestanden); zum Ausschalten:
 *                  EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET=0. Der Protokoll-Schalter MAINNET_ENABLED allein reicht nicht.
 */
export type NodeBroadcastMode = 'off' | 'auto';

export const FEATURES: { SWAP: boolean; SELL: boolean; NODE_BROADCAST: NodeBroadcastMode; TESTNET: boolean; OFFLINE: boolean; OFFLINE_MAINNET: boolean } = {
  SWAP: process.env.EXPO_PUBLIC_KALLUBI_SWAP === '1',
  /** r4: Verkauf BSV → X (Exolix). Standard AUS; erst einschalten, wenn der Exolix-Schlüssel als Secret im Proxy existiert. */
  SELL: process.env.EXPO_PUBLIC_KALLUBI_SWAP === '1' && process.env.EXPO_PUBLIC_KALLUBI_SELL === '1',
  NODE_BROADCAST: process.env.EXPO_PUBLIC_KALLUBI_NODE === 'off' ? 'off' : 'auto',
  TESTNET: process.env.EXPO_PUBLIC_KALLUBI_TESTNET !== '0',
  OFFLINE: process.env.EXPO_PUBLIC_KALLUBI_OFFLINE === '1',
  OFFLINE_MAINNET: process.env.EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET !== '0',
};

export const swapEnabled = () => FEATURES.SWAP === true;
export const testnetEnabled = () => FEATURES.TESTNET === true;
export const offlineEnabled = () => FEATURES.OFFLINE === true && FEATURES.TESTNET === true;
/** R3: Mainnet für „Offline senden“ – App-Schalter, ab 1.0.5 Standard AN (zusätzlich zum Protokoll-Schalter MAINNET_ENABLED). */
export const offlineMainnetEnabled = () => FEATURES.OFFLINE_MAINNET === true;
