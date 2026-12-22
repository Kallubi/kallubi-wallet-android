import { x } from '@/i18n/lang';
/**
 * r2: Fehlermeldungen in der gewählten Sprache anzeigen (Bug "DE/EN nicht überall").
 * Die Dienste werfen deutsche Texte; hier werden sie für EN übersetzt (und die wenigen
 * englischen für DE). Unbekannte Texte bleiben unverändert. Reine Funktion, getestet.
 */
type Rule = [RegExp, string, string]; // Muster, DE, EN ($1.. = Teile aus dem Muster)

const RULES: Rule[] = [
  // ---- r4: Codes aus Tresor / PIN / Swap-Proxy / Netzwerk → verständliche Sätze ----
  [/^VAULT_AMOUNT$/, 'Bitte einen gültigen Betrag eingeben: mind. 0,00001 BSV (1.000 sats).', 'Please enter a valid amount: at least 0.00001 BSV (1,000 sats).'],
  [/^VAULT_TOO_MUCH$/, 'So viel ist gerade nicht frei verfügbar.', 'That much is not freely available right now.'],
  [/^VAULT_DATE(_FAR)?$/, 'Bitte Datum und Uhrzeit wählen, die mindestens eine Minute und höchstens 20 Jahre in der Zukunft liegen.', 'Please pick a date and time between one minute and 20 years in the future.'],
  [/^VAULT_GOAL$/, 'Das Sparziel muss mindestens so hoch sein wie der Betrag.', 'The savings goal must be at least as high as the amount.'],
  [/^VAULT_LOCKED$/, 'Der Tresor ist noch gesperrt.', 'The vault is still locked.'],
  [/^VAULT_CLOSED$/, 'Dieser Tresor ist schon freigegeben.', 'This vault has already been released.'],
  [/^PIN_FORMAT$/, 'Die PIN muss aus genau 6 Ziffern bestehen.', 'The PIN must be exactly 6 digits.'],
  [/^PIN_WEAK$/, 'Diese PIN ist zu einfach. Bitte eine andere wählen.', 'This PIN is too simple. Please pick another one.'],
  [/^PIN_LOCKED$/, 'Zu viele falsche Versuche. Die PIN wurde gelöscht – bitte mit dem Passwort entsperren.', 'Too many wrong attempts. The PIN was deleted – please unlock with your password.'],
  [/^PIN_WRONG:(\d+)$/, 'Falsche PIN. Noch $1 Versuch(e).', 'Wrong PIN. $1 attempt(s) left.'],
  [/^PIN_OFF$/, 'Für diese Wallet ist keine PIN eingerichtet.', 'No PIN is set up for this wallet.'],
  [/^Swap: swap_not_configured$/, 'Tauschen ist noch nicht eingerichtet. Bitte später erneut versuchen.', 'Swapping is not set up yet. Please try again later.'],
  [/^Swap: rate_limited.*$/, 'Zu viele Anfragen. Bitte einen Moment warten.', 'Too many requests. Please wait a moment.'],
  [/^Swap: (sell_disabled)$/, 'Der Verkauf ist noch nicht freigeschaltet.', 'Selling is not enabled yet.'],
  [/^Swap: pair_inactive$/, 'Dieses Paar ist beim Anbieter gerade nicht aktiv.', 'This pair is not active at the provider right now.'],
  [/^Swap: payout_mismatch$/, 'Die Auszahlungsadresse in der Antwort stimmt nicht – abgebrochen. Es wurde nichts gesendet.', 'The payout address in the reply does not match – cancelled. Nothing was sent.'],
  [/^Swap: (swap_busy|swap_auth|upstream|upstream_rejected.*|HTTP 5\d\d)$/, 'Der Swap-Dienst ist gerade nicht verfügbar. Bitte später erneut versuchen.', 'The swap service is not available right now. Please try again later.'],
  [/^Swap: (bad_amount|bad_pair|bad_address|bad_id|bad_json|json_only|too_large|bad_provider|HTTP 4\d\d)(.*)$/, 'Die Anfrage wurde abgelehnt. Bitte Eingaben prüfen.', 'The request was rejected. Please check your input.'],
  // r4 (Runde 4): Wechselgeld-Adressen (Kette …/1/i)
  [/^Ein Empfänger ist die eigene Wechselgeld-Adresse/, 'Ein Empfänger ist deine eigene Wechselgeld-Adresse – Senden abgebrochen. Es wurde nichts gesendet.', 'A recipient is your own change address – sending cancelled. Nothing was sent.'],
  [/^Wechselgeld-Adressen aufgebraucht|^Keine unbenutzte Wechselgeld-Adresse/, 'Alle vorgesehenen Wechselgeld-Adressen dieser Wallet sind benutzt. Es wurde nichts gesendet – bitte das Guthaben mit „Alles senden“ in eine neue Wallet verschieben.', 'All planned change addresses of this wallet are used. Nothing was sent – please move the balance to a new wallet with “Send all”.'],
  [/^Wechselgeld-Zähler (nicht lesbar|beschädigt)/, 'Der Wechselgeld-Zähler dieser Wallet ist nicht lesbar – Senden abgebrochen. Es wurde nichts gesendet.', 'This wallet’s change counter cannot be read – sending cancelled. Nothing was sent.'],
  [/^Verlauf der Wechselgeld-Adresse unbekannt|^Verlauf unbekannt \(Antwort unvollständig\)/, 'Die Wechselgeld-Adressen konnten nicht geprüft werden (Datendienst) – Senden abgebrochen. Es wurde nichts gesendet.', 'The change addresses could not be checked (data service) – sending cancelled. Nothing was sent.'],
  [/^Wechselgeld-Adresse stimmt nicht|^Wechselgeld-Ausgang fehlt|^Wechselgeld geht nicht an|^Unerwarteter Zusatz-Ausgang/, 'Das Wechselgeld der Transaktion ist nicht an deiner eigenen Wechselgeld-Adresse – Senden abgebrochen. Es wurde nichts gesendet.', 'The transaction’s change does not go to your own change address – sending cancelled. Nothing was sent.'],
  [/^Quell-Ausgang gehört nicht zu dieser Wallet/, 'Ein Quell-Ausgang gehört nicht zu dieser Wallet – Senden abgebrochen. Es wurde nichts gesendet.', 'A source output does not belong to this wallet – sending cancelled. Nothing was sent.'],
  [/^Broadcast unklar: ([0-9a-f]{64})$/, 'Es ist unklar, ob die Transaktion gesendet wurde (die Antwort blieb aus). Bitte in 1–2 Minuten Verlauf und Guthaben prüfen, bevor du erneut sendest. Transaktions-ID: $1', 'It is unclear whether the transaction was sent (no reply). Please check History and balance in 1–2 minutes before sending again. Transaction ID: $1'],
  [/^Gebaute Transaktion stimmt nicht mit der Bestätigung überein \((.*)\) – Senden abgebrochen$/, 'Interner Prüffehler ($1) – Senden abgebrochen. Es wurde nichts gesendet.', 'Internal check failed ($1) – sending cancelled. Nothing was sent.'],
  [/^Signaturprüfung fehlgeschlagen \((.*)\) – Senden abgebrochen$/, 'Die Signaturprüfung ist fehlgeschlagen ($1) – Senden abgebrochen. Es wurde nichts gesendet.', 'Signature check failed ($1) – sending cancelled. Nothing was sent.'],
  [/^Gebaute Transaktion unlesbar – Senden abgebrochen$/, 'Interner Prüffehler – Senden abgebrochen. Es wurde nichts gesendet.', 'Internal check failed – sending cancelled. Nothing was sent.'],
  [/^UNLOCK_WAIT:(\d+)$/, 'Zu viele falsche Passwörter. Bitte $1 Sekunden warten und dann erneut versuchen.', 'Too many wrong passwords. Please wait $1 seconds and try again.'],
  [/^Wallet-Datensatz (passt nicht zum Seed|ungültig) – nicht entsperrt$/, 'Der gespeicherte Wallet-Eintrag ist beschädigt oder verändert (Adresse passt nicht zum Seed). Es wurde nicht entsperrt. Stelle die Wallet aus deiner Sicherung wieder her.', 'The stored wallet entry is damaged or altered (address does not match the seed). It was not unlocked. Restore the wallet from your backup.'],
  [/^CANCELLED$/, 'Abgebrochen.', 'Cancelled.'],
  [/^HTTP (429)(.*)$/, 'Zu viele Anfragen an den Datendienst. Bitte kurz warten und erneut versuchen.', 'Too many requests to the data service. Please wait briefly and try again.'],
  [/^HTTP (5\d\d)(.*)$/, 'Der Datendienst hat gerade ein Problem. Bitte später erneut versuchen.', 'The data service has a problem right now. Please try again later.'],
  [/^HTTP (4\d\d)(.*)$/, 'Der Datendienst hat die Anfrage abgelehnt. Bitte später erneut versuchen.', 'The data service rejected the request. Please try again later.'],
  [/^Invalid mnemonic$/, 'Ungültige Seed-Wörter', 'Invalid seed words'],
  [/^Ungültiger Betrag für (.*)$/, 'Ungültiger Betrag für $1', 'Invalid amount for $1'],
  [/^Ungültiger Betrag in Quell-Transaktion$/, 'Ungültiger Betrag in der Quell-Transaktion', 'Invalid amount in the source transaction'],
  [/^Ungültiger Betrag(.*)$/, 'Ungültiger Betrag$1', 'Invalid amount$1'],
  [/^Betrag zu klein \(unter (\d+) sats\): (.*)$/, 'Betrag zu klein (unter $1 sats): $2', 'Amount too small (below $1 sats): $2'],
  [/^Gesamtbetrag ungültig$/, 'Der Gesamtbetrag ist ungültig', 'The total amount is invalid'],
  [/^Max\. (\d+) Empfänger$/, 'Höchstens $1 Empfänger', 'At most $1 recipients'],
  [/^Unerwartete (UTXO-)?Antwort vom Server$/, 'Unerwartete Antwort vom Server', 'Unexpected server response'],
  [/^(Neues )?Passwort min\. (\d+) Zeichen$/, '$1Passwort min. $2 Zeichen', 'Password: at least $2 characters'],
  [/^Nicht genug ausgebbares Guthaben/, 'Nicht genug ausgebbares Guthaben – 1-sat-Münzen (Ordinals) werden nie ausgegeben', 'Not enough spendable funds – 1-sat coins (ordinals) are never spent'],
  [/^Guthaben reicht nicht \(inkl\. Gebühr\)$/, 'Guthaben reicht nicht (inkl. Gebühr)', 'Not enough balance (incl. fee)'],
  [/^Nicht entsperrt$/, 'Nicht entsperrt', 'Not unlocked'],
  [/^Zeitüberschreitung bei der Netzwerkanfrage$/, 'Zeitüberschreitung bei der Netzwerkanfrage', 'Network request timed out'],
  [/^Ungültige Seed-Wörter$/, 'Ungültige Seed-Wörter', 'Invalid seed words'],
  [/^Ungültige Gebühr$/, 'Ungültige Gebühr', 'Invalid fee'],
  [/^Kein Empfänger$/, 'Kein Empfänger', 'No recipient'],
  [/^Falsches Passwort oder beschädigte Datei$/, 'Falsches Passwort oder beschädigte Datei', 'Wrong password or damaged file'],
  [/^Falsches Passwort$/, 'Falsches Passwort', 'Wrong password'],
  [/^DEMO-Swap: keine echte Zahlung möglich$/, 'DEMO-Swap: keine echte Zahlung möglich', 'DEMO swap: no real payment possible'],
  [/^Gebühr über Obergrenze \((\d+) sats\)$/, 'Gebühr über Obergrenze ($1 sats)', 'Fee above limit ($1 sats)'],
  [/^Gebühr (\d+) sats über Obergrenze (\d+) – Senden abgebrochen$/, 'Gebühr $1 sats über Obergrenze $2 – Senden abgebrochen', 'Fee $1 sats above limit $2 – sending cancelled'],
  [/^Gebühr hat sich geändert \((\d+) → (\d+) sats\) – bitte erneut prüfen\. Es wurde nichts gesendet\.$/, 'Gebühr hat sich geändert ($1 → $2 sats) – bitte erneut prüfen. Es wurde nichts gesendet.', 'Fee changed ($1 → $2 sats) – please check again. Nothing was sent.'],
  [/^Gebühr (\d+) sats zu niedrig für (\d+) Byte \(min\. (\d+)\) – Senden abgebrochen$/, 'Gebühr $1 sats ist für $2 Byte zu niedrig (min. $3) – Senden abgebrochen. Es wurde nichts gesendet.', 'Fee of $1 sats is too low for $2 bytes (min $3) – sending cancelled. Nothing was sent.'],
  [/^Betrag \+ Gebühr höher als das Guthaben$/, 'Betrag + Gebühr höher als das Guthaben', 'Amount + fee exceed the balance'],
  [/^Betrag \+ Gebühr zu hoch \(gesperrte Coins werden nicht ausgegeben\)$/, 'Betrag + Gebühr zu hoch (gesperrte Coins werden nicht ausgegeben)', 'Amount + fee too high (locked coins are not spent)'],
  [/^Zu viele Nachkommastellen \(max\. (\d+)\)$/, 'Zu viele Nachkommastellen (max. $1)', 'Too many decimals (max $1)'],
  [/^Zu viele Einträge in der Datei$/, 'Zu viele Einträge in der Datei', 'Too many entries in the file'],
  [/^Zieladresse passt nicht zur gewählten Coin$/, 'Zieladresse passt nicht zur gewählten Coin', 'Payout address does not match the chosen coin'],
  [/^Rückerstattungsadresse fehlt$/, 'Bitte deine eigene Rückerstattungsadresse eintragen (Pflichtfeld).', 'Please enter your own refund address (required).'],
  [/^Rückerstattungsadresse passt nicht zur gewählten Coin$/, 'Rückerstattungsadresse passt nicht zur gewählten Coin', 'Refund address does not match the chosen coin'],
  [/^Wallet nicht gefunden$/, 'Wallet nicht gefunden', 'Wallet not found'],
  [/^(Verlauf|Saldo) unbekannt \(Antwort unvollständig\)$/, '$1 unbekannt (Antwort unvollständig)', 'Unknown (incomplete response)'],
  [/^Saldo unbekannt$/, 'Saldo unbekannt', 'Balance unknown'],
  [/^Ungültiges Wallet-Format$/, 'Ungültiges Wallet-Format', 'Invalid wallet format'],
  [/^Altes Wallet-Format$/, 'Altes Wallet-Format', 'Old wallet format'],
  [/^Adresse gehört zum anderen Netz \((Mainnet|Testnet)\): (.*)$/, 'Das ist eine $1-Adresse – gewählt ist aber das andere Netz: $2', 'This is a $1 address – but the other network is selected: $2'],
  [/^ADDR_MISSING$/, 'Bitte eine Empfänger-Adresse eingeben.', 'Please enter a recipient address.'],
  [/^ADDR_P2SH$/, 'Adressen mit „3…“ (P2SH) gibt es bei BSV nicht – bitte eine normale BSV-Adresse (beginnt mit 1) verwenden.', 'Addresses starting with “3…” (P2SH) are not used on BSV – please use a normal BSV address (starts with 1).'],
  [/^ADDR_FOREIGN: (.*)$/, 'Das ist keine BSV-Adresse (sieht nach $1 aus) – bitte eine BSV-Adresse eingeben.', 'This is not a BSV address (looks like $1) – please enter a BSV address.'],
  [/^Keine passende vorbereitete Transaktion/, 'Keine passende vorbereitete Transaktion – bitte erneut „Senden“', 'No matching prepared transaction – please press “Send” again'],
  [/^Umleitung abgelehnt$/, 'Der Server hat auf eine andere Adresse umgeleitet – abgewiesen.', 'The server redirected to another address – rejected.'],
  [/^Kurs unsicher$/, 'Kurs unsicher (Quellen widersprechen sich) – bitte in sats oder BSV rechnen', 'Price uncertain (sources disagree) – please use sats or BSV'],
  [/^Ungültige Adresse(: .*)?$/, 'Ungültige Adresse$1', 'Invalid address$1'],
  // r22 (Wiederherstellung 29.11.): gleiche Texte wie Desktop i18n-errors.js
  [/^IMPORT_NETWORK: (\w+)$/, 'Diese Sicherung gehört ins andere Netz ($1) – oben das Netz umschalten', 'This backup belongs to the other network ($1) – switch the network at the top'],
  [/^RATE_LIMITED$/, 'Der Datendienst meldet zu viele Anfragen (Limit). Es ist nichts verloren – bitte in einer Minute noch einmal suchen.', 'The data service reports too many requests (limit). Nothing is lost – please search again in a minute.'],
  [/^PASSPHRASE_EDGE_SPACE$/, 'Die Passphrase darf nicht mit einem Leerzeichen beginnen oder enden.', 'The passphrase must not start or end with a space.'],
  [/^WIF_NETWORK: (\w+)$/, 'Dieser Schlüssel gehört zum anderen Netz ($1) – oben das Netz umschalten oder den passenden Schlüssel verwenden', 'This key belongs to the other network ($1) – switch the network at the top or use the matching key'],
  [/^Ungültiger Schlüssel$/, 'Ungültiger Schlüssel', 'Invalid key'],
  [/^Ungültiger Gebührensatz$/, 'Ungültiger Gebührensatz', 'Invalid fee rate'],
  [/^Gebührensatz zu niedrig \(min\. (.*)\)$/, 'Gebührensatz zu niedrig – das Netz würde die Zahlung nicht annehmen (min. $1)', 'Fee rate too low – the network would not accept the payment (min $1)'],
  [/^Gebührensatz zu hoch \(max\. (.*)\)$/, 'Gebührensatz zu hoch (max. $1)', 'Fee rate too high (max $1)'],
  [/^Satz als ganze Zahl in sat\/kB$/, 'Satz als ganze Zahl in sat/kB', 'Rate as a whole number in sat/kB'],
  [/^Keine ausgebbaren Coins \(UTXOs\) gefunden$/, 'Keine ausgebbaren Coins (UTXOs) gefunden', 'No spendable coins (UTXOs) found'],
  [/^Max\. (\d+) Empfänger$/, 'Max. $1 Empfänger', 'Max $1 recipients'],
  [/^Passwort eingeben$/, 'Passwort eingeben', 'Enter password'],
  [/^Passwort der Datei eingeben$/, 'Passwort der Datei eingeben', 'Enter the file password'],
  [/^Datei ist leer$/, 'Datei ist leer', 'File is empty'],
  [/^Datei ist kein gültiges JSON$/, 'Datei ist kein gültiges JSON', 'File is not valid JSON'],
  [/^Diese Adresse ist schon als Wallet gespeichert$/, 'Diese Adresse ist schon als Wallet gespeichert', 'This address is already saved as a wallet'],
  [/^Seed\/Schlüssel in der Datei ist ungültig$/, 'Seed/Schlüssel in der Datei ist ungültig', 'Seed/key in the file is invalid'],
  [/^Adresse in der Datei passt NICHT zum Seed – Import abgelehnt \(Datei manipuliert\?\)$/, 'Adresse in der Datei passt NICHT zum Seed – Import abgelehnt (Datei manipuliert?)', 'Address in the file does NOT match the seed – import rejected (file tampered?)'],
  [/^Keine Biometrie eingerichtet$/, 'Keine Biometrie eingerichtet', 'No biometrics set up'],
  [/^Biometrie abgebrochen$/, 'Biometrie abgebrochen', 'Biometrics cancelled'],
  [/^Biometrics only on device$/, 'Biometrie nur auf dem Gerät', 'Biometrics only on device'],
  [/^Session seed missing – log out and unlock again$/, 'Seed fehlt in der Sitzung – abmelden und neu entsperren', 'Session seed missing – log out and unlock again'],
  [/^Seed checksum failed – log out and unlock again$/, 'Seed-Prüfsumme falsch – abmelden und neu entsperren', 'Seed checksum failed – log out and unlock again'],
  [/^Seed-Erzeugung fehlgeschlagen – bitte erneut versuchen$/, 'Seed-Erzeugung fehlgeschlagen – bitte erneut versuchen', 'Seed generation failed – please try again'],
  [/^Schlüssel-Wallets haben keine weiteren Pfade$/, 'Schlüssel-Wallets haben keine weiteren Pfade', 'Key wallets have no further paths'],
  [/^Schlüssel passt nicht zur Wallet-Adresse – Senden abgebrochen$/, 'Schlüssel passt nicht zur Wallet-Adresse – Senden abgebrochen', 'Key does not match the wallet address – sending cancelled'],
  [/^Server-Betrag weicht von der Quell-Transaktion ab – Senden abgebrochen$/, 'Server-Betrag weicht von der Quell-Transaktion ab – Senden abgebrochen', 'Server amount differs from the source transaction – sending cancelled'],
  [/^Quell-Transaktion passt nicht zur txid – Senden abgebrochen$/, 'Quell-Transaktion passt nicht zur txid – Senden abgebrochen', 'Source transaction does not match txid – sending cancelled'],
  [/^Quell-Transaktion nicht gefunden: (.*)$/, 'Quell-Transaktion nicht gefunden: $1', 'Source transaction not found: $1'],
  [/^Quell-Ausgang gehört nicht zu dieser Wallet – Senden abgebrochen$/, 'Quell-Ausgang gehört nicht zu dieser Wallet – Senden abgebrochen', 'Source output does not belong to this wallet – sending cancelled'],
  [/^Quell-Ausgang existiert nicht – Senden abgebrochen$/, 'Quell-Ausgang existiert nicht – Senden abgebrochen', 'Source output does not exist – sending cancelled'],
  [/^Broadcast-Antwort passt nicht zur Transaktion – bitte in der Historie prüfen$/, 'Broadcast-Antwort passt nicht zur Transaktion – bitte in der Historie prüfen', 'Broadcast reply does not match the transaction – please check the history'],
  [/^Ausgänge größer als Eingänge$/, 'Ausgänge größer als Eingänge', 'Outputs larger than inputs'],
  [/^Swap-Server nicht erreichbar$/, 'Swap-Server nicht erreichbar', 'Swap server not reachable'],
  [/^Swap nur im Mainnet$/, 'Swap nur im Mainnet', 'Swap on mainnet only'],
  [/^Swap gehört nicht zu dieser Wallet$/, 'Swap gehört nicht zu dieser Wallet', 'Swap does not belong to this wallet'],
  [/^Swap: Daten haben sich geändert – abgebrochen$/, 'Swap: Daten haben sich geändert – abgebrochen', 'Swap: data changed – cancelled'],
  [/^Swap: Auszahlungsadresse stimmt nicht – abgebrochen$/, 'Swap: Auszahlungsadresse stimmt nicht – abgebrochen', 'Swap: payout address does not match – cancelled'],
  [/^Swap: keine Einzahlungsadresse$/, 'Swap: keine Einzahlungsadresse', 'Swap: no deposit address'],
  [/^Swap: Einzahlungsadresse ist keine BSV-Adresse$/, 'Swap: Einzahlungsadresse ist keine BSV-Adresse', 'Swap: deposit address is not a BSV address'],
  [/^Swap: ungültige Antwort$/, 'Swap: ungültige Antwort', 'Swap: invalid response'],
  // Vollprüfung 30.11. (V-03): gleiche Texte wie Desktop i18n-errors.js
  [/^Swap: Einzahlungsadresse passt nicht zur Coin/, 'Tausch-Dienst: unerwartete Antwort – abgebrochen', 'Swap service: unexpected answer – cancelled'],
  [/^Swap: Rückerstattungsadresse stimmt nicht/, 'Tausch-Dienst: Rückerstattungsadresse stimmt nicht – abgebrochen', 'Swap service: refund address does not match – cancelled'],
  [/^Antwort zu groß$/, 'Die Antwort des Servers war zu groß und wurde abgewiesen.', 'The server reply was too large and was rejected.'],
  [/^Swap wartet nicht mehr auf eine Einzahlung \(Status: (.*)\)$/, 'Swap wartet nicht mehr auf eine Einzahlung (Status: $1)', 'Swap is no longer waiting for a deposit (status: $1)'],
  [/^Einzahlungsbetrag hat sich geändert – abgebrochen$/, 'Einzahlungsbetrag hat sich geändert – abgebrochen', 'Deposit amount changed – cancelled'],
  [/^Einzahlungsadresse hat sich geändert – abgebrochen$/, 'Einzahlungsadresse hat sich geändert – abgebrochen', 'Deposit address changed – cancelled'],
  [/^Einzahlungsadresse ist die eigene Adresse – abgebrochen$/, 'Einzahlungsadresse ist die eigene Adresse – abgebrochen', 'Deposit address is your own address – cancelled'],
  [/^Einzahlungsadresse ungültig$/, 'Einzahlungsadresse ungültig', 'Deposit address invalid'],
  [/^Das ist deine eigene BSV-Adresse – bitte die Adresse der anderen Coin eintragen$/, 'Das ist deine eigene BSV-Adresse – bitte die Adresse der anderen Coin eintragen', 'This is your own BSV address – please enter the address for the other coin'],
  [/^Ungültiges Tauschpaar$/, 'Ungültiges Tauschpaar', 'Invalid swap pair'],
  [/^Kein BSV-Swap$/, 'Kein BSV-Swap', 'Not a BSV swap'],
  [/^Eigene BSV-Adresse fehlt$/, 'Eigene BSV-Adresse fehlt', 'Own BSV address missing'],
  [/^Ungültige Swap-ID$/, 'Ungültige Swap-ID', 'Invalid swap ID'],
  [/^Ungültige txid$/, 'Ungültige txid', 'Invalid txid'],
  [/^Eintrag (\d+): (.*)$/, 'Eintrag $1: $2', 'Entry $1: $2'],
  [/^Feld "(\w+)" ungültig$/, 'Feld "$1" ungültig', 'Field "$1" invalid'],
  [/^Network request failed$/, 'Keine Verbindung zum Server – Internet prüfen', 'Network request failed – check your internet'],
  [/^Failed to fetch$/, 'Keine Verbindung zum Server – Internet prüfen', 'Could not reach the server – check your internet'],
  // Vollprüfung 30.11. (V-04): Sammelregel für Swap-Meldungen GANZ ans Ende – vorher stand sie oben und verdeckte die genauen
  // Sicherheitsmeldungen („Auszahlungsadresse stimmt nicht – abgebrochen“ wurde zu „Tauschen gerade nicht möglich“). Wie Desktop.
  [/^Swap: (.*)$/, 'Tauschen ist gerade nicht möglich. Bitte später erneut versuchen.', 'Swapping is not possible right now. Please try again later.'],
];

