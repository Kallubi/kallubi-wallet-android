import { Hash, LockingScript, P2PKH, PrivateKey, Spend, Transaction, Utils } from '@bsv/sdk'
import { DUST_LIMIT_SATS, MAX_FEE_SATS, MIN_FEE_RATE } from '../config/wallet'
import { estimateSize, feeForSize, isSpendableValue, planCoins, spendableError } from './fee'
import { broadcastTx, fetchAddressesUsed, fetchAddressUtxos, fetchRawTxHexBulk, isPlausibleAddress, Utxo } from './chain'
import { outpoint, pendingRawHex, recordPendingTx, hasPendingFor } from './pending'
import { derivePrivateKey, isValidSecret } from './wallet'
import { chainView, getDeriver, mayHaveBeenBroadcast, pickFresh, rederiveAddress, verifyChangeOutput, type WalletCtx } from './hdChange'
import { collectFunds, noteChangeUsed, type Coin } from './walletFunds'
import { addressNetwork, getNetwork, isValidAddressFor, sdkNetName } from './network'
import { addressErrorCode } from './addressKind'
import { txFromCheckedHex } from './txShape'

export type SendParams = {
  mnemonic: string
  passphrase?: string
  fromAddress: string
  path: string
  /** r22: beim Wiederherstellen gefundene weitere Pfade desselben Seeds (Münzen dort werden mit ausgegeben) */
  extraPaths?: string[]
  toAddress: string
  amountBsv: number
  feeSats?: number
  extra?: { address: string; amountBsv: number }[]
  /** App-gesperrte Coins (Timelock) – dürfen nicht ausgegeben werden */
  reservedSats?: number
  /** Optional: exakt die im Dialog bestätigte Empfängerliste (in sats) */
  recipients?: Recipient[]
  /** r2: im Dialog angezeigte Gebühr – weicht die echte Gebühr der gebauten TX ab, wird NICHT gesendet */
  expectedFeeSats?: number
  /** Gebührensatz (sat/kB oder auto/low/normal/high), nur wenn feeSats fehlt */
  feeRate?: string | number | null
  /** RC2 (M1): Einmal-Kennung der bestätigten Zahlung (newSendTicket beim Öffnen der Bestätigung). Ohne / schon benutzt → nichts wird gesendet. */
  ticket?: string
}

/** r2: Fehler, wenn die Gebühr der gebauten Transaktion nicht der angezeigten entspricht. */
export class FeeChangedError extends Error {
  code = 'FEE_CHANGED'
  constructor(public expected: number, public actual: number) {
    super(`Gebühr hat sich geändert (${expected} → ${actual} sats) – bitte erneut prüfen. Es wurde nichts gesendet.`)
  }
}

/**
 * r2: Wechselgeld/Gebühr der gebauten TX (gleiche Regel wie beim Bauen unten):
 * Rest unter der Staubgrenze wird kein Ausgang und fällt der Gebühr zu.
 */
export function finalizeChange(inputSats: number, outputsSats: number, feeSats: number): { change: number; fee: number } {
  const change = inputSats - outputsSats - feeSats
  if (change < 0) throw new Error('Guthaben reicht nicht (inkl. Gebühr)')
  if (change >= DUST_LIMIT_SATS) return { change, fee: feeSats }
  return { change: 0, fee: inputSats - outputsSats }
}

export type Recipient = { address: string; sats: number }

function privFromMnemonic(mnemonic: string, path: string, passphrase = '', fromAddress?: string): PrivateKey {
  if (!mnemonic || typeof mnemonic !== 'string') {
    throw new Error('Session seed missing – log out and unlock again')
  }
  if (path !== 'wif' && !isValidSecret(mnemonic)) { // r23: auch „electrum:“-Geheimnis
    throw new Error('Seed checksum failed – log out and unlock again')
  }
  // gleiche Ableitung wie Anzeige/Import (wallet.ts) – inkl. Fix sha256(Uint8Array)
  const priv = derivePrivateKey(mnemonic, path, passphrase ?? '')
  if (fromAddress && priv.toPublicKey().toAddress(sdkNetName(getNetwork())) !== fromAddress) {
    throw new Error('Schlüssel passt nicht zur Wallet-Adresse – Senden abgebrochen')
  }
  return priv
}

