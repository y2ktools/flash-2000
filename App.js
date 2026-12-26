import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, BackHandler, Easing, PanResponder, PixelRatio, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Brightness from 'expo-brightness';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Storage from 'expo-sqlite/kv-store';
import Torch from './modules/torch';
import { SafeAreaProvider, initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import Slider from './Slider';
import Settings, { AUTO_OFF_MINUTES } from './Settings';
import { useLocales } from 'expo-localization';
import { StringsContext, percentFor, pickLanguage, useStrings } from './strings';

// A light's name in a bottom corner, with its level below (or how to turn it on, when it's off).
// Its brightness slider stands right above it, and tapping it toggles that light.
// For screen readers it's the light's control: toggle with a double tap, brightness with swipes.
function LightLabel({ name, detail, on, fg, dim, right, onToggle, onStep, a11yName, offText }) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="adjustable"
      accessibilityLabel={a11yName}
      accessibilityValue={{ text: on ? detail : offText }}
      accessibilityActions={[{ name: 'activate' }, { name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'activate') onToggle();
        else onStep(actionName === 'increment' ? 1 : -1);
      }}
      style={({ pressed }) => [styles.lightLabel, right && styles.lightLabelRight, pressed && styles.pressed]}
    >
      {/* One line, shrinking only when it doesn't fit: German "taschenlampe" at large text on a small
          phone would otherwise break mid-word into the slider. */}
      <Text
        style={[styles.lightName, { color: fg, opacity: on ? 1 : dim }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        maxFontSizeMultiplier={1.3}
      >
        {name}
      </Text>
      <Text style={[styles.lightDetail, { color: fg, opacity: dim }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {detail}
      </Text>
    </Pressable>
  );
}


// The screen light's colour as a small disc (the colour button, and the picker's preview). On
// black, a plain disc of the colour. On the lit screen the disc would match the screen, so it's a
// ring instead, as thick as the marks.
function ColorDisc({ color, lit, fg }) {
  return (
    <View style={[styles.colorDisc, lit ? { borderColor: fg, borderWidth: MARK_WIDTH } : { backgroundColor: color }]} />
  );
}

// A light's brightness slider: a short hairline standing above its label, at the screen's outer
// edge. A fainter track, solid up to the level, and a short tick across it at the level. Always
// shown; while the light is off the level (the one it will come on at) is drawn dimmer, and can
// still be set.
// The touch area is much bigger than the line: SLIDER_HIT wide from the screen edge inwards, and
// SLIDER_PAD beyond each end. Touching jumps the level to the finger, then the finger is followed
// by how far it moved on screen (pageY), as in Slider.js: locationY jumps on Android once the
// finger leaves the view.
// Opacities keep at least 3:1 against both black and a white screen light: the track 0.45
// (#737373 on black, 4.3:1; #8C8C8C on white, 3.4:1), an off level 0.6.
const TRACK_OPACITY = 0.45;
const OFF_LEVEL_OPACITY = 0.6;
const SLIDER_HIT = 64;
const SLIDER_PAD = 24;
function LevelSlider({ level, fg, on, right, onStart, onChange, onEnd }) {
  const start = useRef({ local: 0, page: 0 });
  const last = useRef(level);
  // Up is brighter. `pos` is from the top of the touch area.
  const setFromPos = (pos) => {
    const v = clamp01(1 - (pos - SLIDER_PAD) / LINE_LENGTH);
    if (v === last.current) return;
    last.current = v;
    onChange(v);
  };
  const levelOpacity = on ? 1 : OFF_LEVEL_OPACITY;
  return (
    <View
      // Screen readers adjust the level on the label instead (see LightLabel).
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.sliderHit, right ? styles.sliderHitRight : styles.sliderHitLeft]}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        const { locationY, pageY } = e.nativeEvent;
        start.current = { local: locationY, page: pageY };
        last.current = level;
        onStart();
        setFromPos(locationY);
      }}
      onResponderMove={(e) => setFromPos(start.current.local + (e.nativeEvent.pageY - start.current.page))}
      onResponderRelease={() => onEnd(last.current)}
      onResponderTerminate={() => onEnd(last.current)}
    >
      <View pointerEvents="none" style={[styles.levelLine, right ? styles.levelLineRight : styles.levelLineLeft]}>
        <View style={[styles.levelTrack, { backgroundColor: fg }]} />
        <View style={[styles.levelFill, { backgroundColor: fg, opacity: levelOpacity, height: `${level * 100}%` }]} />
        <View style={[styles.levelMark, { backgroundColor: fg, opacity: levelOpacity, bottom: `${level * 100}%` }]} />
      </View>
    </View>
  );
}

const MIN_SCREEN_BRIGHTNESS = 0.02;

// Margin kept between the controls and the system bars. The bars themselves
// (status bar, home indicator / gesture bar / 3-button nav) come from the real
// safe-area insets, which differ per device.
const EDGE_MARGIN = 8;

// The whole screen is the switch (see the gesture code in Screen): a tap toggles the screen light,
// a long press the torch. A touch that moves TAP_SLOP or more is neither. Brightness is set only on
// the two hairline sliders (LevelSlider) above the labels.
const TAP_SLOP = 10;
const LONG_PRESS_MS = 450;
// The sliders' lines stand just above the bottom row.
const LINE_LENGTH = 240;
const LINES_BOTTOM = 48 + 24; // above the bottom padding: the bottom row and a gap
const COLOR_DISC = 20; // the colour button's disc
const MENU_DOT = 4; // the settings button's dots
const COLOR_GAP = 24; // from the top of the screen light's slider line to the disc, like the gap below it
const BRIGHTNESS_STEP = 0.1; // screen readers' increment / decrement
const clamp01 = (v) => Math.max(0, Math.min(1, v));


// Brightness sliders are curved: we judge brightness roughly logarithmically, so
// a linear slider feels flat in its upper half. Slider positions stay 0..1 (and
// are saved that way); only the value sent to the hardware goes through this.
const BRIGHTNESS_CURVE = 2;
const curve = (v) => v ** BRIGHTNESS_CURVE;

