# Privacy Policy – Kallubi Wallet (Android)

> Not legal advice. Google Play requires this policy at a public URL before upload.

**Last updated:** 22 December 2026  ·  **App version:** 1.0.5  ·  **Package:** de.kallubi.wallet

## 1. Who is responsible
The controller under the GDPR is the operator of Kallubi Wallet.
E-mail: Kallubi@proton.me

## 2. The short version
- Kallubi Wallet is **non-custodial**. Your seed words, private keys and password are created and stored **only on your phone**. We never receive them and we cannot recover them.
- There is **no account, no sign-up, no advertising, no analytics and no crash-report upload** in the app.
- The app contacts **no Kallubi server** in this version. To show balances and to send a payment it contacts a **public blockchain data service** (a third-party provider). That provider sees public blockchain data and your IP address (see section 4).

## 3. Data that stays on your phone
| Data | Purpose | Where / how protected |
|---|---|---|
| Wallet(s): name, address, derivation path, encrypted seed | Run your wallet | Android secure storage (Keystore-backed). The seed is additionally encrypted with your password (AES-256-GCM, key derived with PBKDF2). |
| Address book (names + addresses) | Convenience | Android secure storage, per network |
| Settings: language, advanced mode, auto-lock time, scan depth, network (mainnet/testnet) | Remember your choices | Android secure storage |
| Recently sent transactions (id, signed transaction, which coins were spent) | Show correct balance right after sending | Kept in the app's memory on the device only; gone when the app is closed |
| Timelock entries (advanced feature: amount, address, unlock date) | Remember app-side locks | Android secure storage |
| Optional biometric unlock | Unlock faster | Handled by Android. The app never receives your fingerprint or face data. |

Android cloud backup of app data is switched off. Uninstalling the app or clearing its data deletes this data. **Without your seed words your coins cannot be recovered.**

## 4. Data sent over the internet
To work, the app sends requests over an encrypted connection (HTTPS) to a third-party **blockchain data service**:
- **Public wallet addresses** (to read balance, unspent coins and history),
- **Transaction IDs** and requests for **transactions** (to check the coins you spend),
- **The finished, signed transaction** (to broadcast your payment to the network),
- a request for the **BSV/USD exchange rate** (display only; not sent on Testnet),
- and, as with every internet request, your **IP address** and technical request data (e.g. app/OS user agent).

The app **never** sends your seed words, private keys, password or address book to anyone. Blockchain transactions are **public and permanent**; once broadcast they cannot be deleted by anyone.

When you tap "open in explorer", your browser opens a block explorer website. That website has its own privacy policy.


## 5. Permissions
- **Camera** – only to scan QR codes with addresses. Images are processed on the device and never stored or sent.
- **Biometrics** – only to ask Android to unlock the app.
- **Internet / network state** – for the requests in section 4.
- **Vibration** – small feedback.

## 6. Clipboard
When you copy an address, it is cleared from the clipboard after 60 seconds if it is still there. Seed words and keys cannot be copied inside the app.

## 7. Legal basis (GDPR)
Processing of data in section 4 is necessary to provide the functions you request (Art. 6(1)(b) GDPR) and, for technical transmission such as the IP address, our legitimate interest in a working app (Art. 6(1)(f) GDPR). We do not use the data for advertising or profiling and do not sell it.

## 8. Your rights
You have the right to access, rectification, erasure, restriction, data portability and objection (Art. 15–21 GDPR) and to complain to a supervisory authority. Because we do not collect or store personal data about you on our own servers, we usually have nothing to give out or delete – the data on your phone is under your control. Contact: Kallubi@proton.me.

## 9. Children
The app is not directed at children under 18.

## 10. Changes
If the app starts to contact additional servers (for example an own Kallubi node), this policy will be updated first and the change will be described in the release notes.
