# flash 2000

A flashlight for Android and iOS, with no ads, no tracking and no data collection.

- **Torch:** the phone's LED, dimmable where the phone allows it. Hold anywhere on the screen to switch it.
- **Screen light:** the whole screen as a light, in white, red or a color of your choice. Tap anywhere to switch it.
- **Compass and level**, if you want them.

It asks for no permissions: not even the camera for the torch. Everything it remembers (brightness, color, settings) stays on the phone.

Made by [y2k.tools](https://y2k.tools).

## Building

flash 2000 is a React Native app built with [Expo](https://expo.dev). It needs a development build, not Expo Go, because it has its own native module for the torch.

```bash
npm ci
npx expo run:android      # or: npx expo run:ios (on a Mac)
```

## License

The code is under the [MIT License](LICENSE).

The license covers the code only. The name "flash 2000", the app's icon and the y2k.tools name are not covered by it: if you publish your own version, please give it a different name and icon.

The open-source software the app includes is listed, with its licenses, under settings > licenses in the app.
