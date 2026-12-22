/**
 * R3 (Punkt 9, Karl: „manche Knöpfe reagieren langsamer als andere“): EIN Tipp-Baustein für alle eigenen Knöpfe.
 * Vorher hatten viele Knöpfe (Startseite, Mehr, Senden, Verlauf …) keinen gedrückten Zustand – der Tipp kam an,
 * aber man sah nichts, bis die Arbeit fertig war. Jetzt: sofort beim ersten Kontakt (pressIn) sichtbar gedrückt,
 * Tippfläche mindestens ~44 px (hitSlop), Bedienung zählt für die Auto-Sperre. Eigene Stil-Funktionen bleiben erhalten.
 */
import React from 'react';
import { Pressable, PressableProps, PressableStateCallbackType, StyleProp, ViewStyle } from 'react-native';
import { noteActivity } from '@/services/activity';

export const TAP_PRESSED: ViewStyle = { opacity: 0.6 };
export const TAP_HITSLOP = 6;

export function Tap({ style, hitSlop, onPressIn, ...rest }: PressableProps & { ref?: React.Ref<any> }) {
  return (
    <Pressable
      hitSlop={hitSlop ?? TAP_HITSLOP}
      onPressIn={(e) => { noteActivity(); onPressIn?.(e); }}
      style={(st: PressableStateCallbackType): StyleProp<ViewStyle> => [
        typeof style === 'function' ? style(st) : style,
        st.pressed && !rest.disabled ? TAP_PRESSED : null,
      ]}
      {...rest}
    />
  );
}
