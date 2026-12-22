/**
 * r4: Update-Prüfung – feste Vorgaben (zur Build-Zeit im Paket, zur Laufzeit nicht änderbar).
 * Der öffentliche Schlüssel ist hier festgenagelt. Der private Schlüssel liegt offline außerhalb des Repos.
 */
export const UPDATE_PUBKEY_HEX = '28af908d308ff87f03a6f7b00a325ef3f2a066493a80e0c6781cadf4e564215e';
// Karl-OK B4 (3.12.): eigene Kallubi-Adresse statt *.r2.dev (r2.dev ist gedrosselt und nur für Tests gedacht).
// MUSS vor dem Start live eingerichtet werden (Cloudflare R2 „Custom Domain“ auf den Bucket, DNS-Eintrag) – siehe Bericht.
export const UPDATE_HOST = 'updates.kallubi-bsv-explorer.de';
export const UPDATE_MANIFEST_URL = `https://${UPDATE_HOST}/update/android/latest.json`;
export const UPDATE_SIG_URL = `https://${UPDATE_HOST}/update/android/latest.json.sig`;
export const UPDATE_PACKAGE = 'de.kallubi.wallet';
export const UPDATE_MAX_MANIFEST_BYTES = 16 * 1024;
export const UPDATE_MAX_APK_BYTES = 150 * 1024 * 1024;
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