/** R7: Obergrenze jedes einzelnen Betrags (21 Mio. BSV in Satoshis) – wie Desktop (ui-helpers/wallet-ipc). */
export const MAX_MONEY_SATS = 2_100_000_000_000_000

/** BSV-Betrag (Zahl oder Text, Komma erlaubt) in ganze Satoshis. NaN bei ungültig. */
export function bsvToSats(v: number | string): number {
  let n: number
  if (typeof v === 'number') {
    n = v
  } else {
    // r4: streng – nur Ziffern mit einem Dezimaltrenner und höchstens 8 Nachkommastellen („0x10“, „1e3“, „ 5 BSV“ → ungültig)
    const t = String(v ?? '').trim().replace(',', '.')
    if (!/^(\d+\.?\d{0,8}|\.\d{1,8})$/.test(t)) return NaN
    n = Number(t)
  }
  if (!Number.isFinite(n)) return NaN
  const sats = Math.round(n * 1e8)
  if (sats > MAX_MONEY_SATS) return NaN // R7: mehr als alle BSV der Welt (21 Mio.) ist nie ein gültiger Betrag
  return sats
}

/**
 * r4 (Runde 3): Die FERTIG SIGNIERTE Transaktion noch einmal aus den Bytes lesen und gegen das prüfen, was der Nutzer bestätigt hat:
 * genau diese Eingänge (Ausgang + Sequence), genau diese Ausgänge (Skript + Betrag, in dieser Reihenfolge), Version 1, Sperrzeit 0,
 * jeder Eingang signiert. Fängt Fehler in Bibliothek/Aufbau ab, BEVOR etwas gesendet wird („Es wurde nichts gesendet“).
 */
export function verifyBuiltTx(
  rawHex: string,
  expect: { inputs: { txid: string; vout: number }[]; outputs: { scriptHex: string; sats: number }[] }
): void {
  let tx: Transaction
  try {
    tx = txFromCheckedHex(rawHex)
  } catch {
    throw new Error('Gebaute Transaktion unlesbar – Senden abgebrochen')
  }
  const bad = (what: string) => new Error(`Gebaute Transaktion stimmt nicht mit der Bestätigung überein (${what}) – Senden abgebrochen`)
  if (tx.version !== 1) throw bad('Version')
  if (tx.lockTime !== 0) throw bad('Sperrzeit')
  if (tx.inputs.length !== expect.inputs.length) throw bad('Eingänge')
  tx.inputs.forEach((inp, i) => {
    const e = expect.inputs[i]
    if (String(inp.sourceTXID).toLowerCase() !== e.txid.toLowerCase() || inp.sourceOutputIndex !== e.vout) throw bad('Eingang ' + (i + 1))
    if (inp.sequence !== 0xffffffff) throw bad('Sequence')
    if (!inp.unlockingScript || inp.unlockingScript.chunks.length < 2) throw bad('Signatur fehlt')
  })
  if (tx.outputs.length !== expect.outputs.length) throw bad('Ausgänge')
  tx.outputs.forEach((o, i) => {
    const e = expect.outputs[i]
    if (Number(o.satoshis) !== e.sats || o.lockingScript.toHex() !== e.scriptHex) throw bad('Ausgang ' + (i + 1))
  })
}

/**
 * Prüfung 2026-11 (unabhängige Signaturprüfung, wie Desktop verifySignedInputs): die signierte TX wird aus den BYTES neu gelesen
 * und JEDE Eingangs-Signatur mit dem Skript-Interpreter gegen den EIGENEN (geprüften) Betrag und das EIGENE Sperrskript geprüft.
 * Sighash-Byte muss genau 0x41 (ALL|FORKID) sein, der öffentliche Schlüssel muss zum Sperrskript passen. Sonst Abbruch VOR dem Senden.
 */