const PRESETS = [
  { name: 'white', value: '#FFFFFF' },
  { name: 'red', value: '#FF0000' },
];
const CUSTOM = PRESETS.length; // index of the custom-colour option
const COLOR_KEYS = [...PRESETS.map((p) => p.name), 'custom']; // keys into the strings

function hsvToHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
}

// Black or white text, whichever contrasts more with the given background.
function readableOn(hex) {
  const lin = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return lum > 0.179 ? '#000000' : '#FFFFFF';
}

// Gradient stops every 60 degrees: between these the hue wheel is a straight line in RGB.
const HUE_STOPS = [0, 60, 120, 180, 240, 300, 360].map((h) => hsvToHex(h, 1, 1));

// Slider positions are remembered between launches. Reads are synchronous so
// the saved value is in place on the first render.
// Both lights' sliders on a first start: about a third of the real brightness after curve(),
// comfortable in the dark, one swipe from full. (Not full: the app holds the screen light's level
// even while it's off, so it would open at full brightness.)
const DEFAULT_LEVEL = 0.6;
const loadLevel = (key, fallback = 1) => {
  try {
    const v = parseFloat(Storage.getItemSync(key) ?? '');
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
  } catch {
    return fallback;
  }
};
const loadColorIndex = () => {
  try {
    const i = parseInt(Storage.getItemSync('screenColor') ?? '', 10);
    return Number.isInteger(i) && i >= 0 && i <= CUSTOM ? i : 0;
  } catch {
    return 0;
  }
};
// A saved string setting, or `fallback` when there is none.
const loadSetting = (key, fallback) => {
  try {
    return Storage.getItemSync(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const saveLevel = (key, v) => {
  try {
    Storage.setItemSync(key, String(v));
  } catch {
    // Not remembering a slider position is not worth surfacing an error.
  }
};

// Tick marks on the compass dial, every 30 degrees: all hairlines, the four cardinal ones longer
// and brighter, north the only bright, heavy one. (Every 10 degrees buried the cardinal ticks; the
// old 8-point rose mixed three weights.)
const ROSE_TICKS = Array.from({ length: 12 }, (_, i) => i * 30);

// The nearest of the language's 8 compass points (strings.js, `cardinals`).
const cardinal = (t, deg) => t.cardinals[Math.round(deg / 45) % 8];

// The compass and the level both read the OS's fused orientation, which is one native stream that
// stops for everyone when stopped. This starts it for the first subscriber and stops it after the
// last. Returns an unsubscribe function, or null when this device has no such sensor.
const headingListeners = new Set();
let headingSubscription = null;
function subscribeHeading(listener) {
  if (!Torch) return null;
  if (headingListeners.size === 0) {
    try {
      if (!Torch.startHeading()) return null;
    } catch {
      return null;
    }
    headingSubscription = Torch.addListener('onHeadingChange', (event) => {
      headingListeners.forEach((l) => l(event));
    });
  }
  headingListeners.add(listener);
  return () => {
    headingListeners.delete(listener);
    if (headingListeners.size === 0) {
      headingSubscription?.remove();
      headingSubscription = null;
      Torch.stopHeading();
    }
  };
}

// Own component so the ~30 heading updates a second re-render only this, not the whole screen.
// The heading comes from the OS's fused sensor (see modules/torch): calibrated and tilt-corrected.
// The rose is animated on the native thread between those updates, so it moves at the screen's
// frame rate. Nothing is shown when the device has no suitable sensor.
function Compass({ enabled, fg, dim }) {
  const { t } = useStrings();
  const [deg, setDeg] = useState(null); // whole degrees, for the text; unchanged values don't re-render
  const angle = useRef(new Animated.Value(0)).current;
  const unwrapped = useRef(null); // continuous angle (no 359 -> 0 jump), so the rose takes the short way

  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = subscribeHeading(({ heading }) => {
      if (unwrapped.current == null) {
        unwrapped.current = heading;
        angle.setValue(heading);
      } else {
        unwrapped.current += ((heading - unwrapped.current + 540) % 360) - 180;
        Animated.timing(angle, {
          toValue: unwrapped.current,
          duration: 60,
          easing: Easing.linear,
          useNativeDriver: true,
        }).start();
      }
      setDeg(Math.round(heading) % 360);
    });
    if (!unsubscribe) return;
    return () => {
      unsubscribe();
      unwrapped.current = null;
    };
  }, [enabled, angle]);

  if (deg == null) return null;
  return (
    <View
      style={styles.compass}
      accessible
      accessibilityRole="text"
      accessibilityLabel={t.a11yCompass(t.a11yCardinals[Math.round(deg / 45) % 8], deg)}
    >
      {/* Compass rose: the ticks and the north letter turn against the heading, so N on the rose
          always points to magnetic north. The mark above the dial is fixed: it shows where the
          phone is pointing, so what sits under it is the direction you are facing. */}
      <View style={styles.dial}>
        <Animated.View
          style={[
            styles.rose,
            { transform: [{ rotate: angle.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '-360deg'] }) }] },
          ]}
        >
          {/* Every layer is as big as the dial and turned into place, with its tick or letter at its top. */}
          {ROSE_TICKS.map((at) => {
            const major = at % 90 === 0;
            return (
              <View key={at} style={[styles.roseLayer, { transform: [{ rotate: `${at}deg` }] }]}>
                <View
                  style={[
                    styles.tick,
                    major && styles.tickCardinal,
                    at === 0 && styles.tickNorth,
                    { backgroundColor: fg, opacity: at === 0 ? 1 : major ? 0.7 : TRACK_OPACITY },
                  ]}
                />
              </View>
            );
          })}
          {/* Only north is lettered: four letters crowd the small dial (kanji and Arabic most), and
              the reading below already names the direction. */}
          <View style={styles.roseLayer}>
            <Text style={[styles.roseLetter, { color: fg }]} allowFontScaling={false}>
              {t.roseNorth ?? t.cardinals[0]}
            </Text>
          </View>
        </Animated.View>
        <View style={[styles.compassMark, { backgroundColor: fg }]} />
      </View>
      <Text style={[styles.compassText, { color: fg, opacity: Math.max(0.7, dim) }]} maxFontSizeMultiplier={1.3}>
        {deg}° {cardinal(t, deg)}
      </Text>
    </View>
  );
}

