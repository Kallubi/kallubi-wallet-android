/**
 * UI-Fix 2.12.2026 – sichere Ränder (Edge-to-Edge) für ALLE Bildschirme.
 * Android 15+ zeichnet die App unter Statusleiste, Kamera-Aussparung und Navigationsleiste
 * (unten bei Hochformat, seitlich bei Querformat mit 3-Tasten-Navigation). Jeder scrollbare Bildschirm
 * bekommt deshalb oben/unten/links/rechts genau den Abstand, den das System meldet.
 * Innerhalb der Tabs kümmern sich Kopfzeile (oben) und Tab-Leiste (unten) darum – dort nur links/rechts.
 * Auf breiten Bildschirmen (Tablet, Querformat) bleibt der Inhalt eine mittige Spalte (max. CONTENT_MAX).
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, RefreshControl, ScrollView, StyleProp, StyleSheet, TextInput, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/theme/kallubi';
import { kbLiftPlan } from './kbLift';

export const CONTENT_MAX = 720;
export const MODAL_MAX = 520;

/** true = Kopfzeile/Tab-Leiste darüber halten oben/unten schon frei (gesetzt im Tabs-Layout). */
export const TabInsetsContext = createContext(false);

export type SafePad = { top: number; bottom: number; left: number; right: number };

/** Abstände für einen Vollbild-Inhalt: Systemränder + eigener Grundabstand. */
export function useSafePad(): SafePad {
  const i = useSafeAreaInsets();
  const inTabs = useContext(TabInsetsContext);
  return {
    top: inTabs ? 0 : i.top,
    bottom: inTabs ? 0 : i.bottom,
    left: i.left,
    right: i.right,
  };
}

/**
 * Tastatur-Abstand (Emulator-Fund 2.12.): Mit Edge-to-Edge verkleinert Android das Fenster bei offener Tastatur
 * NICHT mehr (adjustResize wirkt nicht) – Eingabefelder lagen unter der Tastatur. Liefert, wie weit die Tastatur
 * in den Bereich dieser Ansicht ragt; die Ansicht hält genau so viel unten frei, die ScrollView rückt das Feld nach oben.
 */
export function useKeyboardOverlap(ref: React.RefObject<View | null>): number {
  const [overlap, setOverlap] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const kbTop = e.endCoordinates.screenY;
      const v = ref.current;
      if (!v || !(kbTop > 0)) { setOverlap(0); return; }
      v.measureInWindow((_x, y, _w, h) => {
        const o = Math.max(0, Math.round(y + h - kbTop));
        setOverlap(Number.isFinite(o) ? o : 0);
      });
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setOverlap(0));
    return () => { show.remove(); hide.remove(); };
  }, [ref]);
  return overlap;
}

/** Höhe der offenen Tastatur (Android, sonst 0) – für Vollbild-Dialoge (Modal), die den ganzen Bildschirm füllen. */
export function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const v = Math.round(e.endCoordinates.height);
      setH(Number.isFinite(v) && v > 0 ? v : 0);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setH(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return h;
}


/**
 * R3 (Karl, 3.12.): Bei offener Tastatur muss der Haupt-Knopf unter einem Formular sichtbar sein – egal in welchem Feld der
 * Cursor steht (vorher nur im letzten Feld). Haupt-Knöpfe melden sich hier an (Btn gold/danger, dazu einzelne Tap-Knöpfe);
 * SafeScroll schiebt nach dem Einblenden der Tastatur so weit hoch, dass der nächste Haupt-Knopf UNTER dem Feld über der
 * Tastatur liegt – aber nie so weit, dass das Feld selbst oben verschwindet.
 */
type Anchor = React.RefObject<View | null>;
const KbAnchorCtx = createContext<null | { add: (a: Anchor) => () => void }>(null);
export function useKbAnchor(on = true): React.RefObject<any> {
  const ctx = useContext(KbAnchorCtx);
  const ref = useRef<View | null>(null);
  useEffect(() => (ctx && on ? ctx.add(ref) : undefined), [ctx, on]);
  return ref;
}

