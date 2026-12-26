import { NativeModule, requireOptionalNativeModule } from 'expo';

import { TorchEvents } from './Torch.types';

declare class TorchModule extends NativeModule<TorchEvents> {
  isAvailable(): boolean;
  isEnabled(): boolean;
  supportsBrightness(): boolean;
  setEnabled(on: boolean): void;
  /** Turns the torch on at a brightness from 0 to 1. */
  setBrightness(fraction: number): void;
  /**
   * Android only (undefined on iOS, which suspends apps in the background with no permission-free
   * way to wake them): turns the torch off in `seconds`, replacing any earlier call; 0 cancels.
   * An alarm, so it fires with the app frozen in the background, but possibly a few minutes late.
   */
  setAutoOff?(seconds: number): void;
  /** Starts onHeadingChange events. Returns false if the device has no suitable sensor. */
  startHeading(): boolean;
  stopHeading(): void;
}

// null when the native module isn't in the running binary (e.g. Expo Go).
export default requireOptionalNativeModule<TorchModule>('Torch');