export function verifySignedInputs(rawHex: string, sources: { satoshis: number; lockingScriptHex: string }[]): true {
  const bad = (what: string) => new Error(`Signaturprüfung fehlgeschlagen (${what}) – Senden abgebrochen`)
  let tx: Transaction
  try {
    tx = txFromCheckedHex(rawHex)
  } catch {
    throw bad('unlesbar')
  }
  if (!Array.isArray(sources) || sources.length !== tx.inputs.length) throw bad('Eingänge')
  tx.inputs.forEach((inp, i) => {
    const src = sources[i]
    if (!src || !Number.isSafeInteger(src.satoshis) || src.satoshis <= 0 || typeof src.lockingScriptHex !== 'string') throw bad('Quelle ' + (i + 1))
    const chunks = inp.unlockingScript?.chunks ?? []
    if (chunks.length !== 2 || !chunks[0].data || !chunks[1].data) throw bad('Form ' + (i + 1))
    const sig = chunks[0].data
    const pub = chunks[1].data
    if (sig[sig.length - 1] !== 0x41) throw bad('Sighash ' + (i + 1))
    if (pub.length !== 33 || (pub[0] !== 0x02 && pub[0] !== 0x03)) throw bad('Schlüssel ' + (i + 1))
    const pkh = Utils.toHex(Hash.hash160(pub))
    if (src.lockingScriptHex !== '76a914' + pkh + '88ac') throw bad('Schlüssel passt nicht ' + (i + 1))
    const otherInputs = tx.inputs
      .filter((_, j) => j !== i)
      .map((o) => ({ sourceTXID: o.sourceTXID as string, sourceOutputIndex: o.sourceOutputIndex, sequence: o.sequence as number }))
    let ok = false
    try {
      ok = new Spend({
        sourceTXID: inp.sourceTXID as string,
        sourceOutputIndex: inp.sourceOutputIndex,
        sourceSatoshis: src.satoshis,
        lockingScript: LockingScript.fromHex(src.lockingScriptHex),
        transactionVersion: tx.version,
        otherInputs,
        outputs: tx.outputs,
        inputIndex: i,
        unlockingScript: inp.unlockingScript!,
        inputSequence: inp.sequence as number,
        lockTime: tx.lockTime,
      } as any).validate() === true
    } catch {
      ok = false
    }
    if (!ok) throw bad('Eingang ' + (i + 1))
  })
  return true
}

/** r4: Untergrenze der Gebühr gegen die ECHTE Größe der signierten Transaktion (5 % Toleranz für die Signaturlänge). */
export function checkMinFee(rawHexLength: number, feeSats: number): void {
  const size = rawHexLength / 2
  const minFee = Math.floor((size * MIN_FEE_RATE * 0.95) / 1000)
  if (feeSats < minFee) throw new Error(`Gebühr ${feeSats} sats zu niedrig für ${size} Byte (min. ${minFee}) – Senden abgebrochen`)
}

/** Prüft eine Adresse (Base58Check, P2PKH) – streng für das AKTIVE Netz (Mainnet: 1…, Testnet: m…/n…). */
export function isValidAddress(a: string): boolean {
  if (!isPlausibleAddress(String(a ?? '').trim())) return false
  return isValidAddressFor(String(a).trim(), getNetwork())
}

/**
 * Summen für den Bestätigungsdialog UND die Prüfung vor dem Senden.
 * total = Summe ALLER Empfänger + Gebühr.
 */