/** Mittige Spalte mit Höchstbreite (Tablet/Querformat), auf dem Handy volle Breite. */
export const contentCol: ViewStyle = { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' };

/**
 * Scrollbarer Bildschirm mit sicheren Rändern. `wrapStyle` = bisheriger contentContainerStyle (Abstände/gap);
 * oben/unten wird der Systemrand dazugezählt, links/rechts liegt der Rand außen (Inhalt bleibt mittig).
 */
export function SafeScroll({
  children, wrapStyle, testID, onRefresh, refreshing, keyboardShouldPersistTaps = 'handled', style, noTop, scrollRef, kbAnchors, kbBar, onScrollInfo,
}: {
  children: React.ReactNode; wrapStyle?: StyleProp<ViewStyle>; testID?: string; onRefresh?: () => void; refreshing?: boolean;
  keyboardShouldPersistTaps?: 'handled' | 'always' | 'never'; style?: StyleProp<ViewStyle>;
  /** true = eine eigene Kopfzeile darüber hält den oberen Rand schon frei */
  noTop?: boolean;
  /** UI-Fix 3.12.: Zugriff auf die ScrollView (z. B. PIN-Tastatur ins Bild scrollen) */
  scrollRef?: React.RefObject<ScrollView | null>;
  /** Nachtest 3.12.: Haupt-Knöpfe eines Bildschirms, dessen Hooks AUSSERHALB dieser SafeScroll laufen (useKbAnchor sieht dort keinen Kontext) */
  kbAnchors?: React.RefObject<any>[];
  /** 8.12.: Scroll-Stand melden (Scroll-Hinweis im Erststart-Haftungshinweis). Nur Lesen, aendert nichts am Scrollen. */
  onScrollInfo?: (i: { y: number; viewH: number; contentH: number }) => void;
  /** Nachtest 3.12.: Haupt-Knopf als Leiste direkt über der Tastatur, solange er trotz Heben verdeckt wäre (z. B. großes Seed-Feld). Nachtest 4.12.: Leiste wieder ausblenden, sobald der normale Knopf sichtbar ist. */
  kbBar?: React.ReactNode;
}) {
  const p = useSafePad();
  const boxRef = useRef<View | null>(null);
  const kbOverlap = useKeyboardOverlap(boxRef);
  const ownScroll = useRef<ScrollView | null>(null);
  const sref = scrollRef ?? ownScroll;
  const anchors = useRef(new Set<Anchor>());
  const offY = useRef(0);
  const scrollSizes = useRef({ viewH: 0, contentH: 0 });
  const kbAnchorsRef = useRef(kbAnchors); kbAnchorsRef.current = kbAnchors;
  const hasBar = useRef(false); hasBar.current = !!kbBar;
  // Scroll-Fix 9.12.: Nutzer hat bei offener Tastatur selbst gezogen → automatisches Hochschieben aussetzen (Tastatur zu / Feldwechsel setzt zurück)
  const userDragged = useRef(false);
  const kbOpen = useRef(false);
  const liftTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [barOn, setBarOn] = useState(false);
  const anchorCtx = useMemo(() => ({ add: (a: Anchor) => { anchors.current.add(a); return () => { anchors.current.delete(a); }; } }), []);
  const padTop = p.top;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const timers = liftTimers.current;
    let kbTop = -1; let lastInput: any = null; let poll: ReturnType<typeof setInterval> | null = null; let lastLay = ''; let tick = 0;
    const run = () => {
      if (kbTop < 0) return;
      const input = (TextInput as any).State?.currentlyFocusedInput?.();
      const sv = sref.current; const box = boxRef.current;
      const list = [...Array.from(anchors.current), ...(kbAnchorsRef.current ?? [])].map((a) => a.current).filter(Boolean) as View[];
      if (!input || !sv || !box || !list.length || typeof input.measureInWindow !== 'function') return;
      const top = kbTop;
      input.measureInWindow((_ix: number, iy: number, _iw: number, ih: number) => {
        box.measureInWindow((_bx, by) => {
          const rects: { y: number; h: number }[] = []; let left = list.length;
          list.forEach((v) => v.measureInWindow((_x, y, _w, h) => {
            rects.push({ y, h });
            if (--left === 0) {
              const pl = kbLiftPlan({ y: iy, h: ih }, rects, top, by + padTop); const d = pl.d;
              if (d > 0 && !userDragged.current) { offY.current += d; sv.scrollTo({ y: offY.current, animated: false }); }
              if (hasBar.current) setBarOn(!!pl.covered);
            }
          }));
        });
      });
    };
    const sub = Keyboard.addListener('keyboardDidShow', (e) => {
      kbTop = e.endCoordinates.screenY; kbOpen.current = true;
      lastInput = (TextInput as any).State?.currentlyFocusedInput?.() ?? null;
      // nach dem Einrücken durch useKeyboardOverlap (Layout ändert sich) – zweimal, falls das Layout noch nachzieht
      // Nachtest 3.12. abends: auf langsamen Geräten zieht das Layout (Einrücken) später nach → mehrfach messen; ohne Animation, damit keine Messung mitten in einer Bewegung liegt
      timers.push(setTimeout(run, 200), setTimeout(run, 550), setTimeout(run, 1200), setTimeout(run, 2500));
      // R3-Nachtest 3.12.: Feldwechsel bei schon offener Tastatur löst kein keyboardDidShow aus → Fokus beobachten
      if (!poll) poll = setInterval(() => {
        const cur = (TextInput as any).State?.currentlyFocusedInput?.() ?? null;
        if (cur && cur !== lastInput) { lastInput = cur; lastLay = ''; userDragged.current = false; timers.push(setTimeout(run, 150), setTimeout(run, 500), setTimeout(run, 1200), setTimeout(run, 2500)); return; }
        // Nachtest 4.12.: Beim Tippen wächst ein mehrzeiliges Feld (Seed) und darunter erscheinen Zeilen (Erkennung) → der Knopf rutscht unter die
        // Tastatur, ohne neues Tastatur-/Fokus-Ereignis. Darum Feldhöhe und Knopf-Lage beobachten und bei Änderung neu messen.
        if (cur && typeof cur.measureInWindow === 'function' && ++tick % 2 === 0) {
          const list = [...Array.from(anchors.current), ...(kbAnchorsRef.current ?? [])].map((a) => a.current).filter(Boolean) as View[];
          cur.measureInWindow((_x: number, _y: number, _w: number, h: number) => {
            const first = list[0];
            const done = (by: number) => {
              // Scroll-Fix 9.12.: Lage im INHALT (Fenster-Y + Scroll-Stand) statt Fenster-Y – Scrollen des Nutzers ist keine Layout-Änderung
              // und löst kein erneutes Hochschieben aus; ein wachsendes Feld verschiebt den Knopf im Inhalt weiterhin.
              const lay = Math.round(h) + ':' + Math.round(by + offY.current);
              if (lastLay && lay !== lastLay) timers.push(setTimeout(run, 120));
              lastLay = lay;
            };
            if (first && typeof first.measureInWindow === 'function') first.measureInWindow((_bx: number, by: number) => done(by)); else done(0);
          });
        }
      }, 250);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => { setBarOn(false); kbTop = -1; lastInput = null; lastLay = ''; kbOpen.current = false; userDragged.current = false; if (poll) { clearInterval(poll); poll = null; } });
    return () => { sub.remove(); hide.remove(); timers.forEach(clearTimeout); if (poll) clearInterval(poll); };
  }, [sref, padTop]);
  const flat = (StyleSheet.flatten(wrapStyle) || {}) as ViewStyle;
  const baseTop = Number(flat.paddingTop ?? flat.paddingVertical ?? flat.padding ?? 0) || 0;
  const baseBottom = Number(flat.paddingBottom ?? flat.paddingVertical ?? flat.padding ?? 0) || 0;
  return (
    <View ref={boxRef} style={[{ flex: 1, backgroundColor: colors.bg, paddingLeft: p.left, paddingRight: p.right }, style, kbOverlap > 0 && { paddingBottom: kbOverlap }]} testID={testID ? testID + '-safe' : undefined}>
      <KbAnchorCtx.Provider value={anchorCtx}>
      <ScrollView
        ref={sref}
        style={{ flex: 1 }}
        onScroll={(e) => { offY.current = e.nativeEvent.contentOffset.y; onScrollInfo?.({ y: e.nativeEvent.contentOffset.y, viewH: e.nativeEvent.layoutMeasurement.height, contentH: e.nativeEvent.contentSize.height }); }}
        onContentSizeChange={onScrollInfo ? (_w, h) => { scrollSizes.current.contentH = h; onScrollInfo({ y: offY.current, ...scrollSizes.current }); } : undefined}
        onLayout={onScrollInfo ? (e) => { scrollSizes.current.viewH = e.nativeEvent.layout.height; onScrollInfo({ y: offY.current, ...scrollSizes.current }); } : undefined}
        scrollEventThrottle={32}
        onScrollBeginDrag={() => {
          // Scroll-Fix 9.12.: Nutzer zieht selbst → geplante automatische Sprünge verwerfen, bis Tastatur zu oder Feldwechsel
          if (!kbOpen.current) return;
          userDragged.current = true;
          liftTimers.current.forEach(clearTimeout); liftTimers.current.length = 0;
        }}
        contentContainerStyle={[wrapStyle, contentCol, { paddingTop: baseTop + (noTop ? 0 : p.top), paddingBottom: baseBottom + p.bottom }]}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        testID={testID}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.gold} /> : undefined}
      >
        {children}
      </ScrollView>
      </KbAnchorCtx.Provider>
      {barOn && kbBar ? (
        <View testID={testID ? testID + '-kbbar' : undefined} style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.goldSoft }}>
          <View style={contentCol}>{kbBar}</View>
        </View>
      ) : null}
      {/* Statusleisten-Abdeckung: beim Scrollen läuft Text sonst unter Uhr/Akku-Symbole (Emulator-Fund 2.12.) */}
      {!noTop && p.top > 0 ? (
        <View pointerEvents="none" testID={testID ? testID + '-statusbar' : undefined}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, height: p.top, backgroundColor: colors.bg, opacity: 0.96 }} />
      ) : null}
    </View>
  );
}

