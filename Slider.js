import { useRef, useState } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

const STRIP = 8; // height of the colour strip
const TICK_W = PixelRatio.roundToNearestPixel(2); // as thick as the app's other marks
const TICK_H = 24; // longer than the strip, so the ends show against whatever is around it
// About 1dp in whole physical pixels (a fractional width renders unevenly on Android).
const HAIR = Math.max(1, Math.floor(PixelRatio.get())) / PixelRatio.get();

/**
 * Thin horizontal colour strip (the hue / saturation pickers): a gradient of `segments` with a
 * tick across it at `value` (0..1), both outlined / drawn in `color`. The outline keeps the
 * strip's ends visible where the gradient matches the background (red ends on a red screen).
 * `dimmed` fades the strip (still usable). The touch area is 48 tall.
 */
export default function Slider({ value, onChange, onRelease, color, label, segments, dimmed }) {
  const [width, setWidth] = useState(0);
  const last = useRef(value);
  // Where the touch started: its position inside the slider and on screen. locationX is only
  // reliable while the finger is over the slider (on Android it jumps once the finger leaves the
  // view), so after the first touch the finger is followed by how far it moved on screen (pageX).
  const touchStart = useRef({ local: 0, page: 0 });

  const setFromPos = (x) => {
    const v = Math.min(1, Math.max(0, x / Math.max(width, 1)));
    last.current = v;
    onChange(v);
  };

  return (
    <View
      style={styles.hit}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        if (!width) return;
        const { locationX, pageX } = e.nativeEvent;
        touchStart.current = { local: locationX, page: pageX };
        setFromPos(locationX);
      }}
      onResponderMove={(e) => {
        if (!width) return;
        setFromPos(touchStart.current.local + (e.nativeEvent.pageX - touchStart.current.page));
      }}
      onResponderRelease={() => onRelease?.(last.current)}
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const step = e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1;
        const next = Math.min(1, Math.max(0, value + step));
        last.current = next;
        onChange(next);
        onRelease?.(next);
      }}
    >
      {/* Children ignore touches so locationX stays relative to the whole slider. */}
      <View pointerEvents="none" style={[styles.outline, { borderColor: color }, dimmed && styles.dimmed]}>
        <LinearGradient colors={segments} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.strip} />
      </View>
      <View
        pointerEvents="none"
        style={[
          dimmed && styles.dimmed,
          styles.tick,
          { backgroundColor: color, left: Math.min(Math.max(value * width - TICK_W / 2, 0), Math.max(width - TICK_W, 0)) },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hit: {
    height: 48,
    justifyContent: 'center',
  },
  outline: {
    borderWidth: HAIR,
  },
  strip: {
    height: STRIP,
  },
  dimmed: {
    opacity: 0.35,
  },
  tick: {
    position: 'absolute',
    top: (48 - TICK_H) / 2,
    width: TICK_W,
    height: TICK_H,
  },
});
