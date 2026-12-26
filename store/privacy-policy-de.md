# Datenschutzerklärung – Kallubi Wallet (Android)

> Keine Rechtsberatung. Google Play verlangt diese Erklärung vor dem Upload unter einer öffentlichen URL.

**Stand:** 22. Dezember 2026  ·  **App-Version:** 1.0.5  ·  **Paket:** de.kallubi.wallet

## 1. Verantwortlicher
Verantwortlicher im Sinne der DSGVO ist der Betreiber der Kallubi Wallet.
E-Mail: Kallubi@proton.me

## 2. Kurzfassung
- Kallubi Wallet ist eine Wallet, bei der **nur du die Schlüssel hast**. Seed-Wörter, private Schlüssel und Passwort entstehen und bleiben **nur auf deinem Handy**. Wir bekommen sie nie und können sie nicht wiederherstellen.
- In der App gibt es **kein Konto, keine Anmeldung, keine Werbung, keine Analyse und keinen Absturzbericht-Upload**.
- Die App kontaktiert in dieser Version **keinen Kallubi-Server**. Für Guthaben und Zahlungen fragt sie einen **öffentlichen Blockchain-Datendienst** (einen Drittanbieter) ab. Dieser sieht öffentliche Blockchain-Daten und deine IP-Adresse (siehe Abschnitt 4).

## 3. Daten, die auf deinem Handy bleiben
| Daten | Zweck | Wo / wie geschützt |
|---|---|---|
| Wallet(s): Name, Adresse, Ableitungspfad, verschlüsselter Seed | Wallet betreiben | Sicherer Android-Speicher (Keystore). Der Seed ist zusätzlich mit deinem Passwort verschlüsselt (AES-256-GCM, Schlüssel per PBKDF2). |
| Adressbuch (Namen + Adressen) | Komfort | Sicherer Android-Speicher, getrennt je Netzwerk |
| Einstellungen: Sprache, erweiterter Modus, Auto-Sperre, Suchtiefe, Netzwerk (Mainnet/Testnet) | Deine Auswahl merken | Sicherer Android-Speicher |
| Zuletzt gesendete Transaktionen (ID, signierte Transaktion, ausgegebene Coins) | Richtiges Guthaben direkt nach dem Senden | Nur im Arbeitsspeicher der App auf dem Gerät; weg, sobald die App geschlossen wird |
| Timelock-Einträge (erweiterte Funktion: Betrag, Adresse, Freigabedatum) | App-seitige Sperren merken | Sicherer Android-Speicher |
| Optionale Biometrie-Entsperrung | Schneller entsperren | Übernimmt Android. Die App erhält nie Fingerabdruck- oder Gesichtsdaten. |

Die Android-Cloud-Sicherung der App-Daten ist abgeschaltet. Beim Deinstallieren oder Löschen der App-Daten werden diese Daten gelöscht. **Ohne deine Seed-Wörter können deine Coins nicht wiederhergestellt werden.**

## 4. Daten, die über das Internet gesendet werden
Damit die App funktioniert, sendet sie verschlüsselt (HTTPS) Anfragen an einen **Blockchain-Datendienst** eines Drittanbieters:
- **Öffentliche Wallet-Adressen** (Guthaben, ausgebbare Coins und Verlauf lesen),
- **Transaktions-IDs** und Abfragen von **Transaktionen** (zur Prüfung der Coins, die du ausgibst),
- **die fertige, signierte Transaktion** (um deine Zahlung im Netzwerk zu verbreiten),
- eine Abfrage des **BSV/USD-Kurses** (nur Anzeige; im Testnet entfällt sie),
- und – wie bei jeder Internetanfrage – deine **IP-Adresse** und technische Anfragedaten (z. B. Kennung von App/Betriebssystem).

Die App sendet **nie** Seed-Wörter, private Schlüssel, Passwort oder Adressbuch an irgendjemanden. Blockchain-Transaktionen sind **öffentlich und dauerhaft**; einmal gesendet kann sie niemand löschen.

Wenn du „im Explorer öffnen“ antippst, öffnet dein Browser die Webseite eines Block-Explorers. Dafür gilt deren eigene Datenschutzerklärung.


## 5. Berechtigungen
- **Kamera** – nur zum Scannen von QR-Codes mit Adressen. Bilder werden auf dem Gerät verarbeitet und nie gespeichert oder gesendet.
- **Biometrie** – nur, damit Android die App entsperrt.
- **Internet / Netzwerkstatus** – für die Anfragen aus Abschnitt 4.
- **Vibration** – kleine Rückmeldung.

## 6. Zwischenablage
Kopierst du eine Adresse, wird sie nach 60 Sekunden aus der Zwischenablage gelöscht, wenn sie noch dort steht. Seed-Wörter und Schlüssel lassen sich in der App nicht kopieren.

## 7. Rechtsgrundlage (DSGVO)
Die Verarbeitung nach Abschnitt 4 ist erforderlich, um die von dir gewünschten Funktionen bereitzustellen (Art. 6 Abs. 1 lit. b DSGVO); für die technische Übertragung wie die IP-Adresse gilt unser berechtigtes Interesse an einer funktionierenden App (Art. 6 Abs. 1 lit. f DSGVO). Wir nutzen die Daten nicht für Werbung oder Profilbildung und verkaufen sie nicht.

## 8. Deine Rechte
Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch (Art. 15–21 DSGVO) sowie auf Beschwerde bei einer Aufsichtsbehörde. Da wir auf eigenen Servern keine personenbezogenen Daten über dich erheben oder speichern, haben wir in der Regel nichts herauszugeben oder zu löschen – die Daten auf deinem Handy liegen in deiner Hand. Kontakt: Kallubi@proton.me.

## 9. Kinder
Die App richtet sich nicht an Kinder unter 18 Jahren.

## 10. Änderungen
Wenn die App künftig weitere Server kontaktiert (zum Beispiel einen eigenen Kallubi-Node), wird diese Erklärung vorher angepasst und die Änderung in den Versionshinweisen genannt.