// Two short line levels in an upside-down L at the top left, around the level button: a horizontal one
// to its right (left/right tilt) and a vertical one below it (forward/back tilt). A tick across the line slides towards the higher end and
// sits in the middle when that axis is flat. LEVEL_RANGE degrees move it to the end.
// Roll stays exact with the phone upright, so the horizontal line also levels a phone held against a wall.
const LEVEL_RANGE = 20;
const VIAL = 16; // touch-free box around the line
const VIAL_LENGTH = 120; // both lines; short so they stay out of the way. LEVEL_RANGE still spans the whole line
// Thicknesses in whole physical pixels: 1 dp is 2.625 px on a Pixel 7 Pro, and Android rounds a fractional
// thickness up or down depending on where the view lands, so two "1 dp" lines can come out 2 and 3 px.
const HAIR = Math.max(1, Math.floor(PixelRatio.get())) / PixelRatio.get(); // about 1 dp, rounded down: the line and the 0 mark
const MARK_WIDTH = PixelRatio.roundToNearestPixel(2); // thickness of the moving mark
const MARK_LENGTH = 14; // how far it reaches across the line
const VIAL_STACK_GAP = 8; // gap between the level button and each line
const clamp1 = (v) => Math.max(-1, Math.min(1, v));

// `value` is -1..1: how far along the vial (right / down) the tick sits.
function Vial({ vertical, value, degrees, fg, style }) {
  const [length, setLength] = useState(0);
  const travel = Math.max(0, (length - MARK_WIDTH) / 2);
  const move = value.interpolate({ inputRange: [-1, 1], outputRange: [-travel, travel] });
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.vial, vertical ? styles.vialVertical : styles.vialHorizontal, style]}
      onLayout={(e) => setLength(vertical ? e.nativeEvent.layout.height : e.nativeEvent.layout.width)}
    >
      {/* A faint line along the edge, and a short bright tick across it that slides with the tilt.
          The tick sits on the middle of the line when that axis is flat. */}
      <View style={[vertical ? styles.lineV : styles.lineH, { backgroundColor: fg, opacity: TRACK_OPACITY }]} />
      {/* Fixed tick in the middle: 0 degrees. */}
      <View style={[vertical ? styles.zeroV : styles.zeroH, { backgroundColor: fg, opacity: 0.5 }]} />
      {/* The tilt of this axis, in whole degrees. */}
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[styles.scaleLabel, { color: fg }, vertical ? styles.scaleLabelV : styles.scaleLabelH]}
      >
        {degrees > 0 ? '+' : ''}
        {degrees}°
      </Text>
      <Animated.View
        style={[
          vertical ? styles.dashV : styles.dashH,
          { backgroundColor: fg, transform: [vertical ? { translateY: move } : { translateX: move }] },
        ]}
      />
    </View>
  );
}

// A button in the top-left corner shows and hides the lines, which grow out of it: the
// horizontal one to its right, the vertical one below it. It's only a glyph (a right angle with its arc)
// in a 48 touch area, dimmed while the lines are hidden.
// Hidden by default and remembered between launches. No sensor updates while hidden.
const LEVEL_BUTTON = 48; // Android's minimum touch target
const GLYPH = 22; // length of the right angle's sides
const GLYPH_ARC = 11; // radius of the arc inside it (was 9)
// The glyph is the corner the two line levels grow out of: the horizontal line continues its top
// stroke, the vertical line its upright. The upright stands on the same x as the screen light's
// slider line at the bottom (16 in from the edge, then half the mark), so the level's tick and the
// slider's both start at the labels' edge. Its top stroke, and so the horizontal line, runs through
// the middle of the compass's fixed mark above the dial, so the level's tick and that mark share a centre.
const GLYPH_INSET = (LEVEL_BUTTON - GLYPH) / 2; // from the button's edge to the glyph's
const GLYPH_AXIS = GLYPH_INSET + MARK_WIDTH / 2; // centre of its strokes, in the button
const LEVEL_AXIS = 16 + MARK_LENGTH / 2; // x of the left slider's line
const HEADER_TOP = 24; // below the status bar, to the top of the header (the compass dial)
const COMPASS_MARK_RISE = 9; // how far the compass's fixed mark stands above the dial
const COMPASS_MARK_LENGTH = 6;
const VIAL_TOP = HEADER_TOP - COMPASS_MARK_RISE + COMPASS_MARK_LENGTH / 2 - GLYPH_AXIS; // the level button's top
const loadLevelShown = () => {
  try {
    return Storage.getItemSync('levelShown') === '1';
  } catch {
    return false;
  }
};

function EdgeLevels({ enabled, fg, top, a11y }) {
  const [shown, setShown] = useState(loadLevelShown);
  const { t } = useStrings();
  const [unavailable, setUnavailable] = useState(!Torch); // no orientation sensor (or no native module)
  const toggle = () => {
    saveLevel('levelShown', shown ? '0' : '1');
    setShown(!shown);
  };

  if (unavailable) return null;
  // Just the glyph, no box: full strength while the lines are shown, dimmed while hidden, like the
  // labels' on / off.
  const ink = fg;
  return (
    <View pointerEvents="box-none" style={[styles.levelCorner, { top: top + VIAL_TOP }]} {...a11y}>
      <Pressable
        onPress={toggle}
        accessibilityRole="switch"
        accessibilityLabel={t.a11yLevel}
        accessibilityState={{ checked: shown }}
      >
        {({ pressed }) => (
          <View
            style={[
              styles.levelButton,
              { opacity: shown ? 1 : 0.6 },
              pressed && styles.pressed,
            ]}
          >
            {/* A right angle with its arc, the corner towards the screen's top-left corner. */}
            <View style={styles.glyph}>
              <View style={[styles.glyphTop, { backgroundColor: ink }]} />
              <View style={[styles.glyphLeft, { backgroundColor: ink }]} />
              <View style={styles.glyphInside}>
                <View style={[styles.glyphArc, { borderColor: ink }]} />
              </View>
            </View>
          </View>
        )}
      </Pressable>
      {shown && <LineLevels enabled={enabled} fg={fg} onUnavailable={setUnavailable} />}
    </View>
  );
}

