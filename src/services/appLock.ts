/**
 * 1.0.4 (Karl 11.12.2026): App-Wechsel-Sperre wie bei HandCash.
 * Sobald eine entsperrte Wallet in den Hintergrund geht (andere App, Startbildschirm, Bildschirm aus, Anruf),
 * wird sie SOFORT gesperrt – beim Zurückkommen ist PIN / Biometrie / Passwort nötig.
 *
 * Ausnahmen (nur App-eigene System-Dialoge, die Android kurz „in den Hintergrund“ schickt):
 *  - Datei-Auswahl (Import), Ordner-Auswahl zum Speichern (SAF), Teilen-Menü
 *  - Kamera-Berechtigung für den QR-Scanner
 *  - Biometrie-Abfrage (Fingerabdruck/Gesicht) – sonst Endlosschleife
 *  - Paket-Installation des In-App-Updates
 * Diese Aufrufe laufen über withSystemDialog(). Die Ausnahme gilt höchstens EXTERNAL_GUARD_MAX_MS lang
 * (falls ein Dialog hängt oder der Nutzer von dort aus die App wechselt) und endet beim Zurückkehren.
 * Vor einer Wallet / PIN (Erstellen, Wiederherstellen, Seed-Anzeige direkt nach dem Erstellen) wird nichts gesperrt.
 *
 * Reine Logik ohne React-Native-Importe → mit node:test prüfbar.
 */

/** Längste erlaubte Zeit in einem App-eigenen System-Dialog ohne neue Sperre (2 Minuten). */
export const EXTERNAL_GUARD_MAX_MS = 120_000;

export type SystemDialog = 'file-picker' | 'folder-save' | 'share' | 'camera-permission' | 'biometric' | 'installer';

type Guard = { id: number; kind: SystemDialog; since: number };
let guards: Guard[] = [];
let nextId = 1;
let clock: () => number = () => Date.now();

/** Nur für Tests: Uhr ersetzen / Zustand zurücksetzen. */
export function __setClock(fn: () => number): void { clock = fn; }
export function __resetGuards(): void { guards = []; nextId = 1; clock = () => Date.now(); }

/** Ausnahme manuell setzen; gibt eine Freigabe-Funktion zurück (mehrfach aufrufbar, wirkt nur einmal). */
export function suspendAutoLock(kind: SystemDialog): () => void {
  const g: Guard = { id: nextId++, kind, since: clock() };
  guards.push(g);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    guards = guards.filter((x) => x.id !== g.id);
  };
}

/** Läuft gerade ein App-eigener System-Dialog (und ist er nicht älter als EXTERNAL_GUARD_MAX_MS)? */
export function systemDialogActive(now: number = clock()): boolean {
  guards = guards.filter((g) => now - g.since < EXTERNAL_GUARD_MAX_MS); // abgelaufene Ausnahmen räumen sich selbst auf
  return guards.length > 0;
}

/** Welche Dialoge gerade offen sind (nur Anzeige/Tests). */
export function activeSystemDialogs(now: number = clock()): SystemDialog[] {
  return systemDialogActive(now) ? guards.map((g) => g.kind) : [];
}

/** Einen App-eigenen System-Dialog ausführen, ohne dass die App-Wechsel-Sperre auslöst. */
export async function withSystemDialog<T>(kind: SystemDialog, fn: () => Promise<T>): Promise<T> {
  const release = suspendAutoLock(kind);
  try {
    return await fn();
  } finally {
    release();
  }
}

export type LockContext = {
  /** Ist gerade eine Wallet entsperrt? */
  hasSession: boolean;
  /** Erststart: neue Wallet zeigt gerade ihre Seed-Wörter (vor der Sicherung) – nicht wegsperren */
  onboarding: boolean;
  /** Gewählte Auto-Sperre in Minuten (0 = nur beim Verlassen der App) */
  autoLockMin: number;
};

export type LifecycleDecision = 'lock' | 'keep';

/**
 * Zustandsautomat für Hintergrund/Vordergrund. Entscheidet beim Wechsel in den Hintergrund
 * (sofort sperren, bevor Android ein Vorschaubild macht und bevor der Nutzer zurückkommt) und beim
 * Zurückkehren (Absicherung, falls die Sitzung erst im Hintergrund entstand oder ein Dialog zu lange offen war).
 */
export function createRelock(now: () => number = () => clock()) {
  let bgAt: number | null = null;
  let bgSuppressed = false;
  return {
    onBackground(ctx: LockContext): LifecycleDecision {
      if (bgAt != null) return 'keep'; // doppelte Meldung (z. B. inactive → background) ignorieren
      bgAt = now();
      bgSuppressed = systemDialogActive(bgAt);
      if (!ctx.hasSession || ctx.onboarding || bgSuppressed) return 'keep';
      return 'lock';
    },
    onActive(ctx: LockContext): LifecycleDecision {
      const since = bgAt;
      const suppressed = bgSuppressed;
      bgAt = null;
      bgSuppressed = false;
      if (since == null || !ctx.hasSession) return 'keep';
      const away = now() - since;
      const limit = ctx.autoLockMin > 0 ? ctx.autoLockMin * 60_000 : Infinity;
      if (ctx.onboarding) return away >= limit ? 'lock' : 'keep'; // bisherige Regel (Zeit) bleibt für die Seed-Anzeige
      if (!suppressed) return 'lock'; // Sitzung entstand im Hintergrund oder Sperre beim Verlassen kam nicht an
      return away >= Math.min(EXTERNAL_GUARD_MAX_MS, limit) ? 'lock' : 'keep';
    },
    /** Nur Anzeige/Tests */
    state() { return { bgAt, bgSuppressed }; },
  };
}
