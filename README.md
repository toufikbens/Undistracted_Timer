<h1 align="center">
  <img src="src-tauri/icons/128x128.png" alt="Undistracted Timer logo" width="40" height="40" valign="middle">
  The Undistracted Timer
</h1>

A quiet interval timer for focused work sessions, intentional breaks, and
gentle ambient sound. Runs in any modern browser, with a native macOS desktop
app via Tauri.

The shared web app lives in `web/`. The macOS desktop wrapper lives in
`src-tauri/`.

## Preview

Desktop (browser):

![Undistracted Timer in the browser](web/assets/pomodoro_browser.webp)

Mobile:

<img src="web/assets/pomodoro_phone.webp" alt="Undistracted Timer on a phone" width="260">

## Features

- Focus, short break, and long break modes
- Live WebGL2 rain-on-glass effect with refracting drops, drifting mist, and drag-to-draw wiping on the glass
- Precise timer that stays accurate when the tab is backgrounded
- Configurable durations and long-break cadence
- Ambient sounds with per-track volume, multi-track mixing, and seamless
  crossfade looping
- Optional completion chime (synthesized via Web Audio API) and browser
  notifications
- Today's focus session and minute counters
- Screen wake lock while the timer is running
- Keyboard shortcuts: Space starts/pauses, R resets, S skips, 1/2/3 switch
  modes
- State persists across page reloads

## Desktop

The Tauri app ships as a universal binary for Intel and Apple Silicon Macs.

> **Note:** The app is ad-hoc signed but not notarized (no Apple Developer
> account). macOS Gatekeeper may flag it as "damaged" on first launch. If this
> happens, right-click (or Ctrl-click) the app and select **Open**, then click
> **Open Anyway** in the dialog. You only need to do this once.

### Build from source

Universal build:

```sh
rustup target add x86_64-apple-darwin aarch64-apple-darwin
npm install
npm run desktop:release
```

Apple Silicon only:

```sh
rustup target add aarch64-apple-darwin
npm install
npm run desktop:release:silicon
```

Release artifacts are copied to `dist/`.


## Credits

- Rain-on-glass simulation: [RaindropFX](https://github.com/SardineFish/raindrop-fx) by SardineFish, MIT License. The bundled build and license are in `web/vendor/`. The bundle includes a small patch so a zero background blur copies the sharp background instead of leaving it black.
- Background photos: curated from [Pexels](https://www.pexels.com/license/). Individual photo sources are listed in `web/assets/Images/CREDITS.md`.

## Live Site

https://timer.undistracted.dev/