function LineLevels({ enabled, fg, onUnavailable }) {
  const [active, setActive] = useState(false);
  const [deg, setDeg] = useState({ roll: 0, pitch: 0 }); // whole degrees, for the numbers
  const sideways = useRef(new Animated.Value(0)).current; // horizontal vial: right edge higher = right
  const upright = useRef(new Animated.Value(0)).current; // vertical vial: top edge higher = up (negative)
  const seeded = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = subscribeHeading(({ pitch, roll }) => {
      const r = Math.round(roll) || 0; // || 0: no "-0"
      const p = Math.round(pitch) || 0;
      setDeg((d) => (d.roll === r && d.pitch === p ? d : { roll: r, pitch: p }));
      const toSide = clamp1(roll / LEVEL_RANGE);
      const toUp = -clamp1(pitch / LEVEL_RANGE);
      if (!seeded.current) {
        seeded.current = true;
        sideways.setValue(toSide);
        upright.setValue(toUp);
        setActive(true);
      } else {
        for (const [value, toValue] of [[sideways, toSide], [upright, toUp]]) {
          Animated.timing(value, { toValue, duration: 60, easing: Easing.linear, useNativeDriver: true }).start();
        }
      }
    });
    if (!unsubscribe) {
      onUnavailable(true);
      return;
    }
    return () => {
      unsubscribe();
      seeded.current = false;
    };
  }, [enabled, sideways, upright, onUnavailable]);

  if (!active) return null;
  return (
    <>
      {/* Centred on the button: the horizontal line on its middle row, the vertical one on its middle column. */}
      <Vial value={sideways} degrees={deg.roll} fg={fg} style={{ top: GLYPH_AXIS - VIAL / 2, left: LEVEL_BUTTON + VIAL_STACK_GAP, width: VIAL_LENGTH }} />
      <Vial vertical value={upright} degrees={deg.pitch} fg={fg} style={{ left: GLYPH_AXIS - VIAL / 2, top: LEVEL_BUTTON + VIAL_STACK_GAP, height: VIAL_LENGTH }} />
    </>
  );
}

// The phone's languages (or, on Android 13+ and iOS, this app's own), best supported one first. useLocales follows a change made
// while the app runs (Android; iOS restarts the app).
// The language chosen in the settings ('' follows the phone) wins over both.
export default function App() {
  const locales = useLocales();
  const key = locales.map((l) => l.languageTag).join(',');
  const [language, setLanguageState] = useState(() => loadSetting('language', ''));
  const setLanguage = (v) => {
    setLanguageState(v);
    saveLevel('language', v);
  };
  const strings = useMemo(() => {
    const { t, locale } = pickLanguage(locales, language);
    return { t, percent: percentFor(locale), language, setLanguage };
  }, [key, language]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <StringsContext.Provider value={strings}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <Screen />
      </SafeAreaProvider>
    </StringsContext.Provider>
  );
}

