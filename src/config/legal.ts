import { isExtraLang, xl } from '@/locales/langs';
/**
 * r4 – Haftungs-Hinweis (EN + DE) für die App ("Einstellungen → Rechtliches") und – als gleicher Text – für die
 * Download-Seite (DISCLAIMER-download-page.md). Keine Rechtsberatung: vor Veröffentlichung juristisch prüfen lassen.
 */
export const DISCLAIMER_VERSION = 1;
export const SUPPORT_X_URL = 'https://x.com/KallubiBSV';
export const SUPPORT_REPLY_HOURS = 24;
export const SOURCE_LICENSE = 'Apache-2.0';
/** Öffentlicher Quellcode: Adresse hier eintragen, sobald der Maintainer das Repository veröffentlicht (leer = Link wird nicht angezeigt). */
export const SOURCE_URL = '';
/** SHA-256 des Signatur-Zertifikats der Release-APK (öffentlich; zum Vergleich mit `apksigner verify --print-certs`). */
export const RELEASE_CERT_SHA256 = '84c20351bcb594a5e8a1dbd88fca9e047c411aed1d355a879b3aa1aa9ce64194';

export type LegalPoint = { title: string; body: string };
export const LEGAL: Record<'EN' | 'DE', { heading: string; intro: string; points: LegalPoint[]; accept: string; readAgain: string; beta: string }> = {
  EN: {
    heading: 'Please read before you use Kallubi Wallet',
    intro: 'Kallubi Wallet is open-source software. It is a beta release and is provided to you as it is. Real money is at stake, so please read these points once. It is not affiliated with the BSV Association. Nothing in this app is financial, legal or tax advice.',
    points: [
      { title: 'As is, no warranty', body: 'The app is provided "as is", without any warranty. Bugs are possible. Use it entirely at your own risk. To the extent the law allows, the author is not liable for losses, including lost, stolen or unreachable coins.' },
      { title: 'You hold the keys', body: 'Kallubi is non-custodial. Your seed words and keys stay on your phone. Kallubi never has access to your keys or your funds and cannot recover, reverse or freeze anything.' },
      { title: 'Your seed is your responsibility', body: 'You alone are responsible for your seed words and your backup. If you lose them and your phone, the coins are gone for good. Never share them with anyone, and Kallubi will never ask for them.' },
      { title: 'Transactions cannot be undone', body: 'Check the address and amount before every send. Network fees are paid to miners and are not refundable.' },
      { title: 'Savings vault is app-only', body: 'The savings vault lock works only inside this app. It is not a lock on the blockchain. If you restore your seed words in another wallet or reinstall the app, the coins can be spent right away.' },
      { title: 'Swaps are third-party services', body: 'Buying or selling BSV is done by third-party services (ChangeNOW for buying, and where offered, Exolix for selling), not by Kallubi. Their terms, rates, fees, limits, delays and identity or anti-money-laundering (AML) checks apply, and they may hold or refuse a transaction. They are solely responsible for their service. Kallubi only passes your request on and is not a party to the trade.' },
      { title: 'Prices are estimates', body: 'Fiat values (EUR/USD) are only an estimate from a public price source and may be wrong or delayed.' },
      { title: 'Beta software', body: 'This version is a beta. Start with small amounts and test restore and send before you trust it with more.' },
    ],
    accept: 'I have read and understood this and I use Kallubi Wallet at my own risk.',
    readAgain: 'Legal notice',
    beta: 'Beta',
  },
  DE: {
    heading: 'Bitte vor der Nutzung der Kallubi Wallet lesen',
    intro: 'Die Kallubi Wallet ist Open-Source-Software. Dies ist eine Beta-Version und wird dir so bereitgestellt, wie sie ist. Es geht um echtes Geld, deshalb lies bitte einmal diese Punkte. Sie ist nicht mit der BSV Association verbunden. Nichts in dieser App ist eine Finanz-, Rechts- oder Steuerberatung.',
    points: [
      { title: 'Wie besehen, keine Gewährleistung', body: 'Die App wird „wie besehen“ ohne jede Gewährleistung bereitgestellt. Fehler sind möglich. Die Nutzung erfolgt ausschließlich auf eigenes Risiko. Soweit gesetzlich zulässig, haftet der Autor nicht für Verluste, auch nicht für verlorene, gestohlene oder nicht erreichbare Coins.' },
      { title: 'Du hast die Schlüssel', body: 'Kallubi verwahrt nichts für dich (non-custodial). Deine Seed-Wörter und Schlüssel bleiben auf deinem Handy. Kallubi hat nie Zugriff auf deine Schlüssel oder dein Guthaben und kann nichts wiederherstellen, rückgängig machen oder sperren.' },
      { title: 'Dein Seed liegt in deiner Verantwortung', body: 'Du allein bist für deine Seed-Wörter und dein Backup verantwortlich. Verlierst du sie und dein Handy, sind die Coins endgültig weg. Gib sie niemandem weiter. Kallubi fragt nie danach.' },
      { title: 'Transaktionen sind endgültig', body: 'Prüfe vor jedem Senden Adresse und Betrag. Netzwerkgebühren gehen an die Miner und werden nicht erstattet.' },
      { title: 'Spar-Tresor gilt nur in der App', body: 'Die Sperre des Spar-Tresors gilt nur in dieser App. Sie ist keine Sperre auf der Blockchain. Gibst du deine Seed-Wörter in einer anderen Wallet ein oder installierst die App neu, sind die Coins sofort ausgebbar.' },
      { title: 'Tauschen läuft über Drittanbieter', body: 'Kauf und Verkauf von BSV übernehmen Drittanbieter (ChangeNOW für den Kauf, wo angeboten Exolix für den Verkauf), nicht Kallubi. Es gelten deren Bedingungen, Kurse, Gebühren, Limits, Wartezeiten sowie Identitäts- und Geldwäsche-Prüfungen (AML). Sie können eine Transaktion zurückhalten oder ablehnen. Für ihren Dienst sind allein sie verantwortlich. Kallubi leitet nur deine Anfrage weiter und ist nicht Partei des Geschäfts.' },
      { title: 'Kurse sind Schätzungen', body: 'Fiat-Werte (EUR/USD) sind nur eine Schätzung aus einer öffentlichen Preisquelle und können falsch oder verspätet sein.' },
      { title: 'Beta-Software', body: 'Diese Version ist eine Beta. Beginne mit kleinen Beträgen und teste Wiederherstellen und Senden, bevor du ihr mehr anvertraust.' },
    ],
    accept: 'Ich habe das gelesen und verstanden und nutze die Kallubi Wallet auf eigenes Risiko.',
    readAgain: 'Rechtliches',
    beta: 'Beta',
  },
};

