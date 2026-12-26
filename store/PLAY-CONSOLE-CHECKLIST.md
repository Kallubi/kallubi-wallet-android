# Play Console – Checkliste für den ersten Upload

Vorbereitung für einen möglichen Upload bei Google Play. Jeder Schritt braucht die Entscheidung und das Konto des Maintainers.

## Dateien
- AAB (Upload): Release-Build, signiert mit dem **Upload-Key** (wird außerhalb des Repos aufbewahrt). Vor dem Upload die SHA-256-Prüfsumme des AAB notieren. Bei „Play App Signing“ (Standard) hält Google den eigentlichen App-Signing-Key.
- Paketname: `de.kallubi.wallet` – **nach dem ersten Upload nicht mehr änderbar**. Bitte vorher bewusst bestätigen.
- Version: `1.0.5`, versionCode `10523` (jeder weitere Upload braucht einen höheren versionCode).
- targetSdk 36 / compileSdk 36, minSdk 24 (Android 7.0+), Architekturen arm64-v8a, armeabi-v7a, x86, x86_64.
- Symbol/Grafiken: App-Symbol 512x512, Feature-Grafik 1024x500, Telefon-Screenshots EN und DE (je 5, 1080x1920).

## App-Inhalte (App content)
- Datenschutzerklärung: öffentliche URL nötig (Vorlage: `privacy-policy-en.md` / `privacy-policy-de.md`). Die Angaben zum Verantwortlichen müssen vor der Veröffentlichung feststehen.
- Anzeigen: Nein.  App-Zugriff: kein Login nötig (alle Funktionen ohne Konto).
- Zielgruppe: 18+. Inhaltsfreigabe: Fragebogen ausfüllen (siehe data-safety-answers.md).
- Datensicherheit: `data-safety-answers.md`.
- Finanzfunktionen: `financial-features-declaration.md` („Cryptocurrency wallet“, non-custodial).
- Regierungs-App / Nachrichten / Gesundheit: Nein.
- Berechtigungen: CAMERA (QR-Scan, optional – kein Pflichtgerätemerkmal), USE_BIOMETRIC/USE_FINGERPRINT, INTERNET, ACCESS_NETWORK_STATE, VIBRATE. Keine sensiblen Berechtigungen (kein SMS, Standort, Kontakte, Speicher, Mikrofon).

## Pflicht-Testphase (privates Entwicklerkonto)
Neue private Konten brauchen vor „Produktion“ einen **geschlossenen Test mit mindestens 12 Testern, die 14 Tage am Stück angemeldet sind** (Google-Hilfe: support.google.com/googleplay/android-developer/answer/14151465). Tester brauchen ein Google-Konto und müssen per E-Mail-Liste oder Google-Gruppe in den Test eingetragen werden. Für 15–20 Tester planen, damit Ausfälle nicht stören. Danach „Zugriff auf Produktion beantragen“ (Fragebogen von Google).

## Reihenfolge
1. Entwicklerkonto + Identitätsprüfung (25 USD einmalig).
2. App anlegen (Name, Sprache EN, kostenlos).
3. App-Inhalte-Erklärungen oben ausfüllen.
4. Store-Eintrag (EN) + Übersetzung DE, Grafiken hochladen.
5. Interner Test (bis 100 Tester, sofort verfügbar) → AAB hochladen, selbst testen.
6. Geschlossener Test: 12+ Tester eintragen, 14 Tage laufen lassen.
7. Produktion beantragen.