// i18n-105: key of each rule in RULES order (for the additional languages)
const RULE_KEYS: string[] = ["err.VAULT_AMOUNT","err.VAULT_TOO_MUCH","err.VAULT_DATE","err.VAULT_GOAL","err.VAULT_LOCKED","err.VAULT_CLOSED","err.PIN_FORMAT","err.PIN_WEAK","err.PIN_LOCKED","err.PIN_WRONG","err.PIN_OFF","err.S","err.S__013","err.S__014","err.S__015","err.S__016","err.S__017","err.S__018","err.E","err.W","err.W__021","err.V","err.W__023","err.Q","err.B","err.G","err.S__027","err.G__028","err.UNLOCK_WAIT","err.W__030","err.CANCELLED","err.032","err.033","err.034","err.I","err.U","err.U__037","err.U__038","err.B__039","err.G__040","err.M","err.U__042","err.043","err.N","err.G__045","err.N__046","err.Z","err.U__048","err.U__049","err.K","err.F","err.F__052","err.DEMO","err.G__054","err.G__055","err.G__056","err.G__057","err.B__058","err.B__059","err.Z__060","err.Z__061","err.Z__062","err.R","err.R__064","err.W__065","err.066","err.S__067","err.U__068","err.A","err.A__070","err.ADDR_MISSING","err.ADDR_P2SH","err.ADDR_FOREIGN","err.K__074","err.U__075","err.K__076","err.U__077","err.IMPORT_NETWORK","err.RATE_LIMITED","err.PASSPHRASE_EDGE_SPACE","err.WIF_NETWORK","err.U__082","err.U__083","err.G__084","err.G__085","err.S__086","err.K__087","err.M__088","err.P","err.P__090","err.D","err.D__092","err.D__093","err.S__094","err.A__095","err.K__096","err.B__097","err.B__098","err.S__099","err.S__100","err.S__101","err.S__102","err.S__103","err.S__104","err.Q__105","err.Q__106","err.Q__107","err.Q__108","err.B__109","err.A__110","err.S__111","err.S__112","err.S__113","err.S__114","err.S__115","err.S__116","err.S__117","err.S__118","err.S__119","err.S__120","err.A__121","err.S__122","err.E__123","err.E__124","err.E__125","err.E__126","err.D__127","err.U__128","err.K__129","err.E__130","err.U__131","err.U__132","err.E__133","err.F__134","err.N__135","err.F__136","err.S__137"];