export function computeTotals(recipients: Recipient[], feeSats: number) {
  if (!recipients.length) throw new Error('Kein Empfänger')
  for (const r of recipients) {
    if (!Number.isInteger(r.sats) || r.sats <= 0) throw new Error('Ungültiger Betrag')
  }
  if (!Number.isInteger(feeSats) || feeSats < 0) throw new Error('Ungültige Gebühr')
  if (feeSats > MAX_FEE_SATS) throw new Error(`Gebühr über Obergrenze (${MAX_FEE_SATS} sats)`)
  const outputsSats = recipients.reduce((s, r) => s + r.sats, 0)
  return { outputsSats, feeSats, totalSats: outputsSats + feeSats }
}

/** Reicht das verfügbare Guthaben (abzgl. gesperrter Coins) für alle Ausgänge + Gebühr? */
export function checkAffordable(balanceSats: number, reservedSats: number, totalSats: number): void {
  const avail = Math.max(0, balanceSats - Math.max(0, reservedSats))
  if (totalSats > avail) {
    throw new Error(
      reservedSats > 0
        ? 'Betrag + Gebühr zu hoch (gesperrte Coins werden nicht ausgegeben)'
        : 'Betrag + Gebühr höher als das Guthaben'
    )
  }
}

/**
 * Quell-Transaktion eines UTXO prüfen. Gibt die ECHTEN Satoshis aus der TX zurück.
 * Wirft, wenn:
 *  - die TX nicht die erwartete txid hat
 *  - der Ausgang nicht existiert
 *  - der Ausgang nicht an UNSERE Adresse geht
 *  - der Betrag nicht mit der Server-Angabe übereinstimmt
 */
export function verifySourceUtxo(rawHex: string, utxo: Utxo, ourAddress: string): { tx: Transaction; satoshis: number } {
  let tx: Transaction
  try {
    tx = Transaction.fromHex(rawHex)
  } catch {
    throw new Error('Quell-Transaktion nicht lesbar')
  }
  const id = String(tx.id('hex')).toLowerCase()
  if (id !== String(utxo.tx_hash).toLowerCase()) {
    throw new Error('Quell-Transaktion passt nicht zur txid – Senden abgebrochen')
  }
  const out = tx.outputs[utxo.tx_pos]
  if (!out) throw new Error('Quell-Ausgang existiert nicht – Senden abgebrochen')
  const expected = new P2PKH().lock(ourAddress).toHex()
  if (out.lockingScript.toHex() !== expected) {
    throw new Error('Quell-Ausgang gehört nicht zu dieser Wallet – Senden abgebrochen')
  }
  const satoshis = Number(out.satoshis)
  if (!Number.isInteger(satoshis) || satoshis <= 0) throw new Error('Ungültiger Betrag in Quell-Transaktion')
  if (satoshis !== utxo.value) {
    throw new Error('Server-Betrag weicht von der Quell-Transaktion ab – Senden abgebrochen')
  }
  return { tx, satoshis }
}

/** Tatsächliche Gebühr = Eingänge − Ausgänge. Wirft bei negativ oder über Obergrenze. */
export function checkActualFee(inputSats: number, outputSats: number, maxFee = MAX_FEE_SATS): number {
  const fee = inputSats - outputSats
  if (!Number.isFinite(fee) || fee < 0) throw new Error('Ausgänge größer als Eingänge')
  if (fee > maxFee) throw new Error(`Gebühr ${fee} sats über Obergrenze ${maxFee} – Senden abgebrochen`)
  return fee
}

/** UTXOs wählen (größte zuerst), bis Ziel erreicht. */
export function selectUtxos<T extends Utxo>(utxos: T[], targetSats: number): { selected: T[]; total: number } {
  const sorted = utxos.filter((u) => isSpendableValue(u.value)).sort((a, b) => b.value - a.value) // r24: nie 1-sat-Münzen
  const selected: T[] = []
  let total = 0
  for (const u of sorted) {
    if (total >= targetSats) break
    selected.push(u)
    total += u.value
  }
  if (total < targetSats) {
    if (utxos.some((u) => !isSpendableValue(u.value) && u.value > 0)) throw spendableError()
    throw new Error('Guthaben reicht nicht (inkl. Gebühr)')
  }
  return { selected, total }
}