function Screen() {
  const { t, percent } = useStrings();
  const insets = useSafeAreaInsets();
  const bottomPad = insets.bottom + EDGE_MARGIN;

  // Off unless the settings say to start with the screen light on.
  const [screenOn, setScreenOn] = useState(() => loadSetting('startWith', 'off') === 'screen');
  const [screenLevel, setScreenLevel] = useState(() => loadLevel('screenLevel', DEFAULT_LEVEL));
  const [colorIndex, setColorIndex] = useState(loadColorIndex);
  const [hue, setHue] = useState(() => loadLevel('customHue', 0.08)); // 0..1 around the colour wheel
  const [sat, setSat] = useState(() => loadLevel('customSat', 1));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The settings (Settings.js), each saved under its own key. startWith: 'off' | 'torch' | 'screen',
  // what is on when the app starts. autoOff: minutes until the torch turns itself off, 0 never.
  // The rest say whether the hint, the compass and the level are there at all.
  const [settings, setSettings] = useState(() => ({
    startWith: loadSetting('startWith', 'off'),
    autoOff: ((m) => (AUTO_OFF_MINUTES.includes(m) ? m : 0))(Number(loadSetting('autoOff', '0'))), // an unknown value: never
    showHint: loadSetting('showHint', '1') === '1',
    showCompass: loadSetting('showCompass', '1') === '1',
    showLevel: loadSetting('showLevel', '1') === '1',
  }));
  const changeSetting = (key, v) => {
    setSettings((s) => ({ ...s, [key]: v }));
    saveLevel(key, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  };
  const [torchOn, setTorchOn] = useState(false);
  const [torchLevel, setTorchLevel] = useState(() => loadLevel('torchLevel', DEFAULT_LEVEL));
  const [torchDimmable, setTorchDimmable] = useState(false);
  const [torchNote, setTorchNote] = useState(null);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const lastTorchWrite = useRef(0);
  const originalBrightness = useRef(null);

  // While the colour picker is open, the bottom row and level lines are hidden, so screen readers must skip them.
  const hideBehind = pickerOpen
    ? { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true }
    : null;

  const customColor = hsvToHex(hue * 360, sat, 1);
  const lightColor = colorIndex === CUSTOM ? customColor : PRESETS[colorIndex].value;
  const colorName = t[COLOR_KEYS[colorIndex]];
  const chooseColor = (i) => {
    setColorIndex(i);
    saveLevel('screenColor', i);
  };
  const bg = screenOn ? lightColor : '#000000';
  const fg = screenOn ? readableOn(lightColor) : '#FFFFFF';
  // Strength of secondary text ("off", "60%", the hint, unchosen colours). 0.6 is plenty on black,
  // but black at 0.6 on a saturated colour is only ~3.4:1 (on red), so lit screens get 0.8.
  const dim = screenOn ? 0.8 : 0.6;
  const satStops = ['#FFFFFF', hsvToHex(hue * 360, 1, 1)];

  // Keep the tile in sync with the real torch: other apps, the OS or
  // backgrounding can switch it off without us asking.
  useEffect(() => {
    const appState = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state === 'active' && Torch?.isAvailable()) setTorchOn(Torch.isEnabled());
    });
    // Read it again now that the listener is in place. When Android recreates the activity (a
    // system setting such as the font size changed), the screen is remounted while the app is
    // briefly in the background, and the switch back to "active" can happen before this listener
    // exists. appActive would then stay false: no compass, no level, no screen brightness.
    setAppActive(AppState.currentState === 'active');
    if (!Torch) {
      setTorchNote('needs dev build');
      return () => appState.remove();
    }
    if (!Torch.isAvailable()) {
      setTorchNote('not available');
      return () => appState.remove();
    }
    setTorchDimmable(Torch.supportsBrightness());
    setTorchOn(Torch.isEnabled());
    // The setting to start with the torch on, at its saved level.
    if (loadSetting('startWith', 'off') === 'torch' && !Torch.isEnabled()) {
      try {
        if (Torch.supportsBrightness()) Torch.setBrightness(curve(loadLevel('torchLevel', DEFAULT_LEVEL)));
        else Torch.setEnabled(true);
        setTorchOn(true);
      } catch {
        setTorchNote('unavailable');
      }
    }
    const sub = Torch.addListener('onTorchChange', (e) => setTorchOn(e.enabled));
    return () => {
      sub.remove();
      appState.remove();
    };
  }, []);

  // Screen brightness is an app-only override: the screen light's level, held the whole time the
  // app is in the foreground (light on or off), and handed back to the system after. Android fades
  // to a new brightness over about a second and apps can't skip that, so changing it when the
  // light turns on made the light start at the system brightness and fade. Held all along, the
  // fade happens once when the app opens, on the black screen.
  // iOS is different: there it sets the phone's own brightness (restored on leaving, but left
  // changed if the app is killed in the foreground) and changes it without a fade, so iOS only
  // applies it while the light is on.
  const holdBrightness = appActive && (Platform.OS !== 'ios' || screenOn);
  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      if (Platform.OS === 'android') {
        await Brightness.restoreSystemBrightnessAsync();
      } else if (originalBrightness.current != null) {
        await Brightness.setBrightnessAsync(originalBrightness.current);
        originalBrightness.current = null;
      }
    };
    (async () => {
      try {
        if (holdBrightness) {
          if (Platform.OS === 'ios' && originalBrightness.current == null) {
            originalBrightness.current = await Brightness.getBrightnessAsync();
          }
          if (!cancelled) {
            await Brightness.setBrightnessAsync(Math.max(MIN_SCREEN_BRIGHTNESS, curve(screenLevel)));
          }
        } else {
          await restore();
        }
      } catch {
        // Brightness is best-effort; the white screen still works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [screenLevel, holdBrightness]);

  // The torch's auto-off (settings), Android only: a native timer plus an alarm (see TorchOffReceiver),
  // so it fires with the screen off and the app frozen in the background. Restarted whenever the
  // torch comes on or the setting changes, cancelled when it goes off.
  useEffect(() => {
    if (!Torch?.setAutoOff) return;
    try {
      Torch.setAutoOff(torchOn && settings.autoOff ? settings.autoOff * 60 : 0);
    } catch {
      // Best-effort.
    }
  }, [torchOn, settings.autoOff]);

  // The screen light must not time out while it's on. The torch alone doesn't hold
  // the screen awake: with only the torch on, the screen can sleep normally.
  useEffect(() => {
    if (!screenOn) return;
    const tag = 'screen-light';
    activateKeepAwakeAsync(tag).catch(() => {});
    return () => {
      try {
        Promise.resolve(deactivateKeepAwake(tag)).catch(() => {});
      } catch {
        // Releasing can fail if the activity is already gone; nothing left to release then.
      }
    };
  }, [screenOn]);

  // The colour picker replaces the bottom row. It leaves the screen light as it is: lit, the
  // whole screen previews the colour; dark, the disc in the picker does. Taps above it still
  // toggle the lights, so the colour can be checked lit and unlit without closing it.
  const openPicker = () => {
    if (pickerOpen) return;
    setPickerOpen(true);
    AccessibilityInfo.announceForAccessibility(t.a11yPicker);
  };
  const closePicker = () => setPickerOpen(false);
  useEffect(() => {
    if (!pickerOpen && !settingsOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsOpen) setSettingsOpen(false);
      else closePicker();
      return true;
    });
    return () => sub.remove();
  }, [pickerOpen, settingsOpen]);

  const toggleTorch = () => {
    if (!Torch || torchNote === 'not available') return;
    try {
      if (torchOn) {
        Torch.setEnabled(false);
      } else if (torchDimmable) {
        Torch.setBrightness(curve(torchLevel));
      } else {
        Torch.setEnabled(true);
      }
      setTorchOn(!torchOn);
      setTorchNote(null);
    } catch {
      setTorchNote('unavailable');
    }
  };

  const toggleScreen = () => setScreenOn((v) => !v);

  const applyTorchLevel = (v, force) => {
    setTorchLevel(v);
    if (!torchOn || !torchDimmable) return;
    const now = Date.now();
    if (!force && now - lastTorchWrite.current < 60) return;
    lastTorchWrite.current = now;
    try {
      Torch.setBrightness(curve(v));
    } catch {
      setTorchNote('unavailable');
    }
  };

  // `final` is the finger lifting: only then is the level saved.
  const setLevel = (light, v, final) => {
    if (light === 'screen') {
      setScreenLevel(v);
      if (final) saveLevel('screenLevel', v);
    } else {
      live.current.applyTorchLevel(v, final);
      if (final) saveLevel('torchLevel', v);
    }
  };

  // The responder below is created once, so it reads the current state through this ref.
  const live = useRef(null);
  live.current = { toggleTorch, toggleScreen, applyTorchLevel };

  // One touch on the background: a tap toggles the screen light, a long press the torch. A touch
  // that moves more than TAP_SLOP is neither (a swipe does nothing). The brightness sliders, the
  // labels and the other buttons take their own touches, so they never get here.
  const gesture = useRef({ pending: false, timer: null });
  const endTouch = (tap) => {
    const s = gesture.current;
    clearTimeout(s.timer);
    if (tap && s.pending) live.current.toggleScreen();
    s.pending = false;
  };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        const s = gesture.current;
        s.pending = true;
        clearTimeout(s.timer);
        s.timer = setTimeout(() => {
          if (!s.pending) return;
          s.pending = false;
          live.current.toggleTorch();
        }, LONG_PRESS_MS);
      },
      onPanResponderMove: (_e, g) => {
        const s = gesture.current;
        if (s.pending && (Math.abs(g.dx) >= TAP_SLOP || Math.abs(g.dy) >= TAP_SLOP)) {
          clearTimeout(s.timer);
          s.pending = false;
        }
      },
      onPanResponderRelease: () => endTouch(true),
      onPanResponderTerminate: () => endTouch(false),
    }),
  ).current;
  useEffect(() => () => clearTimeout(gesture.current.timer), []);

  // The light whose slider is being dragged, if any: its label shows the level even while it's off.
  const [sliding, setSliding] = useState(null);
  const sliderProps = (light) => ({
    onStart: () => setSliding(light),
    onChange: (v) => setLevel(light, v, false),
    onEnd: (v) => {
      setLevel(light, v, true);
      setSliding(null);
    },
  });

  // Screen readers can't make these gestures; the corner labels are their controls (see LightLabel).
  const stepScreen = (dir) => setLevel('screen', clamp01(screenLevel + dir * BRIGHTNESS_STEP), true);
  const stepTorch = (dir) => {
    if (torchDimmable) setLevel('torch', clamp01(torchLevel + dir * BRIGHTNESS_STEP), true);
  };
  // Under each label: the brightness while the light is on or being dragged, else "off".
  const screenDetail = screenOn || sliding === 'screen' ? percent(screenLevel) : t.screenOff;
  const hasTorch = torchNote !== 'not available'; // false: this phone has no flash
  // torchNote is a code, not text. "needs dev build" only shows in Expo Go, so it isn't translated.
  const noteText = torchNote === 'needs dev build' ? torchNote : torchNote && t.unavailable;
  const torchDetail =
    noteText ||
    (sliding === 'torch' || (torchOn && torchDimmable) ? percent(torchLevel) : torchOn ? t.torchOn : t.torchOff);

  return (
    <View
      {...responder.panHandlers}
      style={[
        styles.screen,
        { backgroundColor: bg, paddingTop: insets.top, paddingBottom: bottomPad },
      ]}
    >
      {/* Icons follow the screen colour: dark on a light screen, light on a dark one. */}
      <StatusBar style={fg === '#000000' ? 'dark' : 'light'} />

      <View style={styles.header} {...hideBehind}>
        <View style={styles.headerRight}>
          {settings.showCompass && <Compass enabled={appActive} fg={fg} dim={dim} />}
        </View>
      </View>

      {/* The two gestures, always in the middle of the screen, the colour picker included (taps
          above it still toggle the lights). In the screen colour's text colour, so it reads on a
          lit screen too. Touches go through it to the screen behind. */}
      {settings.showHint && (
        <View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={styles.hint}
        >
          <Text style={[styles.hintText, { color: fg, opacity: dim }]} maxFontSizeMultiplier={1.3}>
            {t.tapForScreen}
          </Text>
          {torchNote == null && (
            <Text style={[styles.hintText, { color: fg, opacity: dim }]} maxFontSizeMultiplier={1.3}>
              {t.holdForTorch}
            </Text>
          )}
        </View>
      )}

      {/* A short hairline brightness slider for each light, standing above its label at the
          screen's edge: screen bottom left, torch bottom right. The row lets touches between the
          sliders through to the screen behind. */}
      <View
        pointerEvents={pickerOpen ? 'none' : 'box-none'}
        style={[styles.levelLines, { bottom: bottomPad + LINES_BOTTOM - SLIDER_PAD }, pickerOpen && styles.hidden]}
        {...hideBehind}
      >
        <LevelSlider level={screenLevel} fg={fg} on={screenOn} {...sliderProps('screen')} />
        {/* A torch that can't be dimmed has no level: no slider, and its label just says on / off. */}
        {torchDimmable && <LevelSlider level={torchLevel} fg={fg} on={torchOn} right {...sliderProps('torch')} />}
      </View>

      {/* The screen light's colour: one small round button on top of the screen light's slider,
          centred on its line, as far above it as the label is below. Opens the colour picker. No
          ring around the disc on black: a red disc in a white ring reads as a record button.
          Drawn after the sliders so it takes touches where it overlaps the slider's touch area. */}
      <Pressable
        onPress={openPicker}
        pointerEvents={pickerOpen ? 'none' : 'auto'}
        accessibilityRole="button"
        accessibilityLabel={t.a11yColor(colorName)}
        accessibilityHint={t.a11yColorHint}
        {...hideBehind}
        style={({ pressed }) => [
          styles.colorButton,
          styles.colorButtonAbove,
          { bottom: bottomPad + LINES_BOTTOM + LINE_LENGTH + COLOR_GAP + COLOR_DISC / 2 - 24 },
          pickerOpen && styles.hidden,
          pressed && styles.pressed,
        ]}
      >
        <ColorDisc color={lightColor} lit={screenOn} fg={fg} />
      </Pressable>

      {/* Bottom row: [screen] [torch], each label in the corner of the half it controls. */}
      <View
        style={[styles.bottomRow, pickerOpen && styles.hidden]}
        pointerEvents={pickerOpen ? 'none' : 'auto'}
        {...hideBehind}
      >
        <LightLabel
          name={t.screen}
          a11yName={t.a11yScreen}
          offText={t.screenOff}
          detail={screenDetail}
          on={screenOn}
          fg={fg}
          dim={dim}
          onToggle={toggleScreen}
          onStep={stepScreen}
        />
        {/* The settings: three small dots between the labels, like Metro's app bar "more", and
            dimmed like the labels' second lines. A shape, so it fits between the labels in every
            language. */}
        <Pressable
          onPress={() => setSettingsOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t.a11ySettings}
          style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}
        >
          {[0, 1, 2].map((i) => (
            <View key={i} style={[styles.menuDot, { backgroundColor: fg, opacity: dim }]} />
          ))}
        </Pressable>
        {/* A phone without a flash has no torch at all: no label (an empty space keeps the settings
            button in the middle), no slider, no "hold for torch". A torch that is only unavailable
            for now (another app has the camera) keeps its label and says so. */}
        {hasTorch ? (
          <LightLabel
            name={t.torch}
            a11yName={t.a11yTorch}
            offText={t.torchOff}
            detail={torchDetail}
            on={torchOn}
            fg={fg}
            dim={dim}
            right
            onToggle={toggleTorch}
            onStep={stepTorch}
          />
        ) : (
          <View style={styles.lightLabel} />
        )}
      </View>

      {settings.showLevel && (
        <EdgeLevels
          enabled={appActive}
          fg={fg}
          top={insets.top}
          a11y={hideBehind}
        />
      )}

      {pickerOpen && (
        <>
          {/* The colour picker takes the place of the bottom row and the level lines, drawn straight
              on the screen (black, or lit in the colour) in its text colour, like the rest of the
              screen: no panel. Taps above it reach the screen as usual. */}
          <View accessibilityViewIsModal style={[styles.picker, { bottom: bottomPad }]}>
            <View style={styles.pickerHeader}>
              {/* Quick picks. The chosen one is full strength and underlined with a hairline, the
                  others dimmed. "custom" is the colour the two strips below make. */}
              <View style={styles.presetRow} accessibilityRole="radiogroup">
                {COLOR_KEYS.map((key, i) => {
                  const name = t[key];
                  const chosen = i === colorIndex;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => chooseColor(i)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: chosen }}
                      accessibilityLabel={name}
                      style={({ pressed }) => [styles.preset, pressed && styles.pressed]}
                    >
                      <View style={{ opacity: chosen ? 1 : dim }}>
                        <Text style={[styles.presetText, { color: fg }]} maxFontSizeMultiplier={1.3}>
                          {name}
                        </Text>
                        <View style={[styles.presetLine, { backgroundColor: chosen ? fg : 'transparent' }]} />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {/* The colour as it is now, like the colour button: the preview while the screen is dark. */}
              <View style={styles.pickerPreview} accessible={false} importantForAccessibility="no">
                <ColorDisc color={lightColor} lit={screenOn} fg={fg} />
              </View>
              <Pressable
                onPress={closePicker}
                accessibilityRole="button"
                style={({ pressed }) => [styles.pickerDone, pressed && styles.pressed]}
              >
                <Text style={[styles.pickerDoneText, { color: fg, opacity: dim }]} maxFontSizeMultiplier={1.3}>
                  {t.done}
                </Text>
              </Pressable>
            </View>
            {/* The strips make the custom colour: faded while a preset is chosen, and moving either
                one switches to custom. */}
            <Slider
              label={t.a11yHue}
              value={hue}
              color={fg}
              dimmed={colorIndex !== CUSTOM}
              segments={HUE_STOPS}
              onChange={(v) => {
                setHue(v);
                if (colorIndex !== CUSTOM) chooseColor(CUSTOM);
              }}
              onRelease={(v) => saveLevel('customHue', v)}
            />
            <Slider
              label={t.a11ySaturation}
              value={sat}
              color={fg}
              dimmed={colorIndex !== CUSTOM}
              segments={satStops}
              onChange={(v) => {
                setSat(v);
                if (colorIndex !== CUSTOM) chooseColor(CUSTOM);
              }}
              onRelease={(v) => saveLevel('customSat', v)}
            />
          </View>
        </>
      )}

      {settingsOpen && (
        <Settings
          fg={fg}
          dim={dim}
          bg={bg}
          top={insets.top}
          bottom={bottomPad}
          values={settings}
          onChange={changeSetting}
          hasTorch={hasTorch && torchNote !== 'needs dev build'}
          hasAutoOff={typeof Torch?.setAutoOff === 'function'}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </View>
  );
}

const light = Platform.select({
  ios: { fontFamily: 'System', fontWeight: '200' },
  android: { fontFamily: 'sans-serif-light' },
  default: { fontFamily: 'Segoe UI Light, Segoe UI, system-ui, sans-serif', fontWeight: '300' },
});

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: 16,
    // paddingTop / paddingBottom are set inline from the safe-area insets.
    justifyContent: 'space-between',
  },
  header: {
    paddingTop: HEADER_TOP,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  // Top right, its right edge on the torch slider's line, mirroring the level glyph on the left.
  headerRight: {
    marginLeft: 'auto',
    marginRight: LEVEL_AXIS - 16, // from the screen's 16 padding to the slider's line
    alignItems: 'flex-end',
    gap: 8,
  },
  // Top left, the glyph's upright on the slider's line; `top` is set inline from the status bar inset.
  levelCorner: { position: 'absolute', left: LEVEL_AXIS - GLYPH_AXIS },
  levelButton: {
    width: LEVEL_BUTTON,
    height: LEVEL_BUTTON,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Without a box around it the glyph stands alone, so it's a little bigger than the vials' marks.
  // No two parts overlap: the ink is dimmed with opacity, so overlaps would come out brighter.
  // The left line starts below the top one, and the arc is a ring centred on the corner, clipped
  // to the space between the lines. (A box with only two rounded borders draws them separately,
  // and they overlap where they join.)
  glyph: { width: GLYPH, height: GLYPH },
  glyphTop: { position: 'absolute', left: 0, top: 0, width: GLYPH, height: MARK_WIDTH },
  glyphLeft: {
    position: 'absolute',
    left: 0,
    top: MARK_WIDTH,
    width: MARK_WIDTH,
    height: GLYPH - MARK_WIDTH,
  },
  glyphInside: {
    position: 'absolute',
    left: MARK_WIDTH,
    top: MARK_WIDTH,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  glyphArc: {
    position: 'absolute',
    left: -MARK_WIDTH - GLYPH_ARC,
    top: -MARK_WIDTH - GLYPH_ARC,
    width: GLYPH_ARC * 2,
    height: GLYPH_ARC * 2,
    borderRadius: GLYPH_ARC,
    borderWidth: MARK_WIDTH,
  },
  vial: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vialHorizontal: {
    height: VIAL,
  },
  vialVertical: {
    width: VIAL,
  },
  lineH: { position: 'absolute', left: 0, right: 0, height: HAIR },
  lineV: { position: 'absolute', top: 0, bottom: 0, width: HAIR },
  zeroH: { position: 'absolute', width: HAIR, height: 8 },
  zeroV: { position: 'absolute', width: 8, height: HAIR },
  // The number hangs outside the line, away from the screen edge.
  scaleLabel: { ...light, position: 'absolute', fontSize: 12, lineHeight: 14, opacity: 0.7 },
  // Fixed widths: the label is positioned inside a narrow box and would otherwise wrap ("-1" / "9°").
  // Both sit on the inner side of their line (below the horizontal one, right of the vertical one),
  // away from the status bar and the screen edge.
  scaleLabelH: { top: 12, right: 0, width: 56, textAlign: 'right' },
  scaleLabelV: { left: 14, top: 0, width: 56, textAlign: 'left' },
  // The moving mark crosses its line at a right angle.
  dashH: { width: MARK_WIDTH, height: MARK_LENGTH },
  dashV: { width: MARK_LENGTH, height: MARK_WIDTH },
  // Right-aligned, dial and reading alike, so the dial stays put while the reading changes length
  // ("5° N" .. "359° NW").
  compass: {
    alignItems: 'flex-end',
    gap: 4,
  },
  compassText: {
    ...light,
    fontSize: 16,
    textAlign: 'right',
  },
  // 56 square. The rose inside it turns; the fixed mark sits just above it.
  dial: {
    width: 56,
    height: 56,
  },
  rose: {
    width: 56,
    height: 56,
  },
  roseLayer: {
    position: 'absolute',
    width: 56,
    height: 56,
    alignItems: 'center',
  },
  tick: {
    width: HAIR,
    height: 4,
  },
  tickCardinal: {
    height: 8,
  },
  tickNorth: {
    width: MARK_WIDTH,
  },
  roseLetter: {
    ...light,
    fontSize: 11,
    lineHeight: 13,
    marginTop: 11, // just inside the longest ticks (8)
  },
  // Fixed mark above the ticks: the phone's direction.
  compassMark: {
    position: 'absolute',
    top: -COMPASS_MARK_RISE,
    left: 28 - MARK_WIDTH / 2,
    width: MARK_WIDTH,
    height: COMPASS_MARK_LENGTH,
  },
  // Centred on the whole screen.
  hint: {
    ...StyleSheet.absoluteFill, // (absoluteFillObject is gone in React Native 0.88: spreading it added nothing)
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  // Same size and strength as the labels' second lines ("off" / "60%").
  hintText: {
    ...light,
    fontSize: 16,
    lineHeight: 20, // as lightDetail
  },
  // Full width, as tall as a slider's touch area; `bottom` is set inline from the insets.
  levelLines: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: LINE_LENGTH + 2 * SLIDER_PAD,
  },
  // A slider's touch area, from the screen edge inwards.
  sliderHit: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: SLIDER_HIT,
  },
  sliderHitLeft: { left: 0 },
  sliderHitRight: { right: 0 },
  // Same weights as the line levels at the top: a hairline, and a tick across it. Inset like the
  // labels (the screen's 16 padding), so the tick's outer end lines up with the label's outer edge.
  levelLine: {
    position: 'absolute',
    top: SLIDER_PAD,
    bottom: SLIDER_PAD,
    width: MARK_LENGTH,
    alignItems: 'center',
  },
  levelLineLeft: { left: 16 },
  levelLineRight: { right: 16 },
  levelTrack: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: HAIR,
    opacity: TRACK_OPACITY,
  },
  levelFill: {
    position: 'absolute',
    bottom: 0,
    width: HAIR,
  },
  // `bottom` is the level; the translate centres the tick on it.
  levelMark: {
    position: 'absolute',
    width: MARK_LENGTH,
    height: MARK_WIDTH,
    transform: [{ translateY: MARK_WIDTH / 2 }],
  },
  // Along the bottom: [screen label] [colour] [torch label].
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  // Both labels get the same width, so the colour between them stays centred.
  lightLabel: {
    flex: 1,
    minHeight: 48,
    justifyContent: 'flex-end',
  },
  lightLabelRight: {
    alignItems: 'flex-end',
  },
  // Fixed line heights, so every script sits on the same baselines: without them Android makes each
  // line as tall as the font asks, and the Arabic font asks for much more than Latin, Japanese or Hebrew.
  lightName: {
    ...light,
    fontSize: 22,
    lineHeight: 28,
  },
  // Opacity is set inline (`dim`).
  lightDetail: {
    ...light,
    fontSize: 16,
    lineHeight: 20,
  },
  // Laid out but invisible (the bottom row and level lines while the colour picker is open), so
  // nothing else moves.
  hidden: {
    opacity: 0,
  },
  // The colour picker, in place of the bottom row and level lines, with the screen's 16 margins.
  // `bottom` is set inline from the insets.
  picker: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
  // [white red custom] ... [done]
  pickerHeader: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  // Pushes itself and "done" to the right of the quick picks.
  pickerPreview: {
    marginLeft: 'auto',
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerDone: {
    minHeight: 48,
    minWidth: 48,
    paddingLeft: 12,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  pickerDoneText: {
    ...light,
    fontSize: 18,
  },
  // 48 square (Android's minimum touch target), the disc in its middle.
  colorButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorButtonAbove: { position: 'absolute', left: LEVEL_AXIS - 24 },
  colorDisc: {
    width: COLOR_DISC,
    height: COLOR_DISC,
    borderRadius: COLOR_DISC / 2,
  },
  // The colour picker's quick picks, left-aligned with the screen's margin (the first word's
  // padding is pulled back out). Text colour is set inline from the screen colour.
  presetRow: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: -12,
  },
  preset: {
    minHeight: 48,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  presetText: {
    ...light,
    fontSize: 18,
  },
  // The chosen one's underline, as thick as the marks.
  presetLine: {
    height: MARK_WIDTH,
    marginTop: 2,
  },
  // The slight shrink of a pressed button.
  pressed: {
    transform: [{ scale: 0.97 }],
  },
  // 48 square, in the middle of the bottom row, level with the labels' second lines.
  menuButton: {
    width: 48,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  menuDot: {
    width: MENU_DOT,
    height: MENU_DOT,
    borderRadius: MENU_DOT / 2,
  },
});