function fill(tpl: string, m: RegExpMatchArray, lang: string): string {
  return tpl.replace(/\$(\d)/g, (_, i) => {
    const part = m[Number(i)] ?? '';
    // verschachtelte Meldung ("Eintrag 2: Falsches Passwort") ebenfalls übersetzen
    return Number(i) === 2 && /^Eintrag/.test(m[0]) ? trMsg(lang, part) : part;
  });
}

export function trMsg(lang: string, msg: string): string {
  for (let ri = 0; ri < RULES.length; ri++) {
    const [re, de, en] = RULES[ri];
    const m = msg.match(re);
    if (m) return fill(x(lang, RULE_KEYS[ri], en) ?? (lang === 'DE' ? de : en), m, lang);
  }
  return msg;
}

/** Technische Meldungen (Fehlertypen, Stacktrace-Reste, Netzwerk-Interna), die Nutzer nie sehen sollen. */
const TECHNICAL = /^(TypeError|ReferenceError|SyntaxError|RangeError|URIError|AbortError|DOMException)\b|undefined is not|null is not|Cannot read|is not a function|JSON Parse|Unexpected token|\bECONN\w*|\bENOTFOUND\b|\bEAI_AGAIN\b|SSL|certificate|\bstatus code\b|\bat \S+:\d+/i;
const GENERIC = {
  DE: 'Etwas ist schiefgelaufen. Bitte erneut versuchen. Es wurde nichts gesendet, falls der Vorgang nicht ausdrücklich als erfolgreich gemeldet wurde.',
  EN: 'Something went wrong. Please try again. Nothing was sent unless the action was explicitly reported as successful.',
};

/** Fehler (beliebiger Typ) → Text in der gewählten Sprache; technische Texte werden durch einen klaren Satz ersetzt. */
export function errText(lang: string, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const out = trMsg(lang, raw);
  if (out === raw && TECHNICAL.test(raw)) return x(lang, 'err.generic', GENERIC.EN) ?? GENERIC[lang as 'DE' | 'EN'] ?? GENERIC.EN;
  return out;
}
