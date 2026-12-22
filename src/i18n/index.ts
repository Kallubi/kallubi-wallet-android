/**
 * r2: Texte DE/EN für die neuen und überarbeiteten Seiten (Wortlaut wie Desktop r4).
 * Ältere Seiten nutzen weiter ihre eingebauten DE/EN-Texte.
 */
import { useWallet } from '@/context/WalletContext';
import { x } from '@/i18n/lang';

const DE = {
  // Navigation
  navHome: 'Übersicht', navSend: 'Senden', navReceive: 'Empfangen', navSwap: 'Kaufen', navMore: 'Mehr',
  navHistory: 'Verlauf', navContacts: 'Adressbuch', navTimelock: 'Spar-Tresor', navSettings: 'Einstellungen', navLock: 'Sperren',
  menu: 'Menü', advancedMode: 'Erweiterter Modus', advancedHint: 'Zeigt mehr Optionen: Gebühr anpassen, mehrere Empfänger, Pfade, Tiefen-Scan, Spar-Tresor.',
  on: 'an', off: 'aus',
  // Seed-Sicherung
  seedKicker: 'SCHRITT 2 VON 3 · SICHERUNG', seedTitle: 'Deine geheimen Wörter',
  seedWarnTitle: 'Bitte zuerst lesen',
  seedWarn1: 'Diese Wörter SIND deine Wallet. Wer sie kennt, kann alles ausgeben.',
  seedWarn2: 'Schreib sie auf Papier. Kein Foto, kein Screenshot, keine Cloud, kein Chat.',
  seedWarn3: 'Kallubi fragt dich NIE nach diesen Wörtern. Niemand vom Support braucht sie.',
  seedWarn4: 'Verlierst du sie und dein Handy, ist das Geld weg – niemand kann es wiederherstellen.',
  seedReveal: 'Wörter anzeigen', seedHide: 'Wörter verbergen', seedHiddenHint: 'Wörter sind verborgen. Nur anzeigen, wenn dir niemand zusieht.',
  seedPassphrase: 'Zusatzwort (Passphrase, 13./25. Wort) – auch aufschreiben:',
  seedWritten: 'Ich habe alle Wörter in der richtigen Reihenfolge auf Papier geschrieben.',
  seedToQuiz: 'Weiter zur Kontrolle',
  quizKicker: 'SCHRITT 3 VON 3 · KONTROLLE', quizTitle: 'Stimmt deine Abschrift?',
  quizSub: 'Gib die gefragten Wörter aus deiner Abschrift ein. Erst dann wird die Wallet gespeichert.',
  quizWord: 'Wort Nr. {n}', quizWrong: 'Nicht richtig: Wort Nr. {list}. Schau auf dein Papier und versuch es nochmal.',
  quizSave: 'Prüfen und Wallet speichern', quizBack: '← Wörter nochmal ansehen',
  newKicker: 'SCHRITT 1 VON 3 · NEUE WALLET',
  // Senden
  sendTitle: 'Senden', sendSub: 'BSV an eine Adresse senden', to: 'Empfänger', amount: 'Betrag (BSV)', max: 'Max',
  fromBook: 'Adressbuch', scanQr: 'QR scannen', fee: 'Netzgebühr', feeAuto: 'Auto', feeLow: 'Niedrig', feeNormal: 'Normal', feeHigh: 'Hoch', feeCustom: 'Eigene',
  feeAutoHint: 'Auto = 110 sat/kB (Mining-Minimum + 10 % Puffer). Wird aus der Größe berechnet, ohne Server.',
  feeRateLabel: 'Eigener Satz (sat/kB, 100–5000)', feeCalc: 'wird berechnet…', feeNeedAmount: 'Betrag eingeben',
  feeLine: '{fee} sats · {rate} sat/kB · Eingänge: {inputs}', feeAdjust: 'Gebühr anpassen',
  review: 'Prüfen', confirmTitle: 'Bitte prüfen', confirmSend: 'Jetzt senden', cancel: 'Abbrechen', total: 'Gesamt',
  sentTitle: 'Gesendet', sentSub: 'Die Transaktion wurde an das Netzwerk übergeben.', explorer: 'Im Kallubi Explorer ansehen',
  copyTxid: 'TXID kopieren', copied: 'Kopiert ✓ (wird in 60 s geleert)', saveContact: 'Empfänger im Adressbuch speichern', done: 'Fertig',
  contactName: 'Name', saved: 'Gespeichert ✓', recipientKnown: 'Im Adressbuch: {name}',
  // Adressbuch
  bookTitle: 'Adressbuch', bookSub: 'Gespeicherte BSV-Adressen – verschlüsselt nur auf diesem Handy.',
  bookEmpty: 'Noch keine Einträge.', bookAdd: 'Eintrag hinzufügen', bookAddr: 'BSV-Adresse', bookSave: 'Speichern',
  bookSendTo: 'Senden', bookDelete: 'Löschen', bookDeleteQ: 'Wirklich löschen?', yes: 'Ja', no: 'Nein',
  errNameEmpty: 'Bitte einen Namen eingeben.', errAddrInvalid: 'Das ist keine gültige BSV-Adresse (beginnt mit 1).', errBookFull: 'Adressbuch ist voll (max. 100).',
  bookPick: 'Empfänger wählen', close: 'Schließen',
  // Allgemein
  balance: 'Guthaben', hide: 'Verbergen', show: 'Anzeigen', refresh: 'Aktualisieren', address: 'Deine Adresse',
  copy: 'Kopieren', unknown: 'unbekannt', autoLock: 'Automatisch sperren', autoLockHint: 'Sperrt die Wallet nach dieser Zeit ohne Bedienung. Wenn du die App verlässt (andere App, Startbildschirm, Bildschirm aus), sperrt sie immer sofort.',
  minutes: '{m} Min.', immediately: 'sofort', language: 'Sprache',
};
type Dict = typeof DE;
const EN: Dict = {
  navHome: 'Overview', navSend: 'Send', navReceive: 'Receive', navSwap: 'Buy', navMore: 'More',
  navHistory: 'History', navContacts: 'Address book', navTimelock: 'Savings vault', navSettings: 'Settings', navLock: 'Lock',
  menu: 'Menu', advancedMode: 'Advanced mode', advancedHint: 'Shows more options: adjust fee, several recipients, paths, deep scan, savings vault.',
  on: 'on', off: 'off',
  seedKicker: 'STEP 2 OF 3 · BACKUP', seedTitle: 'Your secret words',
  seedWarnTitle: 'Please read first',
  seedWarn1: 'These words ARE your wallet. Anyone who knows them can spend everything.',
  seedWarn2: 'Write them on paper. No photo, no screenshot, no cloud, no chat.',
  seedWarn3: 'Kallubi will NEVER ask you for these words. No support person needs them.',
  seedWarn4: 'If you lose them and your phone, the money is gone – nobody can restore it.',
  seedReveal: 'Show words', seedHide: 'Hide words', seedHiddenHint: 'Words are hidden. Only show them when nobody is watching.',
  seedPassphrase: 'Extra word (passphrase, 13th/25th word) – write it down too:',
  seedWritten: 'I wrote down all words on paper in the right order.',
  seedToQuiz: 'Continue to check',
  quizKicker: 'STEP 3 OF 3 · CHECK', quizTitle: 'Is your copy correct?',
  quizSub: 'Type the requested words from your paper. Only then the wallet is saved.',
  quizWord: 'Word #{n}', quizWrong: 'Not correct: word #{list}. Look at your paper and try again.',
  quizSave: 'Check and save wallet', quizBack: '← Show words again',
  newKicker: 'STEP 1 OF 3 · NEW WALLET',
  sendTitle: 'Send', sendSub: 'Send BSV to an address', to: 'Recipient', amount: 'Amount (BSV)', max: 'Max',
  fromBook: 'Address book', scanQr: 'Scan QR', fee: 'Network fee', feeAuto: 'Auto', feeLow: 'Low', feeNormal: 'Normal', feeHigh: 'High', feeCustom: 'Custom',
  feeAutoHint: 'Auto = 110 sat/kB (mining minimum + 10 % buffer). Calculated from size, no server.',
  feeRateLabel: 'Custom rate (sat/kB, 100–5000)', feeCalc: 'calculating…', feeNeedAmount: 'Enter amount',
  feeLine: '{fee} sats · {rate} sat/kB · inputs: {inputs}', feeAdjust: 'Adjust fee',
  review: 'Review', confirmTitle: 'Please check', confirmSend: 'Send now', cancel: 'Cancel', total: 'Total',
  sentTitle: 'Sent', sentSub: 'The transaction was handed to the network.', explorer: 'View in Kallubi Explorer',
  copyTxid: 'Copy TXID', copied: 'Copied ✓ (cleared in 60 s)', saveContact: 'Save recipient to address book', done: 'Done',
  contactName: 'Name', saved: 'Saved ✓', recipientKnown: 'In address book: {name}',
  bookTitle: 'Address book', bookSub: 'Saved BSV addresses – encrypted, only on this phone.',
  bookEmpty: 'No entries yet.', bookAdd: 'Add entry', bookAddr: 'BSV address', bookSave: 'Save',
  bookSendTo: 'Send', bookDelete: 'Delete', bookDeleteQ: 'Really delete?', yes: 'Yes', no: 'No',
  errNameEmpty: 'Please enter a name.', errAddrInvalid: 'This is not a valid BSV address (starts with 1).', errBookFull: 'Address book is full (max. 100).',
  bookPick: 'Choose recipient', close: 'Close',
  balance: 'Balance', hide: 'Hide', show: 'Show', refresh: 'Refresh', address: 'Your address',
  copy: 'Copy', unknown: 'unknown', autoLock: 'Auto-lock', autoLockHint: 'Locks the wallet after this time without use. When you leave the app (other app, home screen, screen off), it always locks right away.',
  minutes: '{m} min', immediately: 'immediately', language: 'Language',
};
export type TKey = keyof Dict;
export const STRINGS = { DE, EN };

export function translate(lang: string, key: TKey, vars?: Record<string, string | number>): string {
  let s: string = x(lang, key, EN[key]) ?? (STRINGS[lang as 'DE' | 'EN'] ?? EN)[key] ?? EN[key] ?? key;
  if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
  return s;
}

export function useT() {
  const { lang } = useWallet();
  return (key: TKey, vars?: Record<string, string | number>) => translate(lang, key, vars);
}

/** Fehlercodes aus addressbook.ts → Text */
export function bookError(lang: string, e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (m === 'NAME_EMPTY') return translate(lang, 'errNameEmpty');
  if (m === 'ADDRESS_INVALID') return translate(lang, 'errAddrInvalid');
  if (m === 'BOOK_FULL') return translate(lang, 'errBookFull');
  return m;
}