/**
 * Hintergrund für Dialoge (Modal): hält Systemränder frei und begrenzt die Breite (Tablet/Querformat).
 * Inhalt wird mittig gezeigt; ist er höher als der Platz, scrollt er.
 */
export function ModalBackdrop({ children, bg }: { children: React.ReactNode; bg?: string }) {
  const i = useSafeAreaInsets();
  const boxRef = useRef<View | null>(null);
  const kbOverlap = useKeyboardOverlap(boxRef);
  return (
    <View ref={boxRef} style={{ flex: 1, backgroundColor: bg ?? 'rgba(0,0,0,0.75)', paddingTop: i.top + 12, paddingBottom: Math.max(i.bottom + 12, kbOverlap + 12), paddingLeft: i.left + 16, paddingRight: i.right + 16 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
        <View style={{ width: '100%', maxWidth: MODAL_MAX, alignSelf: 'center' }}>{children}</View>
      </ScrollView>
    </View>
  );
}

/** Abstand für transparente Dialoge (Modal) – Systemränder + 18 px. Zusammen mit modalCardBox benutzen. */
export function useModalPad(): ViewStyle {
  const i = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  return { paddingTop: i.top + 18, paddingBottom: Math.max(i.bottom, kb) + 18, paddingLeft: i.left + 18, paddingRight: i.right + 18 };
}
/** Dialog-Karte: auf Tablet/Querformat nicht breiter als MODAL_MAX, nie höher als der freie Platz. */
export const modalCardBox: ViewStyle = { width: '100%', maxWidth: MODAL_MAX, alignSelf: 'center', maxHeight: '100%' };
