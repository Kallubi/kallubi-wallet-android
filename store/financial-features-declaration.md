# Google Play – Financial features declaration (notes)

> Based on Google Play Help "Provide information for the Financial features declaration" and "Cryptocurrency Exchanges and Software Wallets Policy" (updated October 2026). Checked 9 Nov 2026. Nothing has been submitted. Not legal advice.

## What to select
Play Console → App content → **Financial features** → Trading and funds → **Cryptocurrency wallet** (tick). Do **not** tick "Cryptocurrency exchange": the store build has the swap/Tausch feature hidden; no buying, selling or exchanging of crypto happens in the app.

## Why this app is out of the licensing scope
Google's crypto exchange / software-wallet policy states that **non-custodial wallets are outside its scope**. In the country-specific forms (shown for countries such as EU/EEA, US, UK, Japan, …) pick the additional option:
- ☑ **"I confirm that my app is a non-custodial software wallet."**

Facts that support this (all verified in the code of 1.0.5):
- Seed words and private keys are generated on the device (secure random) and stored only on the device, encrypted with the user's password (AES-256-GCM) and Android Keystore storage.
- No Kallubi server ever receives keys, seeds or passwords. In this build the app contacts no Kallubi server at all.
- Kallubi cannot access, move, freeze or recover user funds. No account, no KYC, no custody, no fiat on-/off-ramp, no purchase, holding or exchange service inside the app.
- Transactions are built and signed on the device and only the finished signed transaction is broadcast.

## Text suggestion for the store listing (description) – already included
"Kallubi is non-custodial software. If you lose your seed words and your phone, your coins cannot be recovered – by anyone." and "…not a bank, an exchange or an investment service."

## Points to re-check before submitting
1. Distribution countries: Google may still ask for more information for countries not on its list. The maintainer can start with a few countries (e.g. Germany) and widen later.
2. Because the future roadmap includes a swap tab (ChangeNOW through a Kallubi proxy), the declaration must be **updated before the swap tab is switched on** in any build (then the "exchange" question must be re-assessed).
3. Developer identity: Play requires a verified developer account (private person is fine for Android; a D-U-N-S number is only needed for organization accounts). The private-account closed-testing rule (12 testers, 14 days) applies – see PLAY-CONSOLE-CHECKLIST.md.
4. Other declarations in the same section: "Mobile payments and digital wallets" is **not** needed (that is for fiat payment wallets). If in doubt, choose only "Cryptocurrency wallet".