/** Immer das Desktop-Gebührenmodul (100 sat/kB + 10 %, mindestens MIN_FEE_SATS). Alter Festwert-Pfad entfernt. */
export function estimateFeeSats(inputCount: number, outputCount = 2, rate?: string | number | null): number {
  return feeForSize(estimateSize(inputCount, outputCount), rate)
}

/** Fee-Schätzung ohne Signatur (für UI): gleiche Münzauswahl wie sendBsv. */
export async function estimateSendFee(
  fromAddress: string,
  amountBsv: number,
  rate?: string | number | null
): Promise<{ feeSats: number; inputs: number }> {
  const amountSats = bsvToSats(amountBsv)
  if (!Number.isFinite(amountSats) || amountSats <= 0) {
    return { feeSats: estimateFeeSats(1, 2, rate), inputs: 1 }
  }
  const utxos = await fetchAddressUtxos(fromAddress)
  if (!utxos.length) return { feeSats: estimateFeeSats(1, 2, rate), inputs: 1 }
  const plan = planCoins(utxos.map((u) => u.value), amountSats, 2, rate)
  return { feeSats: plan.fee, inputs: plan.count }
}

/** Empfängerliste aus den Send-Parametern (Haupt-Empfänger + weitere). */
export function recipientsFromParams(params: Pick<SendParams, 'toAddress' | 'amountBsv' | 'extra'>): Recipient[] {
  const list: Recipient[] = [{ address: String(params.toAddress ?? '').trim(), sats: bsvToSats(params.amountBsv) }]
  for (const x of params.extra ?? []) {
    if (!String(x.address ?? '').trim() && !(Number(x.amountBsv) > 0)) continue // leere Zeile
    list.push({ address: String(x.address ?? '').trim(), sats: bsvToSats(x.amountBsv) })
  }
  return validateRecipients(list)
}

export function validateRecipients(list: Recipient[]): Recipient[] {
  if (!list.length) throw new Error('Kein Empfänger')
  if (list.length > 20) throw new Error('Max. 20 Empfänger')
  const out = list.map((r) => ({ address: String(r.address ?? '').trim(), sats: r.sats }))
  for (const r of out) {
    if (!isValidAddress(r.address)) {
      const other = addressNetwork(r.address);
      if (other && other !== getNetwork()) throw new Error(`Adresse gehört zum anderen Netz (${other === 'test' ? 'Testnet' : 'Mainnet'}): ${r.address}`)
      // RC2 (N2/N3): leer → „Bitte eine Empfänger-Adresse eingeben“ (vorher „Invalid address: (leer)“ im englischen Text);
      // Adresse einer anderen Coin / P2SH → „keine BSV-Adresse“ (gleich wie Desktop normRecipients)
      const code = addressErrorCode(r.address, getNetwork())
      throw new Error(code || ('Ungültige Adresse: ' + r.address))
    }
    if (!Number.isSafeInteger(r.sats) || r.sats <= 0 || r.sats > MAX_MONEY_SATS) throw new Error('Ungültiger Betrag für ' + r.address.slice(0, 10) + '…')
    // R7 (Gleichstand mit Desktop): Beträge unter der Staub-Grenze lehnt das Netz ohnehin ab – lieber sofort und verständlich
    if (r.sats < DUST_LIMIT_SATS) throw new Error('Betrag zu klein (unter ' + DUST_LIMIT_SATS + ' sats): ' + r.address.slice(0, 10) + '…')
  }
  const sum = out.reduce((a, r) => a + r.sats, 0)
  if (!Number.isSafeInteger(sum) || sum > MAX_MONEY_SATS) throw new Error('Gesamtbetrag ungültig')
  return out
}

