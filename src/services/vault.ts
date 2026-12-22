/**
 * r4 – Spar-Tresor (früher „Timelock“). REINE Logik, getestet in tests/vault.test.ts.
 *
 * WICHTIG (ehrlich): Die Sperre gilt NUR in dieser App. Sie steht NICHT auf der Blockchain. Wer die Seed-Wörter
 * in einer anderen Wallet eingibt oder die App neu installiert, kann die Coins sofort ausgeben.
 * Der Tresor schützt vor spontanem Ausgeben mit DIESER App (Impulskäufe, Übereifer), nicht vor Angreifern.
 */
import type { AppLock } from './lockTypes';
import { cleanText } from './textClean';

export const EARLY_COOLDOWN_HOURS = 24;
export const DAY_MS = 86_400_000;

export type VaultPreset = { id: '1w' | '1m' | '3m' | '6m' | '1y'; days: number };
export const PRESETS: VaultPreset[] = [
  { id: '1w', days: 7 },
  { id: '1m', days: 30 },
  { id: '3m', days: 91 },
  { id: '6m', days: 182 },
  { id: '1y', days: 365 },
];

export function unlockFromPreset(days: number, nowMs = Date.now()): number {
  return Math.floor((nowMs + days * DAY_MS) / 1000);
}

/** „2026-12-31“ (+ Uhrzeit 00:00 lokal) → Unix-Sekunden; ungültig → null. */
export function parseDateInput(text: string): number | null {
  const t = String(text).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (!iso && !de) return null;
  const [y, mo, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(de![3]), Number(de![2]), Number(de![1])];
  const dt = new Date(y, mo - 1, d, 12, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return Math.floor(dt.getTime() / 1000);
}

/**
 * UI-Fix 2.12. (Karls Freigabe): Eigenes Datum + Uhrzeit. Uhrzeit „HH:MM“ (24 h, lokal); leer = 12:00 wie bisher.
 * Ungültig → null.
 */
export function parseDateTimeInput(dateText: string, timeText: string): number | null {
  const base = parseDateInput(dateText);
  if (base == null) return null;
  const tt = String(timeText ?? '').trim();
  if (!tt) return base;
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(tt);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  const d = new Date(base * 1000);
  d.setHours(h, mi, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/** Frühestes Ende ab jetzt: 1 Minute (Karls Freigabe 2.12., z. B. zum Testen; vorher 1 Stunde). */
export const VAULT_MIN_LEAD_MS = 60_000;

export type VaultInput = { name: string; sats: number; unlockUnix: number; goalSats?: number | null };
export function validateVault(i: VaultInput, spendableSats: number, nowMs = Date.now()): { name: string; sats: number; unlockUnix: number; goalSats?: number } {
  const name = cleanText(i.name, 40);
  if (!Number.isSafeInteger(i.sats) || i.sats < 1000) throw new Error('VAULT_AMOUNT');
  if (i.sats > spendableSats) throw new Error('VAULT_TOO_MUCH');
  if (!Number.isFinite(i.unlockUnix) || i.unlockUnix * 1000 < nowMs + VAULT_MIN_LEAD_MS) throw new Error('VAULT_DATE');
  if (i.unlockUnix * 1000 > nowMs + 20 * 365 * DAY_MS) throw new Error('VAULT_DATE_FAR');
  let goal: number | undefined;
  if (i.goalSats != null && i.goalSats > 0) {
    if (!Number.isSafeInteger(i.goalSats) || i.goalSats < i.sats) throw new Error('VAULT_GOAL');
    goal = i.goalSats;
  }
  return { name: name || 'Tresor', sats: i.sats, unlockUnix: Math.floor(i.unlockUnix), ...(goal ? { goalSats: goal } : {}) };
}

export type Remaining = { done: boolean; days: number; hours: number; minutes: number; totalMs: number };
export function remaining(unlockUnix: number, nowMs = Date.now()): Remaining {
  const ms = unlockUnix * 1000 - nowMs;
  if (ms <= 0) return { done: true, days: 0, hours: 0, minutes: 0, totalMs: 0 };
  const mins = Math.ceil(ms / 60000);
  return { done: false, days: Math.floor(mins / 1440), hours: Math.floor((mins % 1440) / 60), minutes: mins % 60, totalMs: ms };
}

/** 0…1: wie weit die Zeit verstrichen ist (für den Fortschrittsbalken). */
export function timeProgress(createdAtMs: number, unlockUnix: number, nowMs = Date.now()): number {
  const total = unlockUnix * 1000 - createdAtMs;
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - createdAtMs) / total));
}
export function goalProgress(lockedSats: number, goalSats?: number): number | null {
  return goalSats && goalSats > 0 ? Math.min(1, lockedSats / goalSats) : null;
}

