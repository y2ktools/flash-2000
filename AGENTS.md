# flash 2000

A flashlight app for Android and iOS (Expo SDK 58, React Native, plain JavaScript). The owner doesn't want ad-ridden or untrusted flashlight apps from the store. Two independent controls: a **torch** (the LED) and a **screen light** (a coloured full-screen light). Each has its own brightness slider. Also a compass and a level.

Published by the owner as an individual under **y2k.tools** (their domain). The Android package and iOS bundle ID are both `tools.y2k.flash2000`: **never change them**, the stores tie the app to them for good. The display name (`name` in `app.json`) is lowercase on purpose, "flash 2000", like every word the app shows; it can change.

## Principles

- **No permissions, no ads, no network.** The torch must never need the camera permission. Don't add libraries or manifest permissions that prompt the user without asking first.
  Unused permissions that Expo's template and plugins would add are removed with `android.blockedPermissions` in `app.json` (`SYSTEM_ALERT_WINDOW`, `READ/WRITE_EXTERNAL_STORAGE`, `VIBRATE`, `WRITE_SETTINGS`). `INTERNET` is removed from release builds only by `plugins/withNoReleaseInternet.js` (`src/release/AndroidManifest.xml`), so debug builds can still reach Metro. After adding any library, regenerate (`npx expo prebuild --platform android`) and check the merged manifest (`android/app/build/intermediates/merged_manifest/`): a library's config plugin can add permissions that only show up after a prebuild.
- **Flat, typographic, "Metro-like" look.** Thin light type and hairlines on black (or on the lit screen colour). No boxes, panels, shadows, rounded corners or skeuomorphism. The only animation is a slight shrink when something is pressed.
- **Text and lines are drawn in `fg`** (white on black, or black/white by `readableOn()` on the lit screen). Secondary text uses `dim`: 0.6 on black, 0.8 on a lit screen (black at 0.6 on red is only ~3.4:1). Hairline tracks are 0.45 so they keep 3:1 on black and on white.
- **Things stay visible rather than appearing and disappearing.** An inactive light's slider and label are dimmed, not hidden; the gesture hint stays in the middle of the screen (unless the user turns it off in the settings).
- **Keep it simple.** Prefer a few lines of our own code over another dependency. Say what a native dependency costs (it forces a rebuild) before adding one.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. Before writing code that touches an Expo, EAS or React Native API:

1. Read the major version of `expo` in `package.json` (currently 58).
2. Fetch the matching docs: `https://docs.expo.dev/versions/v<major>.0.0/`.
3. For anything else, fetch https://docs.expo.dev/llms.txt and follow its links. Don't answer from memory.

React Native changes too, sometimes silently: 0.88 dropped `StyleSheet.absoluteFillObject` (only `absoluteFill` is left, though its doc comment still names both). Spreading the missing one adds nothing and raises no error; the gesture hint lost its centring that way. Check `node_modules/react-native` when a style or API seems to have no effect.

## Layout

| Path | What it is |
|---|---|
| `App.js` | The only screen: gestures, labels, brightness sliders (`LevelSlider`), colour button and picker, compass, level, state, persistence. Entry is `index.js`. |
| `strings.js` | Every word the app shows or speaks, in 12 languages (en, es, de, fr, it, pt, zh-Hans, zh-Hant, ja, ko, ar, he), and which one to use. |
| `Settings.js` | The settings screen, opened by the three dots between the bottom labels. |
| `licenses.js` | **Generated** by `scripts/licenses.js`, committed: the open-source notices shown under settings > licenses. Don't edit by hand. |
| `scripts/licenses.js` | Writes `licenses.js` from what really ships: the JS packages in the release bundle (its source map), the Android release runtime classpath (POM licenses checked against its `MAVEN` table; an unknown artifact stops it) with jar NOTICE files, and a hand-kept `NATIVE` list of C/C++ code inside React Native. Needs `android/` (prebuild). |
| `Slider.js` | The hue/saturation strips of the colour picker: a thin horizontal gradient with a tick. Nothing else uses it. |
| `modules/torch/` | Local Expo native module (Kotlin + Swift) that drives the torch. |
| `plugins/withShortCmakePaths.js` | Config plugin (listed in `app.json`) that adds `-DCMAKE_OBJECT_PATH_MAX=120` to the Android build. See the Windows note below. |
| `android/`, `ios/` | **Generated** by `expo prebuild`, gitignored. Never edit or commit them. |