/**
 * RC2 (M1, 1.12.2026): Einmal-Kennung für EINE bestätigte Zahlung – wie Desktop `prepared` (main.js: „nur einmal verwendbar“).
 * Die Bestätigung (Senden „Prüfen“, Tausch „Bezahlen“) holt eine neue Kennung; sendBsv verbraucht sie SOFORT beim Aufruf.
 * Ein zweiter Aufruf mit derselben Kennung (Doppeltipp, zweites Fingerabdruck-Fenster) sendet NICHTS:
 * „Keine passende vorbereitete Transaktion – bitte erneut „Senden““ (gleicher Text wie Desktop).
 * Es gibt immer nur EINE gültige Kennung (eine neue Bestätigung macht die alte ungültig – wie Desktop).
 */
let currentTicket: string | null = null
let ticketSeq = 0
export function newSendTicket(): string {
  ticketSeq += 1
  currentTicket = 'st' + Date.now().toString(36) + '-' + ticketSeq
  return currentTicket
}
function takeSendTicket(t: unknown): void {
  if (typeof t !== 'string' || !t || t !== currentTicket) throw new Error('Keine passende vorbereitete Transaktion – bitte erneut „Senden“')
  currentTicket = null
}

/** r4 (Runde 4): Senden nacheinander – zwei gleichzeitige Aufrufe (Doppeltipp, Swap + Senden) dürfen nie dieselbe Wechselgeld-Adresse/dieselben Münzen wählen. */
let sendChain: Promise<unknown> = Promise.resolve()
export function sendBsv(params: SendParams): Promise<{ txid: string; feeSats: number; totalSats: number }> {
  try { takeSendTicket(params?.ticket) } catch (e) { return Promise.reject(e) }
  const run = sendChain.then(() => sendBsvLocked(params), () => sendBsvLocked(params))
  sendChain = run.catch(() => undefined)
  return run
}

