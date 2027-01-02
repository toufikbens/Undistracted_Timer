// Wrap the app in a function so its variables do not leak into window.
(function () {
  "use strict";

  // One localStorage record holds timer state, preferences, and daily stats.
  const STORAGE_KEY = "undistracted-timer-state-v1";

  // Static information for each timer mode. The durationKey tells the app
  // which setting controls the length of that mode.
  const modes = {
    focus: {
      label: "Focus",
      durationKey: "focusMinutes",
      completeTitle: "Focus complete",
      completeMessage: "Time for a break."
    },
    short: {
      label: "Short break",
      durationKey: "shortMinutes",
      completeTitle: "Break complete",
      completeMessage: "Ready for another focus session."
    },
    long: {
      label: "Long break",
      durationKey: "longMinutes",
      completeTitle: "Long break complete",
      completeMessage: "Come back gently."
    }
  };

  // Curated background views, ordered from outside scenes through windows to interiors.
  const bundledBackgrounds = [
    { file: "neighborhood-dusk.webp", label: "Neighborhood at dusk" },
    { file: "rainy-shops.webp", label: "Rainy shops" },
    { file: "lantern-house.webp", label: "Lantern-lit house" },
    { file: "cozy-house.webp", label: "Cozy house at night" },
    { file: "foggy-forest.webp", label: "Foggy forest" },
    { file: "misty-pines.webp", label: "Misty pines" },
    { file: "stormy-sea.webp", label: "Stormy sea" },
    { file: "pale-ocean.webp", label: "Pale ocean" },
    { file: "lakeside-farmhouse.webp", label: "Lakeside farmhouse" },
    { file: "cabin-lake.webp", label: "Cabin by the lake" },
    { file: "rain-bokeh.webp", label: "Rain bokeh" },
    { file: "cafe-rain.webp", label: "Café window" },
    { file: "cafe-books.webp", label: "Café books" },
    { file: "train-field.webp", label: "Train window fields" },
    { file: "train-mountains.webp", label: "Train window mountains" },
    { file: "desk-window.webp", label: "Desk by the city window" },
    { file: "desk-lamp.webp", label: "Warm desk lamp" },
    { file: "library-fireplace.webp", label: "Library fireplace" }
  ];

  const ambientSounds = {
    off: {
      label: "Off",
      tone: "Silence"
    },
    lightRain: {
      label: "Light rain",
      tone: "Soft rain",
      src: "assets/Light rain 1.mp3",
      modulate: true,
      modulationRange: [0.58, 1]
    },
    heavyRain: {
      label: "Heavy rain",
      tone: "Dense rain",
      src: "assets/Heavy rain 1.mp3",
      modulate: true,
      modulationRange: [0.54, 1]
    },
    epicStorm: {
      label: "Epic storm",
      tone: "Rolling storm",
      src: "assets/Epic-storm.mp3",
      modulate: true,
      modulationRange: [0.48, 1]
    },
    fireplace: {
      label: "Fireplace",
      tone: "Warm crackle",
      src: "assets/Fireplace.mp3"
    },
    piano: {
      label: "Piano",
      tone: "Gentle keys",
      src: "assets/piano1.mp3"
    }
  };

  const DEFAULT_BACKGROUND = "assets/Images/neighborhood-dusk.webp";

  // The default state is also the shape of the saved data we expect.
  // Durations are stored in seconds; settings are stored in minutes.
  const defaults = {
    mode: "focus",
    remaining: 25 * 60,
    currentDuration: 25 * 60,
    isRunning: false,
    endAt: null,
    completedInCycle: 0,
    todayKey: todayKey(),
    todayFocusSessions: 0,
    todayFocusMinutes: 0,
    settings: {
      focusMinutes: 25,
      shortMinutes: 5,
      longMinutes: 15,
      longEvery: 4,
      autoStart: true,
      sound: true,
      notifications: false,
      ambientSound: "off",
      ambientSounds: [],
      ambientVolume: 42,
      ambientSoundVolumes: {},
      backgroundImage: DEFAULT_BACKGROUND,
      customImages: [],
      glassOpacity: 72,
      glassBlur: 14
    }
  };

  const AMBIENT_CROSSFADE_SECONDS = 8;
  const AMBIENT_LOOP_EDGE_GUARD_SECONDS = 3;
  const AMBIENT_LOOP_POLL_MS = 120;
  const AMBIENT_MODULATION_POLL_MS = 100;
  const COMPLETION_GUARD_MS = 25;
  const RAIN_MAX_PIXELS = 2200000;
  const RAIN_TARGET_FPS = 30;
  const RAIN_FRAME_MS = 1000 / RAIN_TARGET_FPS;
  const RAIN_MIST_TIME = 8;
  const RAIN_MIST_RGB = [0.06, 0.08, 0.095];

  // Runtime state that changes while the page is open.
  let state = loadState();
  let glassIsClean = false;
  let reduceMotionQuery = null;
  let rainEngine = null;
  let rainEngineReady = false;
  let rainFallback = false;
  let rainLoopHandle = null;
  let rainLastFrame = 0;
  let rainClock = 0;
  let rainStillRendering = false;
  let rainVisible = false;
  let currentFogDensity = 0.72;
  let currentGlassBlur = 14;
  let rainBackgroundSource = null;
  let rainBackgroundQueued = null;
  let rainBackgroundBusy = false;
  let rainBackgroundReloadTimer = null;
  let rainResizeTimer = null;
  let glassStroke = null;
  let glassWipeQueue = [];
  let glassBrushTexture = null;
  let plainRainBackground = null;
  let tickHandle = null;
  let tickGeneration = 0;
  let completionHandle = null;
  let completionToken = 0;
  let audioContext = null;
  let wakeLock = null;
  let lastAmbientTrigger = null;
  let ambientState = {
    tracks: {}
  };
  // render() runs every second; the library DOM must only be rebuilt when the
  // selection actually changes, otherwise focus is lost and volume sliders are
  // destroyed mid-drag.
  let ambientLibrarySignature = null;

  // Cache DOM lookups once, then reuse these references throughout the app.
  const elements = {
    body: document.body,
    modeTabs: Array.from(document.querySelectorAll(".mode-tab")),
    modeLabel: document.getElementById("modeLabel"),
    timerTime: document.getElementById("timerTime"),
    nextLabel: document.getElementById("nextLabel"),
    statusText: document.getElementById("statusText"),
    startPauseButton: document.getElementById("startPauseButton"),
    resetButton: document.getElementById("resetButton"),
    skipButton: document.getElementById("skipButton"),
    cycleRow: document.querySelector(".session-row"),
    cycleProgressFill: document.getElementById("cycleProgressFill"),
    cycleProgressText: document.getElementById("cycleProgressText"),
    todayMetric: document.getElementById("todayMetric"),
    minutesMetric: document.getElementById("minutesMetric"),
    clearStatsButton: document.getElementById("clearStatsButton"),
    focusMinutes: document.getElementById("focusMinutes"),
    shortMinutes: document.getElementById("shortMinutes"),
    longMinutes: document.getElementById("longMinutes"),
    longEvery: document.getElementById("longEvery"),
    autoStartToggle: document.getElementById("autoStartToggle"),
    soundToggle: document.getElementById("soundToggle"),
    ambientLabel: document.getElementById("ambientLabel"),
    ambientManageButton: document.getElementById("ambientManageButton"),
    ambientOverlay: document.getElementById("ambientOverlay"),
    ambientCloseButton: document.getElementById("ambientCloseButton"),
    ambientLibrary: document.getElementById("ambientLibrary"),
    ambientToggleButton: document.getElementById("ambientToggleButton"),
    ambientVolume: document.getElementById("ambientVolume"),
    ambientVolumeValue: document.getElementById("ambientVolumeValue"),
    notifyButton: document.getElementById("notifyButton"),
    webAmbientButton: document.getElementById("webAmbientButton"),
    webAppearanceButton: document.getElementById("webAppearanceButton"),
    webAppearanceOverlay: document.getElementById("webAppearanceOverlay"),
    webAppearanceCloseButton: document.getElementById("webAppearanceCloseButton"),
    webAppearanceGrid: document.getElementById("webAppearanceGrid"),
    webAppearanceFileInput: document.getElementById("webAppearanceFileInput"),
    webOpacitySlider: document.getElementById("webOpacitySlider"),
    webOpacityValue: document.getElementById("webOpacityValue"),
    webBlurSlider: document.getElementById("webBlurSlider"),
    webBlurValue: document.getElementById("webBlurValue"),
    webSettingsButton: document.getElementById("webSettingsButton"),
    webSettingsOverlay: document.getElementById("webSettingsOverlay"),
    webSettingsCloseButton: document.getElementById("webSettingsCloseButton"),
    webFocusMinutes: document.getElementById("webFocusMinutes"),
    webShortMinutes: document.getElementById("webShortMinutes"),
    webLongMinutes: document.getElementById("webLongMinutes"),
    webLongEvery: document.getElementById("webLongEvery"),
    webAutoStartToggle: document.getElementById("webAutoStartToggle"),
    webSoundToggle: document.getElementById("webSoundToggle"),
    webNotifyButton: document.getElementById("webNotifyButton"),
    webClearStatsButton: document.getElementById("webClearStatsButton"),
    webTodayMetric: document.getElementById("webTodayMetric"),
    webMinutesMetric: document.getElementById("webMinutesMetric"),
    rainLayer: document.getElementById("rainLayer"),
    rainCanvas: document.getElementById("rainCanvas"),
    cleanGlassButton: document.getElementById("cleanGlassButton"),
    cleanGlassLabel: document.getElementById("cleanGlassLabel"),
    wipeGlassButton: document.getElementById("wipeGlassButton")
  };

  initialise();

  // Runs once after the deferred script loads and prepares the first render.
  function initialise() {
    applyRuntime();
    reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    rollTodayIfNeeded();
    restoreRunningTimer();
    applyBackground();
    initRainEngine();
    syncInputs();
    bindEvents();
    render();
    setTicking(state.isRunning);
    if (state.isRunning) {
      requestWakeLock();
    }
  }

  function applyRuntime() {
    const params = new URLSearchParams(window.location.search);
    const isTauri = params.get("runtime") === "tauri" || Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
    document.documentElement.dataset.runtime = isTauri ? "tauri" : "web";

    if (isTauri) {
      document.querySelector(".traffic-lights")?.remove();
      bindTauriWindowDrag();
      bindTauriExternalLinks();
    }
  }

  function bindTauriExternalLinks() {
    if (document.documentElement.dataset.externalLinksBound === "true") {
      return;
    }
    document.documentElement.dataset.externalLinksBound = "true";
    document.addEventListener("click", (event) => {
      if (event.defaultPrevented) return;
      const link = event.target instanceof Element
        ? event.target.closest("a[href]")
        : null;
      if (!link) return;
      const href = link.href;
      if (!/^https?:\/\//i.test(href)) return;
      event.preventDefault();

      try {
        const core = window.__TAURI__?.core;
        const internals = window.__TAURI_INTERNALS__;
        const result = core && typeof core.invoke === "function"
          ? core.invoke("open_external", { url: href })
          : internals && typeof internals.invoke === "function"
            ? internals.invoke("open_external", { url: href })
            : null;
        if (result && typeof result.catch === "function") {
          result.catch(() => {});
        }
      } catch {
        // Ignore failures; the external URL is only opened in the desktop runtime.
      }
    });
  }

  function bindTauriWindowDrag() {
    const dragRegion = document.querySelector("[data-tauri-drag-region]");
    if (!dragRegion || dragRegion.dataset.dragBound === "true") {
      return;
    }

    dragRegion.dataset.dragBound = "true";
    dragRegion.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || isInteractiveDragTarget(event.target)) {
        return;
      }

      startTauriWindowDrag();
    });
  }

  function isInteractiveDragTarget(target) {
    return Boolean(target?.closest("button, input, select, textarea, a, label, [role='button']"));
  }

  function startTauriWindowDrag() {
    try {
      const tauriWindow = window.__TAURI__?.window;
      const currentWindow = tauriWindow?.getCurrentWindow?.();
      const dragResult = currentWindow?.startDragging?.() || tauriWindow?.appWindow?.startDragging?.();

      if (dragResult && typeof dragResult.catch === "function") {
        dragResult.catch(() => {});
      }
    } catch {
      // The web version has no Tauri window API; this is intentionally a no-op.
    }
  }

  // Connects UI controls, keyboard shortcuts, and browser events to app logic.
  function bindEvents() {
    elements.startPauseButton.addEventListener("click", toggleTimer);
    elements.resetButton.addEventListener("click", resetTimer);
    elements.skipButton.addEventListener("click", () => finishMode({ counted: false, automatic: false }));

    elements.modeTabs.forEach((button) => {
      button.addEventListener("click", () => switchMode(button.dataset.mode));
    });

    [
      elements.focusMinutes,
      elements.shortMinutes,
      elements.longMinutes,
      elements.longEvery
    ].forEach((input) => {
      input.addEventListener("change", () => updateNumberSetting(input));
      input.addEventListener("blur", () => updateNumberSetting(input));
    });

    elements.autoStartToggle.addEventListener("change", () => {
      state.settings.autoStart = elements.autoStartToggle.checked;
      saveState();
    });

    elements.soundToggle.addEventListener("change", () => {
      state.settings.sound = elements.soundToggle.checked;
      if (state.settings.sound) unlockAudio();
      saveState();
    });

    if (elements.webFocusMinutes) {
      elements.webFocusMinutes.addEventListener("change", () => updateWebNumberSetting(elements.webFocusMinutes, "focusMinutes"));
      elements.webFocusMinutes.addEventListener("blur", () => updateWebNumberSetting(elements.webFocusMinutes, "focusMinutes"));
    }
    if (elements.webShortMinutes) {
      elements.webShortMinutes.addEventListener("change", () => updateWebNumberSetting(elements.webShortMinutes, "shortMinutes"));
      elements.webShortMinutes.addEventListener("blur", () => updateWebNumberSetting(elements.webShortMinutes, "shortMinutes"));
    }
    if (elements.webLongMinutes) {
      elements.webLongMinutes.addEventListener("change", () => updateWebNumberSetting(elements.webLongMinutes, "longMinutes"));
      elements.webLongMinutes.addEventListener("blur", () => updateWebNumberSetting(elements.webLongMinutes, "longMinutes"));
    }
    if (elements.webLongEvery) {
      elements.webLongEvery.addEventListener("change", () => updateWebNumberSetting(elements.webLongEvery, "longEvery"));
      elements.webLongEvery.addEventListener("blur", () => updateWebNumberSetting(elements.webLongEvery, "longEvery"));
    }
    if (elements.webAutoStartToggle) {
      elements.webAutoStartToggle.addEventListener("change", () => {
        state.settings.autoStart = elements.webAutoStartToggle.checked;
        if (elements.autoStartToggle) elements.autoStartToggle.checked = elements.webAutoStartToggle.checked;
        saveState();
      });
    }
    if (elements.webSoundToggle) {
      elements.webSoundToggle.addEventListener("change", () => {
        state.settings.sound = elements.webSoundToggle.checked;
        if (elements.soundToggle) elements.soundToggle.checked = elements.webSoundToggle.checked;
        if (state.settings.sound) unlockAudio();
        saveState();
      });
    }
    if (elements.webNotifyButton) {
      elements.webNotifyButton.addEventListener("click", () => {
        if (elements.notifyButton) elements.notifyButton.click();
        else requestNotifications();
      });
    }
    if (elements.webClearStatsButton) {
      elements.webClearStatsButton.addEventListener("click", clearFocusStats);
    }

    elements.ambientManageButton.addEventListener("click", openAmbientDialog);
    elements.ambientCloseButton.addEventListener("click", closeAmbientDialog);
    elements.ambientOverlay.addEventListener("click", (event) => {
      if (event.target === elements.ambientOverlay) {
        closeAmbientDialog();
      }
    });
    elements.ambientToggleButton.addEventListener("click", toggleAmbientPlayback);
    elements.ambientVolume.addEventListener("input", updateAmbientVolume);

    elements.notifyButton.addEventListener("click", requestNotifications);
    elements.clearStatsButton.addEventListener("click", clearFocusStats);

    if (elements.webAmbientButton) {
      elements.webAmbientButton.addEventListener("click", openAmbientDialog);
    }
    if (elements.webAppearanceButton) {
      elements.webAppearanceButton.addEventListener("click", openAppearanceDialog);
    }
    if (elements.webAppearanceCloseButton) {
      elements.webAppearanceCloseButton.addEventListener("click", closeAppearanceDialog);
    }
    if (elements.webAppearanceOverlay) {
      elements.webAppearanceOverlay.addEventListener("click", (event) => {
        if (event.target === elements.webAppearanceOverlay) {
          closeAppearanceDialog();
        }
      });
    }
    if (elements.webAppearanceFileInput) {
      elements.webAppearanceFileInput.addEventListener("change", handleCustomImageUpload);
    }
    if (elements.webOpacitySlider) {
      elements.webOpacitySlider.addEventListener("input", updateGlassOpacity);
    }
    if (elements.webBlurSlider) {
      elements.webBlurSlider.addEventListener("input", updateGlassBlur);
    }
    if (elements.cleanGlassButton) {
      elements.cleanGlassButton.addEventListener("click", toggleCleanGlass);
    }
    if (elements.wipeGlassButton) {
      elements.wipeGlassButton.addEventListener("click", wipeRainWindow);
    }
    if (elements.webSettingsButton) {
      elements.webSettingsButton.addEventListener("click", openWebSettings);
    }
    if (elements.webSettingsCloseButton) {
      elements.webSettingsCloseButton.addEventListener("click", closeWebSettings);
    }
    if (elements.webSettingsOverlay) {
      elements.webSettingsOverlay.addEventListener("click", (event) => {
        if (event.target === elements.webSettingsOverlay) {
          closeWebSettings();
        }
      });
    }

    if (reduceMotionQuery) {
      if (typeof reduceMotionQuery.addEventListener === "function") {
        reduceMotionQuery.addEventListener("change", handleMotionPreferenceChange);
      } else if (typeof reduceMotionQuery.addListener === "function") {
        reduceMotionQuery.addListener(handleMotionPreferenceChange);
      }
    }

    document.addEventListener("pointerdown", startGlassStroke, { passive: false });
    document.addEventListener("pointermove", moveGlassStroke, { passive: false });
    document.addEventListener("pointerup", finishGlassStrokeFromEvent);
    document.addEventListener("pointercancel", cancelGlassStrokeFromEvent);
    window.addEventListener("blur", () => {
      if (glassStroke) endGlassStroke();
    });
    window.addEventListener("resize", () => {
      window.clearTimeout(rainResizeTimer);
      rainResizeTimer = window.setTimeout(resizeRainEngine, 140);
    });

    document.addEventListener("visibilitychange", () => {
      rainLastFrame = 0;
      if (document.hidden || !state.isRunning) {
        return;
      }

      if (secondsRemaining() <= 0) {
        finishMode({ counted: true, automatic: true });
        return;
      }

      scheduleCompletionTimer();
      requestWakeLock();
      render();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.ambientOverlay.hidden) {
        closeAmbientDialog();
        return;
      }

      const tagName = event.target && event.target.tagName;
      const isTyping = tagName === "INPUT" || tagName === "TEXTAREA";

      if (isTyping) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        toggleTimer();
      } else if (event.key.toLowerCase() === "r") {
        resetTimer();
      } else if (event.key.toLowerCase() === "s") {
        finishMode({ counted: false, automatic: false });
      } else if (event.key === "1") {
        switchMode("focus");
      } else if (event.key === "2") {
        switchMode("short");
      } else if (event.key === "3") {
        switchMode("long");
      }
    });

    window.addEventListener("beforeunload", () => {
      if (state.isRunning) {
        state.remaining = secondsRemaining();
      }
      saveState();
    });
  }

  // Reads saved state and merges it with defaults so newly added settings still
  // exist for users who already had older saved data.
  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || typeof saved !== "object") {
        return cloneDefaults();
      }

      const merged = {
        ...cloneDefaults(),
        ...saved,
        settings: {
          ...defaults.settings,
          ...(saved.settings || {})
        }
      };

      if (!modes[merged.mode]) {
        merged.mode = defaults.mode;
      }

      normaliseLoadedState(merged);
      return merged;
    } catch {
      return cloneDefaults();
    }
  }

  // Make a deep copy so nested objects like settings are not shared by reference.
  function cloneDefaults() {
    return JSON.parse(JSON.stringify(defaults));
  }

  // localStorage can be edited or contain old/broken values, so clamp anything
  // user-facing before the app uses it.
  function normaliseLoadedState(nextState) {
    nextState.settings.focusMinutes = boundedInteger(nextState.settings.focusMinutes, 1, 180, defaults.settings.focusMinutes);
    nextState.settings.shortMinutes = boundedInteger(nextState.settings.shortMinutes, 1, 90, defaults.settings.shortMinutes);
    nextState.settings.longMinutes = boundedInteger(nextState.settings.longMinutes, 1, 120, defaults.settings.longMinutes);
    nextState.settings.longEvery = boundedInteger(nextState.settings.longEvery, 2, 12, defaults.settings.longEvery);
    nextState.completedInCycle = boundedInteger(nextState.completedInCycle, 0, nextState.settings.longEvery - 1, 0);
    nextState.todayFocusSessions = boundedInteger(nextState.todayFocusSessions, 0, 10000, 0);
    nextState.todayFocusMinutes = boundedInteger(nextState.todayFocusMinutes, 0, 100000, 0);
    const savedAmbientSounds = Array.isArray(nextState.settings.ambientSounds)
      ? nextState.settings.ambientSounds
      : [];
    const legacyAmbientSounds = ambientSounds[nextState.settings.ambientSound] && nextState.settings.ambientSound !== "off"
      ? [nextState.settings.ambientSound]
      : defaults.settings.ambientSounds;
    const normalisedAmbientSounds = normaliseAmbientSoundKeys(savedAmbientSounds);
    setAmbientSelection(normalisedAmbientSounds.length ? normalisedAmbientSounds : legacyAmbientSounds, nextState);
    nextState.settings.ambientVolume = boundedInteger(nextState.settings.ambientVolume, 0, 100, defaults.settings.ambientVolume);
    nextState.settings.ambientSoundVolumes = normaliseAmbientSoundVolumes(nextState.settings.ambientSoundVolumes);
    const bundledPaths = new Set(bundledBackgrounds.map(({ file }) => `assets/Images/${file}`));
    const savedBackground = nextState.settings.backgroundImage;
    if (!savedBackground || savedBackground === "none"
      || (!savedBackground.startsWith("data:") && !bundledPaths.has(savedBackground))) {
      // Plain glass was removed; migrate empty or older bundled backgrounds to the default photo.
      nextState.settings.backgroundImage = DEFAULT_BACKGROUND;
    }

    if (!Number.isFinite(Number(nextState.currentDuration)) || Number(nextState.currentDuration) <= 0) {
      nextState.currentDuration = durationFor(nextState.mode, nextState.settings);
    }

    if (!Number.isFinite(Number(nextState.remaining)) || Number(nextState.remaining) < 0) {
      nextState.remaining = nextState.currentDuration;
    }
  }

  // Converts any input to a whole number within an allowed range.
  function boundedInteger(value, min, max, fallback) {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, number));
  }

  function normaliseAmbientSoundKeys(soundKeys) {
    if (!Array.isArray(soundKeys)) {
      return [];
    }

    return Array.from(new Set(soundKeys.filter((soundKey) => ambientSounds[soundKey] && ambientSounds[soundKey].src)));
  }

  function normaliseAmbientSoundVolumes(soundVolumes) {
    const normalisedVolumes = {};
    const savedVolumes = soundVolumes && typeof soundVolumes === "object" ? soundVolumes : {};

    Object.keys(ambientSounds).forEach((soundKey) => {
      if (ambientSounds[soundKey].src) {
        normalisedVolumes[soundKey] = boundedInteger(savedVolumes[soundKey], 0, 100, 100);
      }
    });

    return normalisedVolumes;
  }

  function ambientSoundVolume(soundKey) {
    const savedVolumes = state.settings.ambientSoundVolumes || {};
    return boundedInteger(savedVolumes[soundKey], 0, 100, 100);
  }

  function setAmbientSoundVolume(soundKey, value) {
    if (!state.settings.ambientSoundVolumes || typeof state.settings.ambientSoundVolumes !== "object") {
      state.settings.ambientSoundVolumes = normaliseAmbientSoundVolumes({});
    }

    state.settings.ambientSoundVolumes[soundKey] = boundedInteger(value, 0, 100, 100);
  }

  function selectedAmbientSoundKeys() {
    return normaliseAmbientSoundKeys(state.settings.ambientSounds);
  }

  function setAmbientSelection(soundKeys, targetState = state) {
    targetState.settings.ambientSounds = normaliseAmbientSoundKeys(soundKeys);
    targetState.settings.ambientSound = targetState.settings.ambientSounds[0] || "off";
  }

  // Persist the full app state after each meaningful change. Callers run
  // render() immediately after, so a storage failure (private browsing,
  // quota exceeded, storage disabled) must never throw — otherwise the UI
  // freezes on stale values. The app keeps working in memory.
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      console.warn("Could not save state to localStorage:", error);
    }
  }

  // Daily stats reset automatically when the calendar day changes.
  function rollTodayIfNeeded() {
    const currentKey = todayKey();
    if (state.todayKey !== currentKey) {
      state.todayKey = currentKey;
      state.todayFocusSessions = 0;
      state.todayFocusMinutes = 0;
      saveState();
    }
  }

  // Rebuild a running timer after reload by comparing the saved end time with
  // the current clock. This keeps timing accurate even if the tab was closed.
  function restoreRunningTimer() {
    if (!state.isRunning || !state.endAt) {
      state.isRunning = false;
      state.endAt = null;
      state.currentDuration = state.currentDuration || modeDuration(state.mode);
      state.remaining = clampRemaining(state.remaining);
      return;
    }

    const remaining = Math.ceil((state.endAt - Date.now()) / 1000);
    if (remaining > 0) {
      state.remaining = remaining;
      return;
    }

    completeExpiredRunningTimer();
  }

  // If the app was closed when the timer elapsed, advance the saved state once
  // without replaying alerts or sounds on the next launch.
  function completeExpiredRunningTimer() {
    const completedMode = state.mode;
    const completedAt = state.endAt || Date.now();
    const completedDuration = state.currentDuration || modeDuration(completedMode);
    const countedFocus = applyFocusCompletion(completedMode, true, completedAt, completedDuration);
    const nextMode = getNextMode(completedMode, countedFocus);

    state.mode = nextMode;
    state.currentDuration = modeDuration(nextMode);
    state.remaining = state.currentDuration;
    state.isRunning = false;
    state.endAt = null;
    saveState();
  }

  // Push saved state into form controls before the user starts interacting.
  function syncInputs() {
    elements.focusMinutes.value = state.settings.focusMinutes;
    elements.shortMinutes.value = state.settings.shortMinutes;
    elements.longMinutes.value = state.settings.longMinutes;
    elements.longEvery.value = state.settings.longEvery;
    elements.autoStartToggle.checked = state.settings.autoStart;
    elements.soundToggle.checked = state.settings.sound;
    elements.ambientVolume.value = state.settings.ambientVolume;
    elements.ambientVolumeValue.textContent = `${state.settings.ambientVolume}%`;
    updateNotificationButton();
  }

  function toggleTimer() {
    if (state.isRunning) {
      pauseTimer();
    } else {
      startTimer();
    }
  }

  // Starts the current mode and stores an absolute end timestamp for accuracy.
  function startTimer() {
    if (state.remaining <= 0) {
      state.currentDuration = modeDuration(state.mode);
      state.remaining = state.currentDuration;
    }

    state.currentDuration = state.currentDuration || modeDuration(state.mode);
    unlockAudio();
    startAmbientSounds();
    state.isRunning = true;
    state.endAt = Date.now() + state.remaining * 1000;
    setTicking(true);
    requestWakeLock();
    saveState();
    render();
  }

  // Pauses by converting the absolute end time back into remaining seconds.
  function pauseTimer() {
    state.remaining = secondsRemaining();
    state.isRunning = false;
    state.endAt = null;
    setTicking(false);
    releaseWakeLock();
    saveState();
    render();
  }

  // Resets the current mode to its configured duration without changing modes.
  function resetTimer() {
    state.isRunning = false;
    state.endAt = null;
    state.currentDuration = modeDuration(state.mode);
    state.remaining = state.currentDuration;
    setTicking(false);
    releaseWakeLock();
    saveState();
    render();
  }

  // Manual mode changes stop the timer and load that mode's full duration.
  function switchMode(nextMode) {
    if (!modes[nextMode] || nextMode === state.mode) {
      return;
    }

    state.mode = nextMode;
    state.isRunning = false;
    state.endAt = null;
    state.currentDuration = modeDuration(nextMode);
    state.remaining = state.currentDuration;
    setTicking(false);
    releaseWakeLock();
    saveState();
    render();
  }

  // Shared completion flow for real timer endings and manual skips.
  // counted controls whether focus stats increase; automatic controls alerts.
  function finishMode({ counted, automatic }) {
    const completedMode = state.mode;
    const completedDuration = state.currentDuration || modeDuration(completedMode);
    // Use the scheduled end timestamp so a late background callback still
    // credits the session to the day it actually finished.
    const completedAt = automatic && state.endAt ? state.endAt : Date.now();
    const countedFocus = applyFocusCompletion(completedMode, counted, completedAt, completedDuration);

    const nextMode = getNextMode(completedMode, countedFocus);
    state.mode = nextMode;
    state.currentDuration = modeDuration(nextMode);
    state.remaining = state.currentDuration;
    state.isRunning = false;
    state.endAt = null;
    setTicking(false);

    if (automatic && state.settings.autoStart) {
      // Start the next session inside the same state transition. It is saved
      // as already running, so throttling or an alert error cannot leave it
      // paused or lose the auto-start.
      state.isRunning = true;
      state.endAt = Date.now() + state.currentDuration * 1000;
      setTicking(true);
      startAmbientSounds();
    } else {
      releaseWakeLock();
    }

    saveState();
    render();

    if (automatic) {
      announceCompletion(completedMode);
    }
  }

  function applyFocusCompletion(completedMode, counted, completedAt, completedDuration) {
    const isFocus = completedMode === "focus";
    const countedFocus = counted && isFocus;

    if (isFocus) {
      state.completedInCycle = (state.completedInCycle + 1) % state.settings.longEvery;
    }

    if (!countedFocus) {
      return false;
    }

    const completedDayKey = todayKey(new Date(completedAt));
    rollTodayIfNeeded();

    if (completedDayKey === state.todayKey) {
      state.todayFocusSessions += 1;
      state.todayFocusMinutes += Math.round(completedDuration / 60);
    }

    return true;
  }

  // Decide whether the next session should be focus, short break, or long break.
  function getNextMode(completedMode, countedFocus) {
    if (completedMode !== "focus") {
      return "focus";
    }

    return state.completedInCycle === 0 ? "long" : "short";
  }

  function clearCompletionTimer() {
    completionToken += 1;
    if (completionHandle !== null) {
      window.clearTimeout(completionHandle);
      completionHandle = null;
    }
  }

  // A dedicated deadline timeout survives background throttling much better
  // than a polling interval. Short nested timeout chains are also less likely
  // to be delayed by browser timer alignment.
  function scheduleCompletionTimer() {
    clearCompletionTimer();
    if (!state.isRunning || !state.endAt) {
      return;
    }

    const token = completionToken;
    const targetEndAt = state.endAt;
    const delay = Math.max(0, targetEndAt - Date.now()) + COMPLETION_GUARD_MS;
    completionHandle = window.setTimeout(() => {
      // A stale callback must not clear the handle of a newer schedule.
      if (token !== completionToken) {
        return;
      }
      completionHandle = null;
      if (!state.isRunning || state.endAt !== targetEndAt) {
        return;
      }

      if (secondsRemaining() > 0) {
        scheduleCompletionTimer();
        return;
      }

      finishMode({ counted: true, automatic: true });
    }, delay);
  }

  // The interval only refreshes visible UI. Completion is driven by both the
  // deadline timeout above and this check when a throttled callback finally runs.
  function setTicking(shouldTick) {
    window.clearInterval(tickHandle);
    tickHandle = null;
    tickGeneration += 1;
    const generation = tickGeneration;
    clearCompletionTimer();

    if (!shouldTick) {
      return;
    }

    tickHandle = window.setInterval(() => {
      if (generation !== tickGeneration || !state.isRunning) {
        return;
      }

      const remaining = secondsRemaining();
      state.remaining = remaining;

      if (remaining <= 0) {
        finishMode({ counted: true, automatic: true });
        return;
      }

      render();
    }, 1000);

    scheduleCompletionTimer();
  }

  // Calculate remaining time from the saved end timestamp when running.
  function secondsRemaining() {
    if (!state.isRunning || !state.endAt) {
      return clampRemaining(state.remaining);
    }

    return Math.max(0, Math.ceil((state.endAt - Date.now()) / 1000));
  }

  // Look up the duration for a mode using the current settings.
  function modeDuration(mode) {
    return durationFor(mode, state.settings);
  }

  // Convert a mode's minutes setting into seconds.
  function durationFor(mode, settings) {
    return Math.round(Number(settings[modes[mode].durationKey]) * 60);
  }

  // Keep remaining seconds usable if loaded state or form input is invalid.
  function clampRemaining(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
      return modeDuration(state.mode);
    }
    return Math.round(number);
  }

  // Validate a numeric setting, save it, and update the visible timer if needed.
  function updateNumberSetting(input) {
    const min = Number(input.min || 1);
    const max = Number(input.max || 180);
    const value = Math.min(max, Math.max(min, Math.round(Number(input.value) || min)));
    input.value = value;
    state.settings[input.id] = value;

    if (input.id === "longEvery") {
      state.completedInCycle = Math.min(state.completedInCycle, value - 1);
    }

    if (!state.isRunning && modes[state.mode].durationKey === input.id) {
      state.currentDuration = modeDuration(state.mode);
      state.remaining = state.currentDuration;
    }

    saveState();
    render();
  }

  // Web-only: validate a numeric setting in the settings overlay.
  function updateWebNumberSetting(input, settingKey) {
    const min = Number(input.min || 1);
    const max = Number(input.max || 180);
    const value = Math.min(max, Math.max(min, Math.round(Number(input.value) || min)));
    input.value = value;
    state.settings[settingKey] = value;

    if (settingKey === "longEvery") {
      state.completedInCycle = Math.min(state.completedInCycle, value - 1);
    }

    if (!state.isRunning && modes[state.mode].durationKey === settingKey) {
      state.currentDuration = modeDuration(state.mode);
      state.remaining = state.currentDuration;
    }

    const sideInput = elements[settingKey];
    if (sideInput) {
      sideInput.value = value;
    }

    saveState();
    render();
  }

  // Clear today's focus counters and reset the cycle position.
  function clearFocusStats() {
    rollTodayIfNeeded();
    state.todayFocusSessions = 0;
    state.todayFocusMinutes = 0;
    state.completedInCycle = 0;
    saveState();
    render();
    setTransientStatus("Stats cleared");
  }

  function openAmbientDialog() {
    lastAmbientTrigger = document.activeElement;
    elements.ambientOverlay.hidden = false;
    elements.body.classList.add("ambient-open");
    renderAmbientControls();
    elements.ambientCloseButton.focus();
  }

  function closeAmbientDialog() {
    elements.ambientOverlay.hidden = true;
    elements.body.classList.remove("ambient-open");

    if (lastAmbientTrigger && typeof lastAmbientTrigger.focus === "function") {
      lastAmbientTrigger.focus();
    }
  }

  // Toggle ambient tracks. Choosing a rain option starts playback immediately
  // because the click is a trusted browser audio gesture.
  async function chooseAmbientSound(soundKey) {
    if (!ambientSounds[soundKey]) {
      return;
    }

    if (soundKey === "off") {
      setAmbientSelection([]);
      stopAmbientSounds({ remove: true });
      saveState();
      render();
      return;
    } else {
      const selectedSoundKeys = selectedAmbientSoundKeys();
      const isSelected = selectedSoundKeys.includes(soundKey);
      const nextSoundKeys = isSelected
        ? selectedSoundKeys.filter((selectedSoundKey) => selectedSoundKey !== soundKey)
        : [...selectedSoundKeys, soundKey];

      setAmbientSelection(nextSoundKeys);

      if (isSelected) {
        stopAmbientTrack(soundKey, { remove: true });
      } else {
        saveState();
        render();
        const started = await startAmbientTrack(soundKey);
        if (!started && selectedAmbientSoundKeys().includes(soundKey)) {
          setTransientStatus("Sound blocked");
        }
      }
    }

    saveState();
    render();
  }

  // Ambient Sounds can run independently from the timer.
  async function toggleAmbientPlayback() {
    if (!selectedAmbientSoundKeys().length) {
      return;
    }

    if (ambientIsPlaying() || ambientIsPending()) {
      stopAmbientSounds();
    } else {
      await startAmbientSounds();
    }

    render();
  }

  // Store volume as a percentage so it survives reloads cleanly.
  function updateAmbientVolume() {
    state.settings.ambientVolume = boundedInteger(elements.ambientVolume.value, 0, 100, defaults.settings.ambientVolume);
    elements.ambientVolume.value = state.settings.ambientVolume;
    elements.ambientVolumeValue.textContent = `${state.settings.ambientVolume}%`;
    applyAmbientVolume();
    saveState();
  }

  function updateAmbientSoundVolume(soundKey, input, valueLabel) {
    if (!ambientSounds[soundKey] || !ambientSounds[soundKey].src) {
      return;
    }

    setAmbientSoundVolume(soundKey, input.value);
    input.value = ambientSoundVolume(soundKey);
    valueLabel.textContent = `${ambientSoundVolume(soundKey)}%`;
    applyAmbientVolume();
    saveState();
  }

  // Each selected ambience owns two audio elements so tracks can layer while
  // still crossfading smoothly at their individual loop points.
  async function startAmbientSounds() {
    const soundKeys = selectedAmbientSoundKeys();
    if (!soundKeys.length) {
      stopAmbientSounds();
      return;
    }

    const results = await Promise.all(soundKeys.map((soundKey) => startAmbientTrack(soundKey)));
    if (results.some((started) => !started)) {
      setTransientStatus("Sound blocked");
    }
    renderAmbientControls();
  }

  async function startAmbientTrack(soundKey) {
    const track = prepareAmbientTrack(soundKey);
    if (!track) {
      return false;
    }

    if (track.isPlaying || track.isPending) {
      applyAmbientTrackVolume(track);
      return true;
    }

    const activePlayer = track.players[track.activeIndex];
    const playToken = track.playToken + 1;
    track.playToken = playToken;
    track.isPending = true;
    activePlayer.loop = false;
    activePlayer.currentTime = 0;
    resetAmbientModulation(track);
    activePlayer.volume = currentAmbientTrackVolume(track);

    try {
      await activePlayer.play();
      if (track.playToken !== playToken || !selectedAmbientSoundKeys().includes(soundKey)) {
        activePlayer.pause();
        activePlayer.currentTime = 0;
        activePlayer.volume = 0;
        return false;
      }

      track.isPlaying = true;
      startAmbientLoopMonitor(track);
      startAmbientModulation(track);
      return true;
    } catch {
      track.isPlaying = false;
      return false;
    } finally {
      track.isPending = false;
      renderAmbientControls();
    }
  }

  function stopAmbientSounds({ remove = false } = {}) {
    Object.keys(ambientState.tracks).forEach((soundKey) => {
      stopAmbientTrack(soundKey, { remove });
    });

    renderAmbientControls();
  }

  function stopAmbientTrack(soundKey, { remove = false } = {}) {
    const track = ambientState.tracks[soundKey];
    if (!track) {
      return;
    }

    window.clearInterval(track.loopHandle);
    window.clearInterval(track.fadeHandle);
    window.clearInterval(track.modulationHandle);
    track.loopHandle = null;
    track.fadeHandle = null;
    track.modulationHandle = null;
    track.playToken += 1;
    track.isPlaying = false;
    track.isPending = false;
    track.isCrossfading = false;

    track.players.forEach((player) => {
      player.pause();
      player.currentTime = 0;
      player.loop = false;
      player.volume = 0;
    });

    if (remove) {
      delete ambientState.tracks[soundKey];
    }
  }

  function prepareAmbientTrack(soundKey) {
    const sound = ambientSounds[soundKey];
    if (!sound || !sound.src) {
      return null;
    }

    const existingTrack = ambientState.tracks[soundKey];
    if (existingTrack && existingTrack.players.length === 2) {
      return existingTrack;
    }

    if (existingTrack) {
      stopAmbientTrack(soundKey, { remove: true });
    }

    ambientState.tracks[soundKey] = createAmbientTrack(soundKey, sound.src);
    return ambientState.tracks[soundKey];
  }

  function createAmbientTrack(soundKey, src) {
    const sound = ambientSounds[soundKey];
    const track = {
      soundKey,
      players: [],
      activeIndex: 0,
      lastStartTime: 0,
      loopHandle: null,
      fadeHandle: null,
      modulationHandle: null,
      modulation: sound && sound.modulate ? createAmbientModulation() : null,
      isPlaying: false,
      isPending: false,
      isCrossfading: false,
      crossfadeRetryAt: 0,
      playToken: 0
    };
    track.players = [createAmbientPlayer(src), createAmbientPlayer(src)];
    track.players.forEach((player) => {
      player.addEventListener("ended", () => recoverAmbientTrack(track, player));
    });
    return track;
  }

  // Safety net: the crossfade is scheduled by a polled interval that browsers
  // throttle hard in background tabs. If the window is missed the active
  // player reaches the end of the file and playback would fall into silence,
  // so switch to the other player the moment "ended" fires.
  function recoverAmbientTrack(track, player) {
    if (!track.isPlaying || track.isCrossfading) {
      return;
    }
    if (track.players[track.activeIndex] !== player) {
      return;
    }
    crossfadeAmbientPlayers(track, 1.2);
  }

  function createAmbientPlayer(src) {
    const player = new Audio(src);
    player.preload = "auto";
    player.loop = false;
    player.volume = 0;
    return player;
  }

  function startAmbientLoopMonitor(track) {
    window.clearInterval(track.loopHandle);
    track.loopHandle = window.setInterval(() => checkAmbientLoop(track), AMBIENT_LOOP_POLL_MS);
  }

  function checkAmbientLoop(track) {
    if (!track.isPlaying || track.isCrossfading) {
      return;
    }
    // After a failed crossfade, pause retry attempts briefly instead of
    // hammering play() on every 120ms tick.
    if (window.performance.now() < track.crossfadeRetryAt) {
      return;
    }

    const activePlayer = track.players[track.activeIndex];
    if (!activePlayer || !Number.isFinite(activePlayer.duration) || activePlayer.duration <= 0) {
      return;
    }
    activePlayer.loop = false;

    const fadeSeconds = ambientCrossfadeSeconds(activePlayer.duration);
    const edgeGuardSeconds = ambientLoopEdgeGuardSeconds(activePlayer.duration);
    if (activePlayer.duration - activePlayer.currentTime <= fadeSeconds + edgeGuardSeconds) {
      crossfadeAmbientPlayers(track, fadeSeconds);
    }
  }

  async function crossfadeAmbientPlayers(track, fadeSeconds) {
    const fromPlayer = track.players[track.activeIndex];
    const nextIndex = track.activeIndex === 0 ? 1 : 0;
    const toPlayer = track.players[nextIndex];
    const fadeToken = track.playToken;

    if (!fromPlayer || !toPlayer) {
      return;
    }

    track.isCrossfading = true;
    fromPlayer.loop = false;
    toPlayer.loop = false;
    toPlayer.pause();
    setAmbientPlayerTime(toPlayer, ambientLoopStartTime(track, fromPlayer.duration));
    toPlayer.volume = 0;

    try {
      await toPlayer.play();
      if (track.playToken !== fadeToken || !selectedAmbientSoundKeys().includes(track.soundKey)) {
        toPlayer.pause();
        toPlayer.currentTime = 0;
        toPlayer.volume = 0;
        track.isCrossfading = false;
        return;
      }
    } catch {
      // Fall back to a crude native loop so audio never goes silent while a
      // retry is scheduled. Setting loop on an already-ended element does
      // nothing, so also kick playback back to life.
      fromPlayer.loop = true;
      fromPlayer.play().catch(() => {});
      track.crossfadeRetryAt = window.performance.now() + 1500;
      track.isCrossfading = false;
      return;
    }

    const startedAt = window.performance.now();
    window.clearInterval(track.fadeHandle);
    track.fadeHandle = window.setInterval(() => {
      const elapsed = (window.performance.now() - startedAt) / 1000;
      const progress = Math.min(1, elapsed / fadeSeconds);
      const fadeOut = Math.cos(progress * Math.PI * 0.5);
      const fadeIn = Math.sin(progress * Math.PI * 0.5);
      const targetVolume = currentAmbientTrackVolume(track);

      fromPlayer.volume = targetVolume * fadeOut;
      toPlayer.volume = targetVolume * fadeIn;

      if (progress >= 1) {
        window.clearInterval(track.fadeHandle);
        track.fadeHandle = null;
        fromPlayer.pause();
        fromPlayer.currentTime = 0;
        fromPlayer.volume = 0;
        toPlayer.volume = currentAmbientTrackVolume(track);
        track.activeIndex = nextIndex;
        track.isCrossfading = false;
      }
    }, 40);
  }

  function ambientCrossfadeSeconds(duration) {
    if (!Number.isFinite(duration) || duration <= 0) {
      return AMBIENT_CROSSFADE_SECONDS;
    }

    return Math.min(AMBIENT_CROSSFADE_SECONDS, Math.max(1.2, duration * 0.18));
  }

  function ambientLoopEdgeGuardSeconds(duration) {
    if (!Number.isFinite(duration) || duration <= AMBIENT_LOOP_EDGE_GUARD_SECONDS * 4) {
      return 0;
    }

    return Math.min(AMBIENT_LOOP_EDGE_GUARD_SECONDS, duration * 0.04);
  }

  function ambientLoopStartTime(track, duration) {
    const edgeGuardSeconds = ambientLoopEdgeGuardSeconds(duration);
    const fadeSeconds = ambientCrossfadeSeconds(duration);

    if (!Number.isFinite(duration) || duration <= edgeGuardSeconds + fadeSeconds + 6) {
      track.lastStartTime = 0;
      return 0;
    }

    const earliestStart = edgeGuardSeconds;
    const latestStart = Math.max(earliestStart, duration - edgeGuardSeconds - fadeSeconds - 10);
    const startRange = latestStart - earliestStart;

    if (startRange <= 0.5) {
      track.lastStartTime = earliestStart;
      return earliestStart;
    }

    let startTime = earliestStart + Math.random() * startRange;

    if (startRange > 16 && Math.abs(startTime - track.lastStartTime) < 8) {
      startTime = earliestStart + ((startTime - earliestStart + startRange * 0.5) % startRange);
    }

    track.lastStartTime = startTime;
    return startTime;
  }

  function setAmbientPlayerTime(player, seconds) {
    try {
      player.currentTime = seconds;
    } catch {
      player.currentTime = 0;
    }
  }

  function applyAmbientVolume() {
    ambientTracks().forEach(applyAmbientTrackVolume);
  }

  function applyAmbientTrackVolume(track) {
    const targetVolume = currentAmbientTrackVolume(track);
    track.players.forEach((player, index) => {
      if (!player.paused && !track.isCrossfading) {
        player.volume = index === track.activeIndex ? targetVolume : 0;
      }
    });
  }

  function createAmbientModulation() {
    return {
      periodA: 5.5 + Math.random() * 5.5,
      periodB: 2.2 + Math.random() * 2.3,
      phaseA: Math.random() * Math.PI * 2,
      phaseB: Math.random() * Math.PI * 2,
      startedAt: window.performance.now()
    };
  }

  function resetAmbientModulation(track) {
    if (!track.modulation) return;
    track.modulation = createAmbientModulation();
  }

  function startAmbientModulation(track) {
    if (!track.modulation || track.modulationHandle !== null) return;
    track.modulationHandle = window.setInterval(() => {
      if (track.isPlaying) {
        applyAmbientTrackVolume(track);
      }
    }, AMBIENT_MODULATION_POLL_MS);
  }

  function ambientModulationMultiplier(track) {
    const sound = ambientSounds[track.soundKey];
    if (!track.modulation || !sound || !sound.modulate) {
      return 1;
    }
    const elapsed = (window.performance.now() - track.modulation.startedAt) / 1000;
    const slow = Math.sin((elapsed / track.modulation.periodA) * Math.PI * 2 + track.modulation.phaseA);
    const fast = Math.sin((elapsed / track.modulation.periodB) * Math.PI * 2 + track.modulation.phaseB);
    const wave = 0.8 * slow + 0.2 * fast;
    const [min, max] = sound.modulationRange || [0.55, 1];
    const normalized = Math.min(1, Math.max(0, (wave + 1) / 2));
    return min + (max - min) * normalized;
  }

  function currentAmbientTrackVolume(track) {
    return targetAmbientVolume(track.soundKey) * ambientModulationMultiplier(track);
  }

  function ambientTracks() {
    return Object.values(ambientState.tracks);
  }

  function ambientIsPlaying() {
    return ambientTracks().some((track) => track.isPlaying);
  }

  function ambientIsPending() {
    return ambientTracks().some((track) => track.isPending);
  }

  function targetAmbientVolume(soundKey) {
    const globalVolume = Math.min(1, Math.max(0, state.settings.ambientVolume / 100));
    const soundVolume = ambientSounds[soundKey] && ambientSounds[soundKey].src
      ? ambientSoundVolume(soundKey) / 100
      : 1;
    return Math.min(1, Math.max(0, globalVolume * soundVolume));
  }

  // Ask for notification permission and store the user's choice.
  async function requestNotifications() {
    if (!("Notification" in window)) {
      setTransientStatus("Unsupported");
      state.settings.notifications = false;
      saveState();
      updateNotificationButton();
      return;
    }

    try {
      const permissionResult = Notification.requestPermission();
      const permission = permissionResult && typeof permissionResult.then === "function"
        ? await permissionResult
        : Notification.permission;
      state.settings.notifications = permission === "granted";
      setTransientStatus(permission === "granted" ? "Notifications on" : "Notifications off");
      saveState();
      updateNotificationButton();
    } catch {
      state.settings.notifications = false;
      setTransientStatus("Notifications off");
      saveState();
      updateNotificationButton();
    }
  }

  // Keep both notification buttons honest about browser support and permission.
  function updateNotificationButton() {
    const buttons = [elements.notifyButton, elements.webNotifyButton].filter(Boolean);
    if (buttons.length === 0) return;

    if (!("Notification" in window)) {
      buttons.forEach((button) => {
        button.textContent = "Notifications unavailable";
        button.disabled = true;
      });
      return;
    }

    let label = "Enable notifications";
    if (Notification.permission === "granted" && state.settings.notifications) {
      label = "Notifications enabled";
    } else if (Notification.permission === "denied") {
      label = "Notifications blocked";
    }

    buttons.forEach((button) => {
      button.textContent = label;
      button.disabled = false;
    });
  }

  // Runs the completion feedback: sound first, then optional notification.
  // Failures here must never interrupt the timer or auto-start flow.
  function announceCompletion(completedMode) {
    const mode = modes[completedMode];
    if (!mode) {
      return;
    }

    if (state.settings.sound) {
      try {
        playChime(completedMode);
      } catch (error) {
        console.warn("Could not play completion chime:", error);
      }
    }

    if (!state.settings.notifications) {
      return;
    }

    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(mode.completeTitle, {
          body: mode.completeMessage,
          icon: "assets/icon-3d-512.png",
          badge: "assets/icon-3d-512.png"
        });
      } catch (error) {
        console.warn("Could not show completion notification:", error);
      }
    }
  }

  // Create or resume the shared AudioContext. Browsers may suspend it while a
  // tab is hidden, so every chime explicitly resumes it before scheduling notes.
  function unlockAudio() {
    if (!state.settings.sound) {
      return null;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      return null;
    }

    if (!audioContext) {
      try {
        audioContext = new AudioContextClass();
      } catch (error) {
        console.warn("Could not create audio context:", error);
        audioContext = null;
        return null;
      }
    }

    if (audioContext.state === "suspended") {
      try {
        const resumeResult = audioContext.resume();
        if (resumeResult && typeof resumeResult.catch === "function") {
          resumeResult.catch(() => {});
        }
      } catch (error) {
        console.warn("Could not resume audio context:", error);
      }
    }

    return audioContext;
  }

  // Play different note patterns for finished focus sessions and finished breaks.
  function playChime(completedMode) {
    const context = unlockAudio();
    if (!context) {
      return;
    }

    const now = context.currentTime;
    const pattern = completedMode === "focus"
      ? {
          type: "triangle",
          volume: 0.26,
          notes: [
            { frequency: 523.25, time: 0, length: 0.22 },
            { frequency: 659.25, time: 0.16, length: 0.22 },
            { frequency: 783.99, time: 0.32, length: 0.28 },
            { frequency: 1046.5, time: 0.58, length: 0.36 }
          ]
        }
      : {
          type: "square",
          volume: 0.18,
          notes: [
            { frequency: 880, time: 0, length: 0.15 },
            { frequency: 880, time: 0.22, length: 0.15 },
            { frequency: 659.25, time: 0.48, length: 0.28 }
          ]
        };

    // Each note gets its own gain envelope so the sound is clear but not clipped.
    pattern.notes.forEach(({ frequency, time, length }) => {
      const start = now + time;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = pattern.type;
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(pattern.volume, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + length + 0.04);
    });
  }

  // Ask supported browsers to keep the screen awake while the timer is running.
  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || wakeLock) {
      return;
    }

    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });
    } catch {
      wakeLock = null;
    }
  }

  // Release the wake lock whenever the timer stops.
  async function releaseWakeLock() {
    if (!wakeLock) {
      return;
    }

    try {
      await wakeLock.release();
    } catch {
      wakeLock = null;
    }
  }

  // Show a short status message, then return to the normal Ready/Running label.
  function setTransientStatus(message) {
    elements.statusText.textContent = message;
    window.setTimeout(renderStatus, 1400);
  }

  // The single render function keeps the DOM in sync with state.
  function render() {
    rollTodayIfNeeded();
    const remaining = secondsRemaining();
    const duration = state.currentDuration || modeDuration(state.mode);
    const elapsed = Math.max(0, duration - remaining);
    const progress = duration > 0 ? Math.min(1, elapsed / duration) : 0;
    const mode = modes[state.mode];

    elements.body.dataset.mode = state.mode;
    elements.body.classList.toggle("is-running", state.isRunning);
    document.documentElement.style.setProperty("--progress", progress.toFixed(4));
    document.title = `${formatTime(remaining)} - ${mode.label}`;

    elements.modeLabel.textContent = mode.label;
    elements.timerTime.textContent = formatTime(remaining);
    elements.nextLabel.textContent = `Next: ${nextModeLabel()}`;
    elements.startPauseButton.textContent = state.isRunning ? "Pause" : "Start";

    elements.modeTabs.forEach((button) => {
      const isActive = button.dataset.mode === state.mode;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-selected", String(isActive));
    });

    renderCycleDots();
    // A natural long break wraps completedInCycle back to zero. Show the
    // completed cycle count during that break instead of 0 / N.
    const cycleCompleted = state.mode === "long" && state.completedInCycle === 0
      ? state.settings.longEvery
      : state.completedInCycle;
    Array.from(elements.cycleRow.children).forEach((dot, index) => {
      dot.classList.toggle("is-done", index < cycleCompleted);
      dot.classList.toggle("is-current", index === cycleCompleted);
    });

    const cyclePercent = state.settings.longEvery > 0
      ? Math.min(100, (cycleCompleted / state.settings.longEvery) * 100)
      : 0;
    if (elements.cycleProgressFill) {
      elements.cycleProgressFill.style.width = `${cyclePercent}%`;
    }
    if (elements.cycleProgressText) {
      elements.cycleProgressText.textContent = `${cycleCompleted} / ${state.settings.longEvery} sessions`;
    }

    elements.todayMetric.textContent = pluralise(state.todayFocusSessions, "focus session");
    elements.minutesMetric.textContent = `${state.todayFocusMinutes} min`;
    if (elements.webTodayMetric) {
      elements.webTodayMetric.textContent = pluralise(state.todayFocusSessions, "focus session");
    }
    if (elements.webMinutesMetric) {
      elements.webMinutesMetric.textContent = `${state.todayFocusMinutes} min`;
    }
    const statsEmpty = state.todayFocusSessions === 0 && state.todayFocusMinutes === 0 && state.completedInCycle === 0;
    elements.clearStatsButton.disabled = statsEmpty;
    if (elements.webClearStatsButton) {
      elements.webClearStatsButton.disabled = statsEmpty;
    }
    renderAmbientControls();
    renderStatus();
  }

  function renderAmbientControls() {
    const selectedSoundKeys = selectedAmbientSoundKeys();
    const isOff = selectedSoundKeys.length === 0;
    const isPlaying = ambientIsPlaying();
    const isPending = ambientIsPending();

    if (elements.ambientLabel) {
      elements.ambientLabel.textContent = ambientLabelForSelection(selectedSoundKeys, isPlaying);
    }
    elements.ambientVolume.value = state.settings.ambientVolume;
    elements.ambientVolumeValue.textContent = `${state.settings.ambientVolume}%`;
    elements.ambientVolume.disabled = isOff;
    elements.ambientToggleButton.disabled = isOff;
    elements.ambientToggleButton.textContent = isPending
      ? "Loading"
      : isPlaying
        ? "Stop"
        : "Play";
    elements.ambientToggleButton.setAttribute("aria-pressed", String(isPlaying));

    renderAmbientLibrary(selectedSoundKeys);
  }

  function renderAmbientLibrary(selectedSoundKeys) {
    // The library content depends only on the selection; per-sound volumes are
    // updated in place by their own handlers.
    const signature = selectedSoundKeys.join(",");
    if (signature === ambientLibrarySignature && elements.ambientLibrary.children.length > 0) {
      return;
    }
    ambientLibrarySignature = signature;

    const fragment = document.createDocumentFragment();

    Object.entries(ambientSounds)
      .forEach(([soundKey, sound]) => {
        const card = document.createElement("div");
        const selectButton = document.createElement("button");
        const isSelected = soundKey === "off"
          ? selectedSoundKeys.length === 0
          : selectedSoundKeys.includes(soundKey);
        card.className = "ambient-sound-card";
        card.dataset.sound = soundKey;
        card.classList.toggle("is-active", isSelected);
        selectButton.className = "ambient-sound-select";
        selectButton.type = "button";
        selectButton.setAttribute("role", "checkbox");
        selectButton.setAttribute("aria-checked", String(isSelected));

        const copy = document.createElement("span");
        copy.className = "ambient-sound-copy";

        const label = document.createElement("span");
        label.textContent = sound.label;

        const tone = document.createElement("small");
        tone.textContent = sound.tone;

        copy.append(label, tone);
        selectButton.appendChild(copy);
        selectButton.addEventListener("click", () => chooseAmbientSound(soundKey));
        card.appendChild(selectButton);

        if (sound.src) {
          const volumeControl = document.createElement("label");
          volumeControl.className = "ambient-sound-volume";

          const volumeText = document.createElement("span");
          const volumeValue = document.createElement("strong");
          volumeValue.textContent = `${ambientSoundVolume(soundKey)}%`;
          volumeText.append("Volume ", volumeValue);

          const volumeInput = document.createElement("input");
          volumeInput.type = "range";
          volumeInput.min = "0";
          volumeInput.max = "100";
          volumeInput.step = "1";
          volumeInput.value = ambientSoundVolume(soundKey);
          volumeInput.setAttribute("aria-label", `${sound.label} volume`);
          volumeInput.addEventListener("input", () => updateAmbientSoundVolume(soundKey, volumeInput, volumeValue));

          volumeControl.append(volumeText, volumeInput);
          card.appendChild(volumeControl);
        }

        fragment.appendChild(card);
      });

    elements.ambientLibrary.replaceChildren(fragment);
  }

  function ambientLabelForSelection(soundKeys, isPlaying) {
    if (!soundKeys.length) {
      return "Off";
    }

    const labels = soundKeys.map((soundKey) => ambientSounds[soundKey].label);
    const label = labels.length <= 2
      ? labels.join(" + ")
      : `${labels.length} sounds`;

    return isPlaying ? `${label} playing` : label;
  }

  // Rebuild cycle dots only when the long-break cadence changes.
  function renderCycleDots() {
    const needed = state.settings.longEvery;
    if (elements.cycleRow.children.length === needed) {
      return;
    }

    const fragment = document.createDocumentFragment();
    for (let index = 0; index < needed; index += 1) {
      const dot = document.createElement("span");
      dot.className = "cycle-dot";
      fragment.appendChild(dot);
    }
    elements.cycleRow.replaceChildren(fragment);
  }

  // Normal status text depends only on whether the timer is active.
  function renderStatus() {
    elements.statusText.textContent = state.isRunning ? "Running" : "Ready";
  }

  // Preview the mode that will come after the current one.
  function nextModeLabel() {
    if (state.mode !== "focus") {
      return "focus";
    }

    return state.completedInCycle === state.settings.longEvery - 1 ? "long break" : "short break";
  }

  // Format seconds as MM:SS for the timer and document title.
  function formatTime(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  // Small helper for labels like "1 focus session" vs "2 focus sessions".
  function pluralise(count, noun) {
    return `${count} ${noun}${count === 1 ? "" : "s"}`;
  }

  // YYYY-MM-DD key used to decide when daily stats should reset.
  function todayKey(date = new Date()) {
    const now = date;
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  // Web-only: Appearance dialog for background images
  function openAppearanceDialog() {
    renderAppearanceGrid();
    elements.webAppearanceOverlay.hidden = false;
  }

  function closeAppearanceDialog() {
    elements.webAppearanceOverlay.hidden = true;
  }

  function openWebSettings() {
    if (elements.webFocusMinutes) elements.webFocusMinutes.value = state.settings.focusMinutes;
    if (elements.webShortMinutes) elements.webShortMinutes.value = state.settings.shortMinutes;
    if (elements.webLongMinutes) elements.webLongMinutes.value = state.settings.longMinutes;
    if (elements.webLongEvery) elements.webLongEvery.value = state.settings.longEvery;
    if (elements.webAutoStartToggle) elements.webAutoStartToggle.checked = state.settings.autoStart;
    if (elements.webSoundToggle) elements.webSoundToggle.checked = state.settings.sound;
    updateNotificationButton();
    elements.webSettingsOverlay.hidden = false;
  }

  function closeWebSettings() {
    elements.webSettingsOverlay.hidden = true;
  }

  function renderAppearanceGrid() {
    if (!elements.webAppearanceGrid) return;

    const fragment = document.createDocumentFragment();
    const currentBg = state.settings.backgroundImage || DEFAULT_BACKGROUND;

    bundledBackgrounds.forEach(({ file, label }) => {
      const path = `assets/Images/${file}`;
      const option = document.createElement("button");
      option.type = "button";
      option.className = "web-appearance-option";
      option.style.backgroundImage = `url(${path})`;
      option.setAttribute("aria-label", `Background: ${label}`);
      option.title = label;
      if (currentBg === path) {
        option.classList.add("is-active");
      }
      option.addEventListener("click", () => setBackground(path));
      fragment.appendChild(option);
    });

    const customImages = state.settings.customImages || [];
    customImages.forEach((dataUrl, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "web-appearance-option web-appearance-option--custom";
      option.style.backgroundImage = `url(${dataUrl})`;
      option.setAttribute("aria-label", `Custom image ${index + 1}`);
      if (currentBg === dataUrl) {
        option.classList.add("is-active");
      }
      option.addEventListener("click", () => setBackground(dataUrl));

      const removeBtn = document.createElement("span");
      removeBtn.className = "web-appearance-remove";
      removeBtn.textContent = "\u00d7";
      removeBtn.setAttribute("aria-label", `Remove custom image ${index + 1}`);
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeCustomImage(index);
      });
      option.appendChild(removeBtn);

      fragment.appendChild(option);
    });

    if ((state.settings.customImages || []).length < CUSTOM_IMAGE_MAX_COUNT) {
      const uploadOption = document.createElement("button");
      uploadOption.type = "button";
      uploadOption.className = "web-appearance-option web-appearance-option--upload";
      uploadOption.setAttribute("aria-label", "Upload image");
      uploadOption.addEventListener("click", () => elements.webAppearanceFileInput.click());
      fragment.appendChild(uploadOption);
    }

    elements.webAppearanceGrid.replaceChildren(fragment);
  }

  function removeCustomImage(index) {
    const customImages = state.settings.customImages || [];
    const removed = customImages.splice(index, 1)[0];
    if (state.settings.backgroundImage === removed) {
      state.settings.backgroundImage = DEFAULT_BACKGROUND;
    }
    saveState();
    applyBackground();
    renderAppearanceGrid();
  }

  // Custom uploads are stored as base64 data URLs inside the saved state, so
  // they are downscaled and re-encoded on import to keep memory and
  // localStorage usage small.
  const CUSTOM_IMAGE_MAX_COUNT = 10;
  const CUSTOM_IMAGE_MAX_EDGE = 1920;
  const CUSTOM_IMAGE_QUALITY = 0.82;

  function handleCustomImageUpload() {
    const files = elements.webAppearanceFileInput.files;
    elements.webAppearanceFileInput.value = "";
    if (!files || files.length === 0) return;

    const imageFiles = Array.from(files).filter((file) => file.type.startsWith("image/"));
    const customImages = state.settings.customImages || [];
    const room = CUSTOM_IMAGE_MAX_COUNT - customImages.length;
    if (imageFiles.length === 0 || room <= 0) {
      setTransientStatus(`Up to ${CUSTOM_IMAGE_MAX_COUNT} custom images`);
      return;
    }

    Promise.all(imageFiles.slice(0, room).map(compressCustomImage)).then((results) => {
      const added = results.filter((entry) => entry !== null);
      if (added.length === 0) return;
      state.settings.customImages = customImages.concat(added);
      saveState();
      renderAppearanceGrid();
    });
  }

  // Decode the chosen file, scale it down to a background-sized image, and
  // encode it as WebP (~95% smaller than the original photo).
  function compressCustomImage(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, CUSTOM_IMAGE_MAX_EDGE / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL("image/webp", CUSTOM_IMAGE_QUALITY));
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      image.src = url;
    });
  }

  function setBackground(imagePath) {
    state.settings.backgroundImage = imagePath;
    applyBackground();
    saveState();
    renderAppearanceGrid();
  }

  function applyBackground() {
    const bg = state.settings.backgroundImage || DEFAULT_BACKGROUND;
    const hasView = Boolean(bg && bg !== "none");
    if (hasView) {
      document.documentElement.style.setProperty("--web-bg-image", `url(${bg})`);
    } else {
      document.documentElement.style.setProperty("--web-bg-image", "none");
    }
    rainBackgroundSource = hasView ? bg : getPlainRainBackground();
    queueRainBackground(rainBackgroundSource);
    applyGlass();
  }

  function applyGlass() {
    const opacity = boundedInteger(state.settings.glassOpacity, 0, 100, 72);
    const blur = boundedInteger(state.settings.glassBlur, 0, 30, 14);
    if (elements.webOpacitySlider) {
      elements.webOpacitySlider.value = opacity;
      if (elements.webOpacityValue) elements.webOpacityValue.textContent = `${opacity}%`;
    }
    if (elements.webBlurSlider) {
      elements.webBlurSlider.value = blur;
      if (elements.webBlurValue) elements.webBlurValue.textContent = `${blur}px`;
    }

    const fogDensity = glassIsClean ? 0 : opacity / 100;
    const nextRainVisible = fogDensity > 0.001;
    const surfaceAlpha = nextRainVisible ? 0.14 + fogDensity * 0.1 : 0.06;
    currentFogDensity = fogDensity;
    currentGlassBlur = blur;
    document.documentElement.style.setProperty("--glass-blur", `${blur}px`);
    document.documentElement.style.setProperty("--surface-alpha", surfaceAlpha.toFixed(2));
    document.documentElement.style.setProperty("--mist-opacity", fogDensity.toFixed(2));
    elements.body.classList.toggle("glass-is-clean", !nextRainVisible);
    elements.body.classList.toggle("has-rain-layer", nextRainVisible);
    applyRainVisibility(nextRainVisible);
    syncRainEngineOptions();
    syncCleanGlassButton();
  }

  // ---------------------------------------------------------------------------
  // Live rain glass (RaindropFX / WebGL2), with a CSS fog fallback.
  // ---------------------------------------------------------------------------

  function getPlainRainBackground() {
    if (plainRainBackground) return plainRainBackground;
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 288;
    const g = canvas.getContext("2d");
    if (g) {
      const base = g.createLinearGradient(0, 0, 0, 288);
      base.addColorStop(0, "#3c5864");
      base.addColorStop(0.42, "#2c4652");
      base.addColorStop(0.78, "#1a303b");
      base.addColorStop(1, "#0c1c25");
      g.fillStyle = base;
      g.fillRect(0, 0, 512, 288);

      const glowA = g.createRadialGradient(512 * 0.3, 288 * 0.27, 0, 512 * 0.3, 288 * 0.27, 288 * 0.68);
      glowA.addColorStop(0, "rgba(198, 222, 226, 0.46)");
      glowA.addColorStop(0.45, "rgba(158, 194, 203, 0.16)");
      glowA.addColorStop(1, "rgba(158, 194, 203, 0)");
      g.fillStyle = glowA;
      g.fillRect(0, 0, 512, 288);

      const glowB = g.createRadialGradient(512 * 0.78, 288 * 0.2, 0, 512 * 0.78, 288 * 0.2, 288 * 0.52);
      glowB.addColorStop(0, "rgba(166, 203, 214, 0.26)");
      glowB.addColorStop(1, "rgba(166, 203, 214, 0)");
      g.fillStyle = glowB;
      g.fillRect(0, 0, 512, 288);

      const shade = g.createRadialGradient(512 * 0.62, 288 * 0.9, 0, 512 * 0.62, 288 * 0.9, 288 * 0.64);
      shade.addColorStop(0, "rgba(4, 15, 21, 0.46)");
      shade.addColorStop(1, "rgba(4, 15, 21, 0)");
      g.fillStyle = shade;
      g.fillRect(0, 0, 512, 288);
    }
    plainRainBackground = canvas.toDataURL("image/png");
    return plainRainBackground;
  }

  function computeRainBlurSteps(blur) {
    if (blur <= 0.5) return 0;
    return Math.min(4, Math.max(1, Math.round(blur / 8)));
  }

  function getRainCanvasMetrics() {
    const cssWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const cssHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const pixelBudget = Math.sqrt(RAIN_MAX_PIXELS / (cssWidth * cssHeight));
    const pixelRatio = Math.max(0.75, Math.min(dpr, 2, pixelBudget));
    const width = Math.max(320, Math.round(cssWidth * pixelRatio));
    const height = Math.max(240, Math.round(cssHeight * pixelRatio));
    const scale = Math.min(2, Math.max(0.85, width / 1280));
    return { width, height, scale };
  }

  function buildRainOptions(metrics, backgroundSource) {
    const k = metrics.scale;
    const blurSteps = computeRainBlurSteps(currentGlassBlur);
    const mistAlpha = Math.min(1, 0.25 + currentFogDensity * 0.85);
    return {
      canvas: elements.rainCanvas,
      width: metrics.width,
      height: metrics.height,
      background: backgroundSource || getPlainRainBackground(),
      spawnSize: [58 * k, 96 * k],
      spawnInterval: [0.14, 0.32],
      spawnLimit: 1500,
      gravity: 2400 * k,
      slipRate: 0.84,
      motionInterval: [0.12, 0.42],
      colliderSize: 1,
      trailDropDensity: 0.2,
      trailDistance: [18 * k, 30 * k],
      trailDropSize: [0.3, 0.5],
      trailSpread: 0.6,
      initialSpread: 0.5,
      shrinkRate: 0.012,
      velocitySpread: 0.3,
      evaporate: 10,
      xShifting: [0, 0.08],
      backgroundBlurSteps: blurSteps,
      mist: true,
      mistColor: [...RAIN_MIST_RGB, mistAlpha],
      mistTime: RAIN_MIST_TIME,
      mistBlurStep: Math.min(6, blurSteps + 2),
      dropletsPerSeconds: 520,
      dropletSize: [9 * k, 26 * k],
      smoothRaindrop: [0.96, 0.99],
      refractBase: 0.4,
      refractScale: 0.6,
      raindropCompose: "smoother",
      raindropLightPos: [-1, 1, 2, 0],
      raindropDiffuseLight: [0.46, 0.5, 0.54],
      raindropShadowOffset: 0.56,
      raindropEraserSize: [0.93, 1],
      raindropSpecularLight: [0.24, 0.27, 0.3],
      raindropSpecularShininess: 72,
      raindropLightBump: 1
    };
  }

  function enableRainFallback() {
    rainFallback = true;
    rainEngineReady = false;
    elements.body.classList.add("rain-fallback");
    if (elements.rainCanvas) elements.rainCanvas.style.display = "none";
  }

  async function initRainEngine() {
    const RaindropFXClass = window.RaindropFX;
    const canvas = elements.rainCanvas;
    if (!RaindropFXClass || !canvas) {
      enableRainFallback();
      return;
    }

    try {
      const probeCanvas = document.createElement("canvas");
      if (!probeCanvas.getContext("webgl2")) {
        throw new Error("WebGL2 is not available");
      }

      const metrics = getRainCanvasMetrics();
      canvas.width = metrics.width;
      canvas.height = metrics.height;
      const plainBackground = getPlainRainBackground();
      const initialBackground = rainBackgroundSource || plainBackground;
      // RaindropFX asks for a default WebGL2 context (antialiased, alpha,
      // high-power). An opaque, non-antialiased low-power context renders the
      // same scene with far less GPU work and avoids Safari canvas-alpha issues.
      const originalGetContext = canvas.getContext;
      canvas.getContext = function (type, ...args) {
        if (type === "webgl2") {
          const gl = originalGetContext.call(canvas, type, {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            powerPreference: "low-power"
          });
          // Some Safari versions only make the half-float mist target
          // renderable once both extensions are explicitly enabled.
          if (gl) {
            gl.getExtension("EXT_color_buffer_float");
            gl.getExtension("EXT_color_buffer_half_float");
          }
          return gl;
        }
        return originalGetContext.apply(canvas, [type, ...args]);
      };
      let engine;
      try {
        engine = new RaindropFXClass(buildRainOptions(metrics, initialBackground));
      } finally {
        delete canvas.getContext;
      }
      rainEngine = engine;
      try {
        await engine.start();
      } catch (startError) {
        if (initialBackground === plainBackground) throw startError;
        // A broken custom background must not take down the whole simulation.
        engine.options.background = plainBackground;
        await engine.start();
      }
      // RaindropFX's own loop is replaced by our controller so Clean can pause
      // the simulation without reloading textures or losing the drop state.
      engine.stop();
      if (rainEngine !== engine) return;
      engine.options.mistTime = RAIN_MIST_TIME;
      // Warm the simulation for a couple of seconds so the glass starts with
      // established drops and condensation instead of an empty pane.
      rainClock = 0;
      for (let i = 0; i < 90; i += 1) {
        rainClock += 1 / 30;
        engine.update({ dt: 1 / 30, total: rainClock });
      }
      try {
        if (engine.renderer && typeof engine.renderer.drawMist === "function") {
          // Start with the glass already fogged instead of waiting for mist to build up.
          engine.renderer.drawMist(RAIN_MIST_TIME);
        }
      } catch (error) {
        // The mist still builds naturally if pre-filling is unavailable.
      }
      rainEngineReady = true;
      rainLastFrame = 0;
      if (rainBackgroundQueued !== null && rainBackgroundQueued !== engine.options.background) {
        const queuedSource = rainBackgroundQueued;
        rainBackgroundQueued = null;
        queueRainBackground(queuedSource);
      } else {
        rainBackgroundQueued = null;
      }
      applyGlass();
    } catch (error) {
      console.warn("RaindropFX could not start; using the static glass fallback.", error);
      if (rainEngine) {
        try {
          rainEngine.stop();
        } catch (stopError) {
          // Ignore cleanup failures on a failed engine.
        }
      }
      rainEngine = null;
      enableRainFallback();
      applyGlass();
    }
  }

  function queueRainBackground(source) {
    if (!source) return;
    rainBackgroundQueued = source;
    if (!rainEngineReady || !rainEngine || rainBackgroundBusy) return;
    drainRainBackgroundQueue();
  }

  async function drainRainBackgroundQueue() {
    if (!rainEngine || !rainEngineReady || rainBackgroundBusy) return;
    rainBackgroundBusy = true;
    try {
      while (rainBackgroundQueued !== null && rainEngine && rainEngineReady) {
        const source = rainBackgroundQueued;
        rainBackgroundQueued = null;
        try {
          await rainEngine.setBackground(source);
        } catch (error) {
          console.warn("Could not load the selected rain background.", error);
          const fallbackSource = getPlainRainBackground();
          if (source !== fallbackSource) {
            rainBackgroundQueued = fallbackSource;
          }
        }
      }
    } finally {
      rainBackgroundBusy = false;
    }
    if (rainVisible && !rainLoopHandle) {
      renderRainStillFrame();
    }
  }

  function scheduleRainBackgroundReload() {
    window.clearTimeout(rainBackgroundReloadTimer);
    rainBackgroundReloadTimer = window.setTimeout(() => {
      rainBackgroundReloadTimer = null;
      if (rainEngineReady && rainBackgroundSource) {
        queueRainBackground(rainBackgroundSource);
      }
    }, 140);
  }

  function syncRainEngineOptions() {
    if (rainEngine && rainEngineReady) {
      const opts = rainEngine.options;
      const steps = computeRainBlurSteps(currentGlassBlur);
      const mistStep = Math.min(6, steps + 2);
      const mistAlpha = Math.min(1, 0.25 + currentFogDensity * 0.85);
      const blurStepsChanged = opts.backgroundBlurSteps !== steps || opts.mistBlurStep !== mistStep;
      opts.mist = true;
      opts.mistTime = RAIN_MIST_TIME;
      opts.mistColor = [...RAIN_MIST_RGB, mistAlpha];
      opts.backgroundBlurSteps = steps;
      opts.mistBlurStep = mistStep;
      if (blurStepsChanged && rainBackgroundSource) {
        scheduleRainBackgroundReload();
      }
    }
    updateRainLoop();
  }

  function applyRainVisibility(visible) {
    rainVisible = visible;
    if (elements.rainLayer) {
      elements.rainLayer.classList.toggle("is-hidden", !visible);
    }
    if (!visible) {
      endGlassStroke();
      glassWipeQueue = [];
    }
  }

  function rainShouldAnimate() {
    return rainVisible && rainEngineReady && !rainFallback && !(reduceMotionQuery && reduceMotionQuery.matches);
  }

  function updateRainLoop() {
    if (rainShouldAnimate()) {
      if (rainLoopHandle === null) {
        rainLastFrame = 0;
        rainLoopHandle = window.requestAnimationFrame(stepRainEngine);
      }
      return;
    }

    if (rainLoopHandle !== null) {
      window.cancelAnimationFrame(rainLoopHandle);
      rainLoopHandle = null;
    }
    if (rainVisible && rainEngineReady && !rainFallback && reduceMotionQuery && reduceMotionQuery.matches) {
      renderRainStillFrame();
    }
  }

  function stepRainEngine(now) {
    rainLoopHandle = null;
    if (!rainShouldAnimate() || !rainEngine) return;

    if (!rainLastFrame) rainLastFrame = now - RAIN_FRAME_MS;
    const elapsed = now - rainLastFrame;
    // Cap the workload at 30fps even on 60/120Hz displays. Simulation and rain
    // still read as fluid while using a fraction of the GPU time.
    if (elapsed < RAIN_FRAME_MS - 2) {
      rainLoopHandle = window.requestAnimationFrame(stepRainEngine);
      return;
    }

    rainLastFrame = now;
    let dt = elapsed / 1000;
    if (!Number.isFinite(dt) || dt <= 0) dt = 1 / RAIN_TARGET_FPS;
    dt = Math.min(Math.max(dt, 1 / 120), 0.05);
    rainClock += dt;

    flushGlassWipes();
    try {
      rainEngine.update({ dt, total: rainClock });
    } catch (error) {
      console.warn("RaindropFX render failed; using the static glass fallback.", error);
      enableRainFallback();
      applyGlass();
      return;
    }

    if (rainShouldAnimate()) {
      rainLoopHandle = window.requestAnimationFrame(stepRainEngine);
    }
  }

  function renderRainStillFrame() {
    if (!rainEngine || !rainEngineReady || rainFallback || rainStillRendering) return;
    rainStillRendering = true;
    try {
      for (let i = 0; i < 10; i += 1) {
        rainClock += 0.04;
        rainEngine.update({ dt: 0.04, total: rainClock });
      }
    } catch (error) {
      console.warn("RaindropFX still frame failed:", error);
    } finally {
      rainStillRendering = false;
    }
  }

  function clearGlassInteraction() {
    endGlassStroke();
    glassWipeQueue = [];
  }

  function resizeRainEngine() {
    if (!rainEngine || !rainEngineReady || !elements.rainCanvas) return;
    const metrics = getRainCanvasMetrics();
    const canvas = elements.rainCanvas;
    if (canvas.width === metrics.width && canvas.height === metrics.height) return;

    clearGlassInteraction();
    canvas.width = metrics.width;
    canvas.height = metrics.height;
    const k = metrics.scale;
    const opts = rainEngine.options;
    opts.spawnSize = [58 * k, 96 * k];
    opts.trailDistance = [18 * k, 30 * k];
    opts.dropletSize = [9 * k, 26 * k];
    opts.gravity = 2400 * k;
    opts.width = metrics.width;
    opts.height = metrics.height;
    rainLastFrame = 0;
    try {
      rainEngine.resize(metrics.width, metrics.height);
    } catch (error) {
      console.warn("RaindropFX resize failed; using the static glass fallback.", error);
      enableRainFallback();
      applyGlass();
      return;
    }
    if (rainVisible && !rainLoopHandle) {
      renderRainStillFrame();
    }
  }

  // ---------------------------------------------------------------------------
  // Drawing on the glass: held drops follow the pointer and wipe the mist,
  // leaving natural falling drops and ephemeral trail drops behind.
  // ---------------------------------------------------------------------------

  function isGlassUiTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest("button, a, input, select, textarea, label, [role='button'], [role='tab'], .titlebar, .side-panel, .mode-tabs, .ambient-overlay, .web-appearance-overlay, .web-settings-overlay, .traffic-lights"));
  }

  function canStartGlassStroke(event) {
    if (!rainVisible || !rainEngineReady || rainFallback || !rainEngine) return false;
    if (reduceMotionQuery && reduceMotionQuery.matches) return false;
    if (event.pointerType === "mouse" && event.button !== 0) return false;
    if (event.isPrimary === false) return false;
    if (isGlassUiTarget(event.target)) return false;
    return true;
  }

  function rainWorldPoint(clientX, clientY) {
    const rect = elements.rainCanvas.getBoundingClientRect();
    const width = rainEngine.options.width;
    const height = rainEngine.options.height;
    return {
      x: (clientX - rect.left) * (width / Math.max(1, rect.width)),
      y: height - (clientY - rect.top) * (height / Math.max(1, rect.height))
    };
  }

  function rainParamScale() {
    const width = rainEngine ? rainEngine.options.width : 1280;
    return Math.min(2, Math.max(0.85, width / 1280));
  }

  function glassBrushRadius() {
    return 42 * rainParamScale();
  }

  function queueGlassWipe(x, y, radius) {
    glassWipeQueue.push({ x, y, radius });
    if (glassWipeQueue.length > 96) {
      glassWipeQueue.splice(0, glassWipeQueue.length - 96);
    }
  }

  function getGlassBrushTexture(renderer) {
    if (glassBrushTexture) return glassBrushTexture;
    const TextureClass = renderer.originalBackground && renderer.originalBackground.constructor;
    if (!TextureClass) return null;
    const brush = document.createElement("canvas");
    brush.width = 64;
    brush.height = 64;
    const context = brush.getContext("2d");
    if (!context) return null;
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
    gradient.addColorStop(0.55, "rgba(255, 255, 255, 1)");
    gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    try {
      const texture = new TextureClass(64, 64);
      texture.setData(brush);
      const gl = renderer.renderer && renderer.renderer.gl;
      if (gl) texture.wrapMode = gl.CLAMP_TO_EDGE;
      if (typeof texture.updateParameters === "function") texture.updateParameters();
      glassBrushTexture = texture;
    } catch (error) {
      glassBrushTexture = null;
    }
    return glassBrushTexture;
  }

  // Wipe fog and condensation directly under the pointer instead of spawning
  // a large held raindrop that has to fall away before the glass clears.
  function flushGlassWipes() {
    if (glassWipeQueue.length === 0) return;
    const stamps = glassWipeQueue;
    glassWipeQueue = [];
    if (!rainEngine || !rainEngineReady || rainFallback) return;
    const surface = rainEngine.renderer;
    const renderer = surface && surface.renderer;
    if (!surface || !renderer || !surface.mesh || !surface.matrlErase
      || !surface.dropletTexture || !surface.mistTexture) {
      return;
    }
    const brush = getGlassBrushTexture(surface);
    if (!brush) return;

    const previousTarget = renderer.target;
    const material = surface.matrlErase;
    try {
      material.texture = brush;
      material.eraserSize = [0.03, 0.97];
      const targets = [surface.dropletTexture];
      if (rainEngine.options.mist) targets.push(surface.mistTexture);
      const transform = new Float32Array(16);
      for (const target of targets) {
        renderer.setRenderTarget(target);
        for (const stamp of stamps) {
          const diameter = stamp.radius * 2;
          transform.fill(0);
          transform[0] = diameter;
          transform[5] = diameter;
          transform[10] = 1;
          transform[15] = 1;
          transform[12] = stamp.x;
          transform[13] = stamp.y;
          renderer.drawMesh(surface.mesh, transform, material);
        }
      }
    } catch (error) {
      glassBrushTexture = null;
    } finally {
      try {
        renderer.setRenderTarget(previousTarget);
      } catch (error) {
        // Ignore cleanup failures; the next frame resets the render target.
      }
    }
  }

  function startGlassStroke(event) {
    if (glassStroke || !canStartGlassStroke(event)) return;
    const point = rainWorldPoint(event.clientX, event.clientY);
    const radius = glassBrushRadius();
    glassStroke = { id: event.pointerId, x: point.x, y: point.y, radius };
    queueGlassWipe(point.x, point.y, radius);
    elements.body.classList.add("is-drawing-glass");
    event.preventDefault();
  }

  function moveGlassStroke(event) {
    if (!glassStroke || event.pointerId !== glassStroke.id) return;
    const point = rainWorldPoint(event.clientX, event.clientY);
    const dx = point.x - glassStroke.x;
    const dy = point.y - glassStroke.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.5) return;

    const spacing = Math.max(4, glassStroke.radius * 0.45);
    const count = Math.max(1, Math.min(24, Math.floor(distance / spacing)));
    for (let i = 1; i <= count; i += 1) {
      const t = i / count;
      queueGlassWipe(
        glassStroke.x + dx * t,
        glassStroke.y + dy * t,
        glassStroke.radius
      );
    }
    glassStroke.x = point.x;
    glassStroke.y = point.y;
    event.preventDefault();
  }

  function endGlassStroke() {
    if (!glassStroke) return;
    glassStroke = null;
    elements.body.classList.remove("is-drawing-glass");
  }

  function finishGlassStrokeFromEvent(event) {
    if (glassStroke && event.pointerId === glassStroke.id) {
      endGlassStroke();
    }
  }

  function cancelGlassStrokeFromEvent(event) {
    if (glassStroke && event.pointerId === glassStroke.id) {
      endGlassStroke();
    }
  }

  function handleMotionPreferenceChange() {
    applyGlass();
  }

  function toggleCleanGlass() {
    const nextClean = !glassIsClean;
    // If fog was dragged to zero, restoring it from Clean brings back a usable default.
    if (!nextClean && state.settings.glassOpacity <= 0) {
      state.settings.glassOpacity = 72;
      saveState();
    }
    glassIsClean = nextClean;
    applyGlass();
  }

  function wipeRainWindow() {
    endGlassStroke();
    glassWipeQueue = [];
    // Wiping should keep the rain active; if Clean (or zero fog) is hiding it,
    // bring the rain layer back first.
    if (glassIsClean || state.settings.glassOpacity <= 0) {
      if (state.settings.glassOpacity <= 0) {
        state.settings.glassOpacity = 72;
        saveState();
      }
      glassIsClean = false;
      applyGlass();
    }

    if (rainEngine && rainEngineReady && !rainFallback) {
      const surface = rainEngine.renderer;
      const renderer = surface && surface.renderer;
      if (surface && renderer) {
        const previousTarget = renderer.target;
        const gl = renderer.gl;
        try {
          for (const target of [surface.raindropComposeTex, surface.dropletTexture, surface.mistTexture]) {
            if (!target) continue;
            renderer.setRenderTarget(target);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
          const simulator = rainEngine.simulator;
          if (simulator && simulator.raindrops) {
            for (const drop of [...simulator.raindrops]) {
              drop.destroied = true;
            }
          }
        } catch (error) {
          console.warn("Could not wipe the rain glass.", error);
        } finally {
          try {
            renderer.setRenderTarget(previousTarget);
          } catch (error) {
            // Ignore cleanup failures; the next frame resets the render target.
          }
        }
      }
    }

    if (elements.wipeGlassButton) {
      elements.wipeGlassButton.classList.add("is-active");
      window.setTimeout(() => elements.wipeGlassButton?.classList.remove("is-active"), 260);
    }
    if (rainVisible && rainEngineReady && !rainFallback && !rainShouldAnimate()) {
      renderRainStillFrame();
    }
  }

  function syncCleanGlassButton() {
    if (!elements.cleanGlassButton) return;
    elements.cleanGlassButton.classList.toggle("is-active", glassIsClean);
    elements.cleanGlassButton.setAttribute("aria-pressed", String(glassIsClean));
    elements.cleanGlassButton.setAttribute("aria-label", glassIsClean ? "Show rain on the glass" : "Clean glass");
    elements.cleanGlassButton.title = glassIsClean ? "Bring the rain back" : "Clear the glass";
    if (elements.cleanGlassLabel) {
      elements.cleanGlassLabel.textContent = glassIsClean ? "Rain" : "Clean";
    }
  }

  function updateGlassOpacity() {
    state.settings.glassOpacity = boundedInteger(elements.webOpacitySlider.value, 0, 100, 72);
    glassIsClean = false;
    applyGlass();
    saveState();
  }

  function updateGlassBlur() {
    state.settings.glassBlur = boundedInteger(elements.webBlurSlider.value, 0, 30, 14);
    applyGlass();
    saveState();
  }
})();