export type ReleaseState = 'locked' | 'cooling' | 'ready';
/** Freigabe möglich: nach Ablauf – ODER 24 h nach einer vorzeitigen Anfrage („Abkühlzeit“ gegen Impulse). */
export function releaseState(l: Pick<AppLock, 'unlockUnix' | 'earlyRequestedAt'>, nowMs = Date.now()): ReleaseState {
  if (nowMs >= l.unlockUnix * 1000) return 'ready';
  if (l.earlyRequestedAt && nowMs >= l.earlyRequestedAt + EARLY_COOLDOWN_HOURS * 3_600_000) return 'ready';
  if (l.earlyRequestedAt) return 'cooling';
  return 'locked';
}
export function coolingLeftMs(l: Pick<AppLock, 'earlyRequestedAt'>, nowMs = Date.now()): number {
  if (!l.earlyRequestedAt) return 0;
  return Math.max(0, l.earlyRequestedAt + EARLY_COOLDOWN_HOURS * 3_600_000 - nowMs);
}

/** Nachlegen: nur MEHR sperren (nie weniger), und nur bis zum ausgebbaren Betrag. */
export function topUp(l: AppLock, addSats: number, spendableSats: number): AppLock {
  if (l.status !== 'active') throw new Error('VAULT_CLOSED');
  if (!Number.isSafeInteger(addSats) || addSats < 1) throw new Error('VAULT_AMOUNT');
  if (addSats > spendableSats) throw new Error('VAULT_TOO_MUCH');
  return { ...l, sats: l.sats + addSats };
}
export const requestEarly = (l: AppLock, nowMs = Date.now()): AppLock => (l.status === 'active' && !l.earlyRequestedAt ? { ...l, earlyRequestedAt: nowMs } : l);
export const cancelEarly = (l: AppLock): AppLock => {
  const { earlyRequestedAt: _drop, ...rest } = l;
  return rest as AppLock;
};
/** Freigeben (nur wenn releaseState = ready), sonst Fehler. */
export function release(l: AppLock, nowMs = Date.now()): AppLock {
  if (l.status !== 'active') throw new Error('VAULT_CLOSED');
  if (releaseState(l, nowMs) !== 'ready') throw new Error('VAULT_LOCKED');
  return { ...l, status: 'released', releasedAt: nowMs };
}

/** Der gesperrte Betrag darf nie höher sein als das Guthaben – sonst Hinweis (z. B. anderswo ausgegeben). */
export function exceedsBalance(lockedSats: number, balanceSats: number | null): boolean {
  return balanceSats != null && lockedSats > balanceSats;
}

/** Ausgebbar = Guthaben − gesperrt (nie negativ). Wird auch vom Senden-Bildschirm genutzt. */
export function spendable(balanceSats: number | null, lockedSats: number): number | null {
  return balanceSats == null ? null : Math.max(0, balanceSats - lockedSats);
}

/** Der ehrliche Pflichttext (EN/DE) – im Test wird geprüft, dass die Kernaussagen enthalten sind. */
export const HONEST_NOTE = {
  EN: 'This lock works only inside this app. It is not on the blockchain. If you restore your seed words in another wallet, or reinstall the app, the coins can be spent right away. It protects you from spending on impulse with this app, not from someone who has your seed words.',
  DE: 'Diese Sperre gilt nur in dieser App. Sie steht nicht auf der Blockchain. Wenn du deine Seed-Wörter in einer anderen Wallet eingibst oder die App neu installierst, sind die Coins sofort ausgebbar. Sie schützt dich vor spontanem Ausgeben mit dieser App, nicht vor jemandem, der deine Seed-Wörter hat.',
};