async function sendBsvLocked(
  params: SendParams
): Promise<{ txid: string; feeSats: number; totalSats: number }> {
  const recipients = params.recipients?.length ? validateRecipients(params.recipients) : recipientsFromParams(params)
  const priv = privFromMnemonic(params.mnemonic, params.path, params.passphrase ?? '', params.fromAddress)
  const outputs = recipients.length

  // r4 (Runde 4): Münzen von ALLEN eigenen Adressen (Empfang + Wechselgeld-Kette …/1/i); Kette frisch durchsucht (Netzfehler = Abbruch)
  const ctx: WalletCtx = { mnemonic: params.mnemonic, passphrase: params.passphrase ?? '', path: params.path, address: params.fromAddress, net: getNetwork(), extraPaths: params.extraPaths }
  const funds = await collectFunds(ctx, { discover: true, strict: true })
  // r24: 1-sat-Münzen (mögliche Ordinals) nie ausgeben – weder für Betrag noch Gebühr (gleich wie Desktop prepareSend)
  const utxos = funds.coins.filter((u) => isSpendableValue(u.value))
  if (!utxos.length) {
    if (funds.coins.length) throw spendableError()
    throw new Error('Keine ausgebbaren Coins (UTXOs) gefunden')
  }
  const balance = utxos.reduce((s, u) => s + u.value, 0)
  const hadOrdinal = funds.coins.some((u) => !isSpendableValue(u.value) && u.value > 0)
  // r24: reicht es nur MIT 1-sat-Münzen nicht → klare Meldung „nicht genug ausgebbares Guthaben“ (gleich wie Desktop)
  const spendGuard = <T,>(fn: () => T): T => {
    try { return fn() } catch (e: any) {
      if (hadOrdinal && (e?.code === 'INSUFFICIENT' || /^(Guthaben reicht nicht|Betrag \+ Gebühr höher)/.test(String(e?.message)))) throw spendableError()
      throw e
    }
  }

  let feeSats: number
  let selected: typeof utxos
  if (params.feeSats && params.feeSats > 0) {
    feeSats = Math.round(params.feeSats)
    const totals = computeTotals(recipients, feeSats)
    spendGuard(() => checkAffordable(balance, params.reservedSats ?? 0, totals.totalSats))
    selected = spendGuard(() => selectUtxos(utxos, totals.totalSats)).selected
  } else {
    const outputsSatsOnly = recipients.reduce((a, r) => a + r.sats, 0)
    const plan = spendGuard(() => planCoins(utxos.map((u) => u.value), outputsSatsOnly, outputs, params.feeRate ?? 'auto'))
    feeSats = plan.fee
    computeTotals(recipients, feeSats)
    spendGuard(() => checkAffordable(balance, params.reservedSats ?? 0, outputsSatsOnly + feeSats))
    selected = [...utxos].sort((a, b) => b.value - a.value).slice(0, plan.count)
  }
  const { outputsSats } = computeTotals(recipients, feeSats)
  const view = chainView(ctx)

  // Quell-Transaktionen holen (eigene, gerade gesendete TX aus dem Speicher)
  const need = selected.filter((u) => !pendingRawHex(u.tx_hash)).map((u) => u.tx_hash)
  const fetched = need.length ? await fetchRawTxHexBulk(need) : new Map<string, string>()

  // Jeder Eingang bekommt den Schlüssel SEINER Adresse (Empfang oder Wechselgeld-Kette); Quell-Ausgang wird gegen DIESE Adresse geprüft
  // r22: auch Münzen auf gemerkten Pfaden (andere Wallet-Arten/Konten) – Schlüssel aus dem Seed, Adresse wird gegengeprüft
  const keyFor = (c: Coin): PrivateKey => {
    if (c.address === params.fromAddress) return priv
    // r24: auch Münzen aus der Konto-Suche (Seed-Wallets) – Schlüssel aus dem Seed, Adresse wird unten gegengeprüft
    if (!view && (params.path === 'wif' || !params.mnemonic)) throw new Error('Quell-Ausgang gehört nicht zu dieser Wallet – Senden abgebrochen')
    const k = (view ? view.d : getDeriver(params.mnemonic, params.passphrase ?? '', getNetwork())).privateKey(c.path)
    if (k.toPublicKey().toAddress(sdkNetName(getNetwork())) !== c.address) throw new Error('Schlüssel passt nicht zur Wallet-Adresse – Senden abgebrochen')
    return k
  }
  const tx = new Transaction()
  tx.lockTime = 0
  let inputSats = 0
  for (const u of selected) {
    const raw = pendingRawHex(u.tx_hash) ?? fetched.get(u.tx_hash.toLowerCase())
    if (!raw) throw new Error('Quell-Transaktion fehlt')
    const { tx: sourceTransaction, satoshis } = verifySourceUtxo(raw, u, u.address)
    inputSats += satoshis
    tx.addInput({
      sourceTXID: u.tx_hash,
      sourceOutputIndex: u.tx_pos,
      sourceTransaction,
      unlockingScriptTemplate: new P2PKH().unlock(keyFor(u)),
      sequence: 0xffffffff,
    })
  }
  for (const r of recipients) {
    tx.addOutput({ satoshis: r.sats, lockingScript: new P2PKH().lock(r.address) })
  }
  const change = inputSats - outputsSats - feeSats
  if (change < 0) throw new Error('Guthaben reicht nicht (inkl. Gebühr)')
  let changeIndex: number | null = null
  // Wechselgeld: HD-Wallets → FRISCHE Adresse der Wechselgeld-Kette (nie benutzt, einzeln geprüft); sonst (WIF/Kallubi/Einzeladresse) die Sendeadresse
  let changeAddr = params.fromAddress
  let changeSel: { index: number; path: string; address: string } | null = null
  if (change >= DUST_LIMIT_SATS) {
    if (view && funds.change) {
      changeSel = await pickFresh({
        view,
        persisted: funds.change.persisted,
        usedMax: funds.change.usedMax,
        isUsed: fetchAddressesUsed,
        hasPending: hasPendingFor,
      })
      changeAddr = changeSel.address
      if (recipients.some((r) => r.address === changeAddr)) throw new Error('Ein Empfänger ist die eigene Wechselgeld-Adresse – Senden abgebrochen')
    }
    changeIndex = tx.outputs.length
    tx.addOutput({ satoshis: change, lockingScript: new P2PKH().lock(changeAddr) })
  }
  const outSum = tx.outputs.reduce((s, o) => s + Number(o.satoshis ?? 0), 0)
  // Staub-Wechselgeld (< DUST_LIMIT_SATS) fällt der Gebühr zu – trotzdem nie über die Obergrenze
  const actualFee = checkActualFee(inputSats, outSum)
  // r2: angezeigte Gebühr muss exakt der echten Gebühr entsprechen (vor dem Signieren prüfen)
  if (params.expectedFeeSats != null && actualFee !== Math.round(params.expectedFeeSats)) {
    throw new FeeChangedError(Math.round(params.expectedFeeSats), actualFee)
  }

  await tx.sign()
  const rawHex = tx.toHex()
  // r4 (Runde 3): signierte Bytes gegen die bestätigten Empfänger/Beträge/Eingänge prüfen (vor dem Senden)
  verifyBuiltTx(rawHex, {
    inputs: selected.map((u) => ({ txid: u.tx_hash, vout: u.tx_pos })),
    outputs: [
      ...recipients.map((r) => ({ scriptHex: new P2PKH().lock(r.address).toHex(), sats: r.sats })),
      ...(changeIndex != null ? [{ scriptHex: new P2PKH().lock(changeAddr).toHex(), sats: change }] : []),
    ],
  })
  // Prüfung 2026-11: jede Signatur separat gegen eigenen (geprüften) Betrag + eigenes Sperrskript prüfen (BIP143/FORKID, 0x41)
  verifySignedInputs(rawHex, selected.map((u) => ({ satoshis: u.value, lockingScriptHex: new P2PKH().lock(u.address).toHex() })))
  // r4 (Runde 4): der Wechselgeld-Ausgang muss an die SEPARAT neu aus dem Seed abgeleitete Adresse gehen (und nicht an einen Empfänger)
  if (changeSel) {
    verifyChangeOutput(rawHex, { rederive: rederiveAddress(ctx), path: changeSel.path, address: changeSel.address, recipientCount: recipients.length, changeSats: change })
  }
  checkMinFee(rawHex.length, actualFee) // vor dem Senden: nie eine Transaktion senden, die der Knoten wegen zu niedriger Gebühr ablehnt/hängen lässt
  let txid: string
  try {
    txid = await broadcastTx(rawHex)
  } catch (e) {
    // Zähler rückt vor, wenn die TX im Netz sein KÖNNTE (unklar). Klar abgelehnt = nie gesendet = kein Vorrücken.
    if (changeSel && view && mayHaveBeenBroadcast(e)) await noteChangeUsed(view.chainId, changeSel.index)
    throw e
  }
  if (changeSel && view) await noteChangeUsed(view.chainId, changeSel.index) // angenommen → diese Adresse nie wieder verwenden

  // Lokal merken (bis der Datendienst nachzieht): je Quell-Adresse die verbrauchten Münzen, das Wechselgeld an der WECHSELGELD-Adresse
  const bySource = new Map<string, string[]>()
  for (const u of selected) bySource.set(u.address, [...(bySource.get(u.address) ?? []), outpoint(u.tx_hash, u.tx_pos)])
  for (const [address, spent] of bySource) {
    recordPendingTx({
      txid, rawHex, address, spent,
      change: changeIndex != null && address === changeAddr ? { tx_pos: changeIndex, value: change } : undefined,
      sentSats: outputsSats, feeSats: actualFee,
    })
  }
  if (changeIndex != null && !bySource.has(changeAddr)) {
    recordPendingTx({ txid, rawHex, address: changeAddr, spent: [], change: { tx_pos: changeIndex, value: change }, sentSats: outputsSats, feeSats: actualFee })
  }
  return { txid, feeSats: actualFee, totalSats: outputsSats + actualFee }
}
