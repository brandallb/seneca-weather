const layer = document.getElementById("weather-motion");
const toggle = document.getElementById("weather-motion-toggle");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const preferenceKey = "seneca-weather-animation";
let paused = false;
let activeEffect = "";

try {
  paused = localStorage.getItem(preferenceKey) === "paused";
} catch {
  // The control remains usable when storage is blocked.
}

function syncMotionControls() {
  if (!layer || !toggle) return;
  const canAnimate = Boolean(activeEffect) && !reducedMotion.matches;
  toggle.hidden = !canAnimate;
  toggle.textContent = paused ? "Resume animation" : "Pause animation";
  layer.hidden = !canAnimate || paused;
  layer.classList.toggle("is-suspended", document.hidden);
}

toggle?.addEventListener("click", () => {
  paused = !paused;
  try {
    localStorage.setItem(preferenceKey, paused ? "paused" : "enabled");
  } catch {
    // Keep the preference for this page session.
  }
  syncMotionControls();
});
reducedMotion.addEventListener("change", syncMotionControls);
document.addEventListener("visibilitychange", syncMotionControls);

function motionForReport(report, photo, afterDark, strongWind) {
  if (!report) return { particles: "", atmosphere: "", dense: false, windy: false };
  const { description, weather } = report;
  const phenomena = weather.map((item) => item.weather);
  const has = (...types) => types.some((type) => phenomena.includes(type));
  const storm = has("thunderstorms", "funnel_cloud", "squalls")
    || /\b(?:thunder(?:storms?)?|t-?storms?|lightning|funnel clouds?|tornado(?:es)?|squalls?)\b/.test(description);
  const windy = strongWind || has("squalls", "dust_whirls")
    || /\b(?:windy|wind|gusty|breezy|blowing|squalls?)\b/.test(description)
    || weather.some(({ modifier }) => modifier === "blowing");
  const ice = has("hail", "ice_pellets", "ice_crystals") || /\b(?:hail|sleet|ice pellets|ice crystals)\b/.test(description);
  const obscured = has("fog_mist", "fog", "spray") || /\b(?:fog|mist)\b/.test(description);
  const hazy = has("haze", "smoke", "dust", "dust_storm", "dust_whirls", "sand", "sand_storm", "volcanic_ash")
    || /\b(?:haze|smoke|dust|sandstorm|volcanic ash)\b/.test(description);

  let particles = "";
  if (ice) particles = "ice";
  else if (photo?.endsWith("snow")) particles = "snow";
  else if (photo?.endsWith("rain")) particles = "rain";
  else if (windy) particles = "wind";

  let atmosphere = "";
  if (storm) atmosphere = "storm";
  else if (obscured) atmosphere = "fog";
  else if (hazy) atmosphere = "haze";
  else if (photo === "overcast") atmosphere = "cloud";
  else if (photo === "partly-cloudy") atmosphere = "scattered-cloud";
  else if (photo === "sunny") atmosphere = afterDark ? "moon" : "sun";

  const dense = Boolean(photo?.startsWith("heavy-"))
    || (ice && (weather.some((item) => item.intensity === "heavy"
      && ["hail", "ice_pellets", "ice_crystals"].includes(item.weather))
      || /\bheavy\s+(?:hail|sleet|ice pellets|ice crystals)\b/.test(description)));
  return { particles, atmosphere, dense, windy };
}

function makeParticles(kind, dense) {
  if (!kind) return [];
  const counts = { rain: [18, 36], snow: [13, 26], ice: [12, 24], wind: [8, 8] };
  const durations = { rain: [1.1, .7], snow: [7, 4.8], ice: [2.1, 1.4], wind: [3.6, 3.6] };
  const intensity = Number(dense);
  const count = counts[kind][intensity];
  const duration = durations[kind][intensity];
  return Array.from({ length: count }, (_, index) => {
    const particle = document.createElement("span");
    particle.className = "weather-particle";
    const variedDuration = duration * (.8 + ((index * 57) % 47) / 100);
    particle.style.setProperty("--particle-x", ((index * 37 + 13) % 101) + "%");
    particle.style.setProperty("--particle-y", (14 + (index * 41 % 76)) + "%");
    particle.style.setProperty("--particle-delay", -(index * 31 % 97) / 97 * variedDuration + "s");
    particle.style.setProperty("--particle-duration", variedDuration + "s");
    particle.style.setProperty("--particle-scale", .68 + (index * 11 % 43) / 100);
    return particle;
  });
}

export function updateWeatherMotion(report, photo, afterDark, strongWind) {
  if (!layer || !toggle) return;
  const { particles, atmosphere, dense, windy } = motionForReport(report, photo, afterDark, strongWind);
  const effect = particles || atmosphere ? [particles, atmosphere, dense, windy].join("|") : "";
  if (effect !== activeEffect) {
    activeEffect = effect;
    layer.dataset.particles = particles;
    layer.dataset.atmosphere = atmosphere;
    layer.classList.toggle("is-windy", windy);
    layer.replaceChildren(...makeParticles(particles, dense));
  }
  syncMotionControls();
}
