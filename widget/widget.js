import {
  getObservation, apparentTemperature, percent, windText, weatherSymbol, isAfterDark, describeObservation,
  photoForObservation, campusPhotoForObservation, POINT, ZONE, MINUTE,
} from "../weather-data.js?v=3";

const byId = (id) => document.getElementById(id);
const widget = document.querySelector(".widget");
const refresh = byId("widget-refresh");
const status = byId("widget-status");
const placeholder = byId("widget-placeholder");
const reading = byId("widget-reading");
const metrics = byId("widget-metrics");
const interval = 10 * MINUTE;
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
let inProgress = false;
let lastChecked = 0;

function render({ station, properties, observedAt, temperature }) {
  const description = properties.textDescription || "Current conditions";
  const humidity = percent(properties.relativeHumidity?.value);
  const now = new Date();
  const afterDark = isAfterDark(now, POINT);
  const report = describeObservation(properties);
  const photo = campusPhotoForObservation(report, photoForObservation(report), now, afterDark);
  widget.classList.toggle("is-night", afterDark);
  if (photo) {
    const source = new URL("../assets/weather/" + photo + ".webp", import.meta.url);
    widget.style.setProperty("--photo", 'url("' + source.href + '")');
  } else {
    widget.style.removeProperty("--photo");
  }

  byId("widget-temp").textContent = temperature;
  byId("widget-condition").textContent = description;
  byId("widget-symbol").textContent = weatherSymbol(description, !afterDark);
  byId("widget-feels").textContent = apparentTemperature(properties, temperature) + "°F";
  const wind = byId("widget-wind");
  wind.textContent = windText(properties.windSpeed, properties.windDirection?.value);
  wind.parentElement.hidden = !wind.textContent;
  byId("widget-humidity").textContent = humidity === null ? "—" : humidity + "%";
  status.textContent = "Observed " + clock.format(observedAt) + " · " + station.label;
  reading.hidden = false;
  metrics.hidden = false;
  placeholder.hidden = true;
}

async function update(revalidate = false) {
  if (inProgress) return;
  inProgress = true;
  lastChecked = Date.now();
  refresh.setAttribute("aria-disabled", "true");
  if (revalidate) status.textContent = "Checking current conditions…";
  try {
    render(await getObservation({ revalidate }));
  } catch {
    widget.style.removeProperty("--photo");
    reading.hidden = true;
    metrics.hidden = true;
    placeholder.textContent = "Current conditions unavailable";
    placeholder.hidden = false;
    status.textContent = "Use the full weather page for forecasts and radar.";
  } finally {
    inProgress = false;
    refresh.removeAttribute("aria-disabled");
  }
}

function updateIfDue() {
  if (!document.hidden && Date.now() - lastChecked >= interval) void update();
}

refresh.hidden = false;
refresh.addEventListener("click", () => void update(true));
document.addEventListener("visibilitychange", updateIfDue);
window.setInterval(updateIfDue, interval);
updateIfDue();
