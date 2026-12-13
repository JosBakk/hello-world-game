const MAX_GAUGE_SPEED = 160;
const DEFAULT_MAP_VIEW = [20, 0];
const DEFAULT_MAP_ZOOM = 2;
const PACE_SECTION_SECONDS = 30;
const PACE_SECTION_SPEED_LIMITS = [3, 6, 9, 12, 15];
const PACE_SONG_SOURCES = {
  "pace-builder": "media/Pace-Builder.mp3",
  "fri-vei": "media/Fri-vei.mp3",
  "full-stride": "media/Full-Stride.mp3",
};

const trackingButton = document.querySelector("#tracking-button");
const trackingButtonLabel = document.querySelector("#tracking-button-label");
const trackingStatus = document.querySelector(".tracking-status");
const statusLabel = document.querySelector("#status-label");
const locationState = document.querySelector("#location-state");
const mapMessage = document.querySelector("#map-message");
const mapMessageText = document.querySelector("#map-message-text");
const coordinatesDisplay = document.querySelector("#coordinates");
const accuracyDisplay = document.querySelector("#accuracy-value");
const fixTimeDisplay = document.querySelector("#fix-time");
const speedDisplay = document.querySelector("#speed-value");
const speedGauge = document.querySelector(".speed-gauge");
const gaugeRing = document.querySelector("#gauge-ring");
const recenterButton = document.querySelector("#recenter-button");
const paceState = document.querySelector("#pace-state");
const debugSpeedInput = document.querySelector("#debug-speed-input");
const debugButton = document.querySelector("#debug-button");
const debugStatus = document.querySelector("#debug-status");
const paceSongSelect = document.querySelector("#pace-song-select");
const appVersion = document.querySelector("#app-version");
const paceAudio = new Audio("media/Pace-Builder.mp3");

let map;
let locationMarker;
let accuracyCircle;
let watchId = null;
let previousFix = null;
let smoothedSpeed = null;
let currentLatLng = null;
let currentPaceSection = 0;
let pacePlaybackActive = false;
let paceAudioUnavailable = false;
let debugModeActive = false;
let lastGpsSpeedMetersPerSecond = null;

paceAudio.preload = "auto";
paceAudio.addEventListener("timeupdate", () => {
  const sectionStart = currentPaceSection * PACE_SECTION_SECONDS;
  if (paceAudio.currentTime >= sectionStart + PACE_SECTION_SECONDS) {
    paceAudio.currentTime = sectionStart;
  }
});
paceAudio.addEventListener("error", () => {
  paceAudioUnavailable = true;
  updatePaceState();
});

function updatePaceState() {
  if (paceAudioUnavailable) {
    paceState.textContent = "AUDIO UNAVAILABLE";
    return;
  }
  if (!pacePlaybackActive) {
    paceState.textContent = "PAUSED · SECTION 1";
    return;
  }

  const lowerLimit = currentPaceSection === 0
    ? "0"
    : String(PACE_SECTION_SPEED_LIMITS[currentPaceSection - 1]);
  const upperLimit = PACE_SECTION_SPEED_LIMITS[currentPaceSection];
  const speedRange = upperLimit
    ? `${lowerLimit}–${upperLimit} KM/H`
    : `${lowerLimit}+ KM/H`;
  paceState.textContent = `SECTION ${currentPaceSection + 1} · ${speedRange}`;
}

function setPaceSection(sectionIndex) {
  if (sectionIndex !== currentPaceSection) {
    currentPaceSection = sectionIndex;
    paceAudio.currentTime = sectionIndex * PACE_SECTION_SECONDS;
  }
  updatePaceState();
}

function updatePaceSection(speedKmh) {
  const sectionIndex = PACE_SECTION_SPEED_LIMITS.findIndex(
    (limit) => speedKmh < limit,
  );
  setPaceSection(
    sectionIndex === -1 ? PACE_SECTION_SPEED_LIMITS.length : sectionIndex,
  );
}

function startPaceAudio() {
  paceAudioUnavailable = false;
  pacePlaybackActive = true;
  currentPaceSection = 0;
  paceAudio.currentTime = 0;
  updatePaceState();
  paceAudio.play().catch(() => {
    paceAudioUnavailable = true;
    updatePaceState();
  });
}

function changePaceSong() {
  const songSource = PACE_SONG_SOURCES[paceSongSelect.value];
  if (!songSource) {
    paceAudioUnavailable = true;
    updatePaceState();
    console.error(`Unknown motivating song: ${paceSongSelect.value}`);
    return;
  }

  const shouldResumePlayback = pacePlaybackActive;
  paceAudio.pause();
  paceAudioUnavailable = false;
  paceAudio.src = songSource;
  paceAudio.load();
  paceAudio.currentTime = shouldResumePlayback
    ? currentPaceSection * PACE_SECTION_SECONDS
    : 0;
  updatePaceState();
  if (shouldResumePlayback) {
    paceAudio.play().catch(() => {
      paceAudioUnavailable = true;
      updatePaceState();
    });
  }
}

function setStatus(label, state = "") {
  statusLabel.textContent = label;
  trackingStatus.className = `tracking-status ${state}`.trim();
}

