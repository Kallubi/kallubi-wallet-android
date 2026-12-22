/**
 * 1.0.5 Saldo-Fix: Ladesteuerung für Saldo und Verlauf.
 *  - Es läuft höchstens EIN Ladevorgang. Ein Takt (30 s, App aktiv, Fokus) wird übersprungen, solange einer läuft –
 *    der laufende wird nicht mehr verworfen (große Wallets brauchen auf langsamen Geräten länger als 30 s).
 *  - Ein ausdrücklicher Auftrag (nach Senden, Wiederherstellen, Ziehen zum Aktualisieren) läuft einmal direkt danach.
 *  - Ein Stand gilt nur als vollständig, wenn er mit allen gemerkten Pfaden (knownPaths) berechnet wurde.
 *    Ein unvollständiger Stand überschreibt nie einen vollständigen.
 */
export type LoadGate = {
  busy: () => boolean;
  /** force=false: überspringen, wenn schon geladen wird. force=true: einmal direkt nach dem laufenden Vorgang. */
  run: (fn: () => Promise<void>, force?: boolean) => Promise<void>;
};

export function createLoadGate(): LoadGate {
  let running: Promise<void> | null = null;
  let again: (() => Promise<void>) | null = null;
  const loop = async (fn: () => Promise<void>): Promise<void> => {
    let next: (() => Promise<void>) | null = fn;
    while (next) {
      const cur: () => Promise<void> = next;
      next = null;
      try { await cur(); } catch { /* Fehler meldet der Aufrufer selbst */ }
      if (again) { next = again; again = null; }
    }
  };
  return {
    busy: () => running !== null,
    run(fn, force = false) {
      if (running) {
        if (force) again = fn;
        return running;
      }
      running = loop(fn).finally(() => { running = null; });
      return running;
    },
  };
}

/** Alle Pfade, die zum Saldo gehören (Hauptpfad + gemerkte Pfade), eindeutig. */
export function mergePaths(...lists: (readonly string[] | undefined | null)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of lists) for (const p of Array.isArray(l) ? l : []) {
    if (typeof p === 'string' && p && !seen.has(p)) { seen.add(p); out.push(p); }
  }
  return out;
}

/** Wurde der Stand mit allen jetzt bekannten Pfaden berechnet? */
export function coversPaths(used: readonly string[] | undefined, current: readonly string[] | undefined): boolean {
  const u = new Set(Array.isArray(used) ? used : []);
  return (Array.isArray(current) ? current : []).every((p) => u.has(p));
}

export type BalState = { sats: number; complete: boolean };
/** Darf der neue Stand den gezeigten/gespeicherten ersetzen? Unvollständig nie über vollständig. */
export function shouldCommit(prev: BalState | null, next: BalState): boolean {
  if (next.complete) return true;
  return !prev || !prev.complete;
}

/**
 * F2 (16.12.): darf ein Ladevorgang sein Ergebnis noch anzeigen? Nur der neueste Auftrag UND nur für die Wallet, die jetzt offen ist.
 * (Wallet A gesperrt, B geöffnet, während A noch lädt → A darf Saldo und Empfangsadresse nicht in B schreiben.)
 */
export function mayCommit(isLatest: boolean, openWalletId: string | null, loadWalletId: string): boolean {
  return isLatest && openWalletId != null && openWalletId === loadWalletId;
}