/** Markdown für die Download-Seite (aus denselben Texten, damit App und Webseite nie auseinanderlaufen). */
export function disclaimerMarkdown(): string {
  const block = (l: 'EN' | 'DE') => {
    const d = LEGAL[l];
    return `## ${d.heading}\n\n${d.intro}\n\n${d.points.map((p) => `- **${p.title}.** ${p.body}`).join('\n')}\n`;
  };
  return block('EN') + '\n---\n\n' + block('DE');
}

/** i18n-105: legal texts in the chosen language; additional languages from src/locales/langs.ts, English if a text is missing. */
export function legalFor(lang: string): (typeof LEGAL)['EN'] {
  if (lang === 'DE') return LEGAL.DE;
  if (!isExtraLang(lang)) return LEGAL.EN;
  const en = LEGAL.EN;
  return {
    heading: xl(lang, 'legal.heading', en.heading),
    intro: xl(lang, 'legal.intro', en.intro),
    points: en.points.map((p, i) => ({ title: xl(lang, `legal.p${i + 1}T`, p.title), body: xl(lang, `legal.p${i + 1}B`, p.body) })),
    accept: xl(lang, 'legal.accept', en.accept),
    readAgain: xl(lang, 'legal.readAgain', en.readAgain),
    beta: xl(lang, 'legal.beta', en.beta),
  };
}