There is no router, no TypeScript source, and no lint or test setup. The project is single-screen.

## Torch module (`modules/torch`)

Exposes `isAvailable()`, `isEnabled()`, `setEnabled(on)`, `supportsBrightness()`, `setBrightness(fraction 0..1)`, `setAutoOff(seconds)` (Android only, 0 cancels) and an `onTorchChange` event. The default export is `null` when the native module isn't in the running binary (e.g. Expo Go), so callers must handle that.

- **Android:** `CameraManager.setTorchMode()` and, on API 33+, `turnOnTorchWithStrengthLevel()`. A torch callback keeps the UI in sync when another app takes the camera. No `CAMERA` permission is needed.
- **iOS:** `AVCaptureDevice.torchMode` under `lockForConfiguration()`. **The Swift code has never been compiled or run.**
- **Compass heading** (same module, used by `Compass` in `App.js`): `startHeading()` / `stopHeading()` and an `onHeadingChange` event (`{ heading }`, degrees clockwise from magnetic north). Android uses `TYPE_ROTATION_VECTOR`, iOS `CMMotionManager` with `.xMagneticNorthZVertical`; both are the OS's calibrated, tilt-corrected fusion and need no permission. Flat phone: top edge is the direction; upright: the back of the phone. Don't go back to raw `expo-sensors` magnetometer values (uncalibrated, not tilt-corrected).
- **Auto-off (Android only)** is an in-process `Handler` (exact) plus an inexact `AlarmManager` alarm (`TorchOffReceiver`, registered in the module's manifest), whichever fires first. Android freezes the app about a minute after it goes to the background, which stops the Handler (and JavaScript timers stop as soon as the screen goes off); the alarm still wakes it. Tested on the Pixel: frozen app, torch went off. A permission-free alarm may come up to 75% of the delay late (2 min came at 3.5), so the settings say "~5 min"; exact alarms need a permission, so don't. iOS has no permission-free way to wake a suspended app: no auto-off there, and the setting is shown dimmed with "not available on iOS".
- Do not switch back to `expo-camera`: it needs the camera permission.

## Behaviour worth knowing

- **Slider values are 0..1 and stored linearly.** `curve()` in `App.js` (`v ** BRIGHTNESS_CURVE`, currently 2) is applied only when sending to hardware, because brightness is perceived roughly logarithmically. Tune the one constant; don't change the stored values.
- **Screen brightness is an app-only override** (`expo-brightness`): on Android, the screen light's level, held the whole time the app is in the foreground, light on or off, and released when it leaves. On iOS only while the light is on: there it sets the phone's own brightness (left changed if the app is killed in the foreground) and there is no fade to hide. Android fades to a new brightness over about a second and an app can't skip it, so setting it only when the light turned on made the light start at the system brightness and fade (tried and rejected, also setting it just before lighting). Trade-off: the black UI also runs at that level. It never changes the system setting. iOS has no restore call, so the original value is saved and put back. Floor is `MIN_SCREEN_BRIGHTNESS` (0.02).
- **Persisted** with `expo-sqlite/kv-store`, read synchronously at startup: `torchLevel`, `screenLevel`, `screenColor`, `customHue`, `customSat`, `levelShown` (whether the line levels are shown; hidden by default), and the settings: `startWith` (`off` / `torch` / `screen`), `autoOff` (minutes, 0 never), `showHint`, `showCompass`, `showLevel`, `language` (`''` follows the phone). Torch and screen on/off state is deliberately not saved; `startWith` is how a user gets a light on at launch. First start: white, both lights off, level hidden, both sliders at `DEFAULT_LEVEL` (0.6), custom colour amber.
- **The whole screen is the switch:** a tap anywhere toggles the screen light, a long press (`LONG_PRESS_MS`) the torch, via one `PanResponder` on the root view. A touch that moves `TAP_SLOP` or more does nothing. There are deliberately **no drag gestures** on the background (brightness by dragging anywhere was tried and found confusing). Buttons, labels and sliders take their own touches first.
- **Screen light on the left, torch on the right**, so they can be told apart by position in the dark. Each has a label in its bottom corner (`LightLabel`: name, then its level while on or being dragged, else `off`; tapping it toggles that light) and a short hairline brightness slider standing right above it at the screen edge (`LevelSlider`, `LINE_LENGTH` tall, always shown, dimmed while the light is off). A torch that can't be dimmed gets no slider and just says `on` / `off`. A phone without a flash shows no torch at all (no label, slider or "hold for torch"; an empty space keeps the colour button centred); a torch that is only unavailable for now (camera in use) keeps its label and says `unavailable`.
- **`LevelSlider`'s touch area is much bigger than the line:** `SLIDER_HIT` wide from the screen edge inwards and `SLIDER_PAD` beyond each end. Touching jumps the level to the finger.
- **Sliders use `pageX`/`pageY` deltas**, not `locationX`/`locationY`, after the first touch (both `LevelSlider` and `Slider.js`). The location values jump once the finger leaves the view on Android. Keep it that way.
- **Colour:** a small disc on top of the screen light's slider, centred on its line, `COLOR_GAP` above it (as far as the label is below); drawn after the sliders so it takes touches where it overlaps the slider's touch area. The bottom row is just the two labels. A plain disc of the colour on black; a ring (`MARK_WIDTH`) on the lit screen, where a disc would match the background; no ring on black, or red reads as a record button. Tapping it opens the picker. Opening the picker never turns the screen light on (deliberately): if the light is on, the whole screen previews the colour; if it's off, a `ColorDisc` in the picker's top row does.
- **The colour picker is not a panel:** while open, the bottom row, sliders and colour button are hidden (`styles.hidden`, still laid out so nothing moves) and the picker is drawn in their place, on the screen, in `fg`: quick picks `white  red  custom`, the preview disc and `done`, then the hue and saturation strips (outlined, faded while a preset is chosen). Moving a strip switches to `custom`. `done` or Back closes it; taps above it still toggle the lights, so the colour can be checked lit and unlit.
- **Settings** (`Settings.js`): drawn on the screen like everything else, no panel. Items look like the light labels (name, value dimmed below) and change on a tap; toggles say yes / no (on / off would have to agree with the noun in French and Italian); choices open their options underneath, the chosen one underlined like the colour quick picks. Torch settings are left out on a phone without a flash. "about" shows the version (from `app.json`); opened, the app's name (from `app.json`), the no-ads/no-data line and `y2k.tools` (plain text, not a link). "licenses" replaces the list with the notices from `licenses.js` (loaded only when opened; legal text stays in English); Back or "done" return to the list. The app's English is American: "licenses", "color". Its lists scroll through `List`, which takes the touch inside the ScrollView: the settings cover takes every touch (so the lights behind don't react), and on Android the view holding a touch keeps the drag from the views inside it, so a plain ScrollView under the cover doesn't scroll.
- **Languages** (`strings.js`, `expo-localization`): the first language in the phone's preference list that we have (so "Russian, German" gets German), else English. Android 13+ and iOS also offer a per-app language in system settings (`supportedLocales` in `app.json`, keep it in step with `strings.js`). On-screen words are lowercase in every language; screen-reader text is written normally, with compass points spelled out (`a11yCardinals`: Spanish "NO" would be read as "no"). "off"/"on" are per light, because French and Italian agree them with the noun. The layout is pinned left-to-right (`supportsRTL: false`): Arabic and Hebrew text runs right-to-left inside its labels, but the screen light stays left and the torch right. Translations other than English and Spanish need a native speaker's check before release. Compass points use each language's usual abbreviations, except Hebrew, which writes them out (no short form we could vouch for). To test a language on Android without changing the phone's: `adb shell cmd locale set-app-locales <package> --locales de-DE` (reset with `--locales '""'`).
- **Edge gestures:** the brightness sliders' lines sit about 23px from the screen edges, inside Android's back-gesture strip, but their touch areas reach 64px in, and vertical drags don't trigger back. The hue/saturation strips run to the 16px margins; dragging through the ends is fine, only a touch starting right at an end could trigger back. If that turns out to happen in use, inset them again (they used to keep 36px).
- The status bar is intentionally visible; its icon style follows the screen colour.
- **Spacing comes from real safe-area insets** (`react-native-safe-area-context`, `useSafeAreaInsets`): top padding is the status bar inset, bottom is the bottom inset + `EDGE_MARGIN`. The sliders and the picker are positioned from that bottom padding.
- **Two columns on each side.** Lines and marks stand on the slider lines, `LEVEL_AXIS` (23 dp) in from each edge: the level glyph's upright and its vertical line, the colour disc and the screen light's slider on the left; the torch slider and the compass's right edge on the right. Words stand on the screen's 16 dp padding, where the slider ticks end. At the top, the level's horizontal line (and the glyph's top stroke) runs through the middle of the compass's fixed mark (`HEADER_TOP`, `COMPASS_MARK_RISE`, `COMPASS_MARK_LENGTH`). Keep new elements on these lines.
- **The level** (top left): a button that is only a glyph (a right angle with its arc, corner towards the screen corner), dimmed while hidden, and two line levels that grow out of it. Each reading sits on the inner side of its line (below the horizontal one), clear of the status bar.
- **The compass** (top right): the rose shows only north (`roseNorth` if the language sets one, else `cardinals[0]`); four letters crowded the 56 dp dial in Japanese, Arabic and Hebrew. Dial and reading are right-aligned, so the dial stays put while the reading changes length.
- **Text has fixed line heights** (light labels, hint, every style in `Settings.js`), so all scripts share the same baselines. Without them Android makes each line as tall as the font asks, and the Arabic font asks for much more (labels sat about 10 dp higher, settings rows 18% taller). Give new text styles a `lineHeight` too, then check Arabic for clipped marks. A light's name stays on one line and shrinks (to 0.7 at most) only when it doesn't fit: German "taschenlampe" at large text on a small phone. To test that on Android: `adb shell wm size 1080x1920`, `adb shell wm density 480` (360 × 640 dp) and `adb shell settings put system font_scale 1.3` (the app's `maxFontSizeMultiplier`); reset with `wm size reset`, `wm density reset` and `font_scale 1.0`.

## Running and building

This app needs a **development build**. Expo Go can't run it because of the local native module.

```bash
npx expo run:android --device <id>   # build, install, start Metro (first build takes minutes)
npx expo start                       # JS-only changes then hot-reload on the installed build
npx expo install <package>           # ALWAYS use instead of npm install: resolves SDK-compatible versions
npx expo export --platform android   # quick check that the JS bundles (no lint/typecheck exists)
node scripts/licenses.js             # regenerate licenses.js: before every release and after adding or updating a library
```

- **Native changes need a rebuild:** anything in `modules/`, any new library with native code, any config-plugin or `app.json` native setting. JS changes don't.
- **Environment:** `JAVA_HOME` (Android Studio's `jbr`) and `ANDROID_HOME` must be set. If `gradlew` can't find Java, that's why.
- The Android debug build asks for "nearby devices" (`ACCESS_LOCAL_NETWORK`): React Native's debug manifest adds it so the phone can reach Metro. It is debug-only; `adb reverse tcp:8081 tcp:8081` also avoids needing it.
- **Windows: "Filename longer than 260 characters" in the native build.** `react-native-safe-area-context`'s generated C++ has object file paths of about 350 characters, and the Ninja shipped with the SDK's CMake ignores Windows long paths (even when `LongPathsEnabled` is 1). Moving the project folder can't fix it. The plugin above makes CMake shorten object paths. If a future library fails with the same message, this is the first thing to check. `expo prebuild` can fail with `EBUSY` while deleting `android/` if something still holds it (Gradle daemon: `android/gradlew --stop`); retrying usually works.
- Android only has been tested, on a Pixel 7 Pro. iOS needs a Mac or EAS cloud builds.
- Don't hand-edit `android/` or `ios/`. If native config needs to change, use `app.json` and config plugins, then `npx expo prebuild`.

## Git

`/android`, `/ios` and `modules/*/android/build/`, `modules/*/ios/build/` are gitignored. If the changed-files count in the editor looks huge, build output is probably leaking: check `git status -uall`.

Before running `eas build`, remember EAS skips gitignored files when archiving, so untracked local folders/notes (e.g. `store/`, `closed-testing/`) will be uploaded unless listed in `.gitignore` or `.easignore`.