function setMapMessage(message, visible = true) {
  mapMessageText.textContent = message;
  mapMessage.classList.toggle("is-hidden", !visible);
}

function formatAccuracy(meters) {
  if (!Number.isFinite(meters)) return "--";
  return meters >= 1000
    ? `± ${(meters / 1000).toFixed(1)} km`
    : `± ${Math.round(meters)} m`;
}

function haversineDistance(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDifference = radians(second.latitude - first.latitude);
  const longitudeDifference = radians(second.longitude - first.longitude);
  const firstLatitude = radians(first.latitude);
  const secondLatitude = radians(second.latitude);
  const value =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDifference / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function getSpeedMetersPerSecond(position) {
  const { coords, timestamp } = position;
  if (Number.isFinite(coords.speed) && coords.speed >= 0) return coords.speed;

  if (!previousFix || coords.accuracy > 100) return null;
  const elapsedSeconds = (timestamp - previousFix.timestamp) / 1000;
  if (elapsedSeconds < 1) return null;

  const distance = haversineDistance(previousFix.coords, coords);
  if (distance < Math.max(2, coords.accuracy * 0.08)) return 0;
  return distance / elapsedSeconds;
}

function updateSpeed(speedMetersPerSecond, smooth = true) {
  if (!Number.isFinite(speedMetersPerSecond)) {
    speedDisplay.textContent = "--";
    speedGauge.setAttribute("aria-label", "Current speed unavailable");
    gaugeRing.style.setProperty("--speed-progress", "0deg");
    return;
  }

  smoothedSpeed = smooth
    ? smoothedSpeed === null
      ? speedMetersPerSecond
      : smoothedSpeed * 0.65 + speedMetersPerSecond * 0.35
    : speedMetersPerSecond;
  const speedKmh = smoothedSpeed * 3.6;
  const progress = Math.min(speedKmh / MAX_GAUGE_SPEED, 1) * 280;
  speedDisplay.textContent = speedKmh.toFixed(1);
  speedGauge.setAttribute(
    "aria-label",
    `Current speed ${speedKmh.toFixed(1)} kilometers per hour`,
  );
  gaugeRing.style.setProperty("--speed-progress", `${progress}deg`);
  updatePaceSection(speedKmh);
}

function getDebugSpeedKmh() {
  const speed = debugSpeedInput.valueAsNumber;
  return Number.isFinite(speed) && speed >= 0 ? speed : null;
}

function applyDebugSpeed() {
  const speedKmh = getDebugSpeedKmh();
  if (speedKmh === null) {
    updateSpeed(null);
    debugStatus.textContent = "Enter a valid speed of 0 or greater.";
    return;
  }

  updateSpeed(speedKmh / 3.6, false);
  debugStatus.textContent = `Debug speed active: ${speedKmh.toFixed(1)} km/h`;
}

function stopPaceAudio() {
  pacePlaybackActive = false;
  paceAudio.pause();
  paceAudio.currentTime = 0;
  currentPaceSection = 0;
  updatePaceState();
}

function onPosition(position) {
  const { coords } = position;
  const latLng = [coords.latitude, coords.longitude];
  currentLatLng = latLng;
  recenterButton.disabled = false;

  if (!map) {
    setMapMessage("Map unavailable. Check your internet connection.");
  } else {
    if (!locationMarker) {
      locationMarker = L.circleMarker(latLng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#e58458",
        fillOpacity: 1,
      }).addTo(map);
      accuracyCircle = L.circle(latLng, {
        radius: coords.accuracy,
        color: "#e58458",
        weight: 1,
        fillColor: "#e58458",
        fillOpacity: 0.12,
      }).addTo(map);
      map.setView(latLng, 16, { animate: true });
    } else {
      locationMarker.setLatLng(latLng);
      accuracyCircle.setLatLng(latLng).setRadius(coords.accuracy);
      if (!map.getBounds().pad(-0.2).contains(latLng)) {
        map.panTo(latLng, { animate: true });
      }
    }
    setMapMessage("", false);
  }

  coordinatesDisplay.textContent = `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`;
  accuracyDisplay.textContent = formatAccuracy(coords.accuracy);
  fixTimeDisplay.textContent = new Date(position.timestamp).toLocaleTimeString(
    [],
    {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    },
  );

  lastGpsSpeedMetersPerSecond = getSpeedMetersPerSecond(position);
  if (debugModeActive) {
    applyDebugSpeed();
  } else {
    updateSpeed(lastGpsSpeedMetersPerSecond);
  }
  previousFix = { coords, timestamp: position.timestamp };
  locationState.textContent = `GPS fix received with ${Math.round(coords.accuracy)} m accuracy.`;
  setStatus("GPS LOCKED", "is-live");
}

function stopTracking({
  message = "Tracking paused.",
  status = "LOCATION PAUSED",
} = {}) {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  trackingButtonLabel.textContent = "Start tracking";
  trackingButton.classList.remove("is-stop");
  lastGpsSpeedMetersPerSecond = null;
  smoothedSpeed = null;
  previousFix = null;
  if (debugModeActive) {
    applyDebugSpeed();
  } else {
    speedDisplay.textContent = "--";
    gaugeRing.style.setProperty("--speed-progress", "0deg");
    stopPaceAudio();
  }
  locationState.textContent = message;
  setStatus(status);
  setMapMessage(
    currentLatLng
      ? "Tracking paused. Last position remains on the map."
      : message,
  );
}

function onLocationError(error) {
  const messages = {
    1: "Location permission was denied. Allow access in your browser settings.",
    2: "GPS signal is unavailable. Try again in a clearer area.",
    3: "GPS signal timed out. Try again.",
  };
  const message =
    messages[error.code] || "Could not get your location. Try again.";
  stopTracking({
    message,
    status: error.code === 1 ? "LOCATION BLOCKED" : "GPS UNAVAILABLE",
  });
  setStatus(
    error.code === 1 ? "LOCATION BLOCKED" : "GPS UNAVAILABLE",
    "is-error",
  );
}

function startTracking() {
  if (!window.isSecureContext) {
    stopTracking({
      message: "Device location requires a secure HTTPS connection.",
      status: "HTTPS REQUIRED",
    });
    setStatus("HTTPS REQUIRED", "is-error");
    return;
  }

  if (!navigator.geolocation) {
    stopTracking({
      message: "This browser does not support device location.",
      status: "LOCATION UNSUPPORTED",
    });
    setStatus("LOCATION UNSUPPORTED", "is-error");
    return;
  }

  trackingButtonLabel.textContent = "Stop tracking";
  trackingButton.classList.add("is-stop");
  locationState.textContent = "Waiting for a GPS fix…";
  lastGpsSpeedMetersPerSecond = null;
  if (!pacePlaybackActive) startPaceAudio();
  setStatus("SEARCHING FOR GPS", "is-searching");
  setMapMessage("Waiting for a GPS signal…");
  watchId = navigator.geolocation.watchPosition(onPosition, onLocationError, {
    enableHighAccuracy: true,
    maximumAge: 1000,
    timeout: 20000,
  });
}

function initializeMap() {
  if (!window.L) {
    setMapMessage(
      "Map library could not load. Check your internet connection.",
    );
    return;
  }

  map = L.map("map", { zoomControl: false }).setView(
    DEFAULT_MAP_VIEW,
    DEFAULT_MAP_ZOOM,
  );
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  L.control.zoom({ position: "topleft" }).addTo(map);
  requestAnimationFrame(() => map.invalidateSize());
}

async function updateAppVersion() {
  try {
    const response = await fetch(
      "https://api.github.com/repos/JosBakk/hello-world-game/commits?sha=main&per_page=1",
      { headers: { Accept: "application/vnd.github+json" } },
    );
    if (!response.ok) {
      throw new Error(`GitHub returned HTTP ${response.status}`);
    }

    const commits = await response.json();
    if (!Array.isArray(commits)) {
      throw new Error("GitHub returned an invalid commit list");
    }

    const lastPageLink = response.headers
      .get("Link")
      ?.match(/<([^>]+)>;\s*rel="last"/);
    const version = lastPageLink
      ? Number(new URL(lastPageLink[1]).searchParams.get("page"))
      : commits.length;
    if (!Number.isSafeInteger(version) || version < 0) {
      throw new Error("GitHub returned an invalid commit count");
    }

    appVersion.textContent = `VERSION ${version}`;
  } catch (error) {
    appVersion.textContent = "VERSION UNAVAILABLE";
    console.error("Could not load the app version from GitHub.", error);
  }
}

function toggleDebugMode() {
  if (debugModeActive) {
    debugModeActive = false;
    debugButton.textContent = "Use debug speed";
    debugButton.setAttribute("aria-pressed", "false");
    debugStatus.textContent = "GPS speed is active.";
    if (watchId !== null) {
      smoothedSpeed = null;
      updateSpeed(lastGpsSpeedMetersPerSecond);
    } else {
      speedDisplay.textContent = "--";
      gaugeRing.style.setProperty("--speed-progress", "0deg");
      smoothedSpeed = null;
      stopPaceAudio();
    }
    return;
  }

  if (getDebugSpeedKmh() === null) {
    debugStatus.textContent = "Enter a valid speed of 0 or greater.";
    debugSpeedInput.focus();
    return;
  }

  debugModeActive = true;
  debugButton.textContent = "Use GPS speed";
  debugButton.setAttribute("aria-pressed", "true");
  if (!pacePlaybackActive) startPaceAudio();
  applyDebugSpeed();
}

trackingButton.addEventListener("click", () => {
  if (watchId !== null) {
    stopTracking();
    return;
  }
  startTracking();
});

debugButton.addEventListener("click", toggleDebugMode);
debugSpeedInput.addEventListener("input", () => {
  if (debugModeActive) applyDebugSpeed();
});
paceSongSelect.addEventListener("change", changePaceSong);

recenterButton.addEventListener("click", () => {
  if (map && currentLatLng)
    map.setView(currentLatLng, Math.max(map.getZoom(), 16));
});

window.addEventListener("resize", () => {
  if (map) map.invalidateSize();
});

initializeMap();
updateAppVersion();
