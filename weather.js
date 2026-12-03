import { updateWeatherHero } from "./weather-hero.js";

const NWS = "https://api.weather.gov";
const POINT = "36.8379,-94.6085";
const RADAR = "https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows";
const BASEMAP = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export";
const RADAR_BOUNDS = "-10616770,4352786,-10446770,4480286";
const ZONE = "America/Chicago";
const MINUTE = 60_000;
const byId = (id) => document.getElementById(id);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
const zonedClock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const fullTime = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const dayLabel = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short" });
const calendarDay = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function icon(name, extraClass = "") {
  const symbol = node("span", ("icon " + extraClass).trim(), name);
  symbol.setAttribute("aria-hidden", "true");
  return symbol;
}

function safeNwsUrl(value, host) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== host) throw new Error("Unexpected weather source");
  return url.href;
}

async function read(url, type = "json") {
  const headers = type === "json" ? { Accept: "application/geo+json" } : {};
  const response = await fetch(url, { headers, credentials: "omit", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error("Weather source returned " + response.status);
  return type === "json" ? response.json() : response.text();
}

function dateValue(value) {
  return typeof value === "string" && value ? Date.parse(value) : NaN;
}

function degrees(value, unit = "F") {
  if (!Number.isFinite(value)) return null;
  return Math.round(unit === "C" || unit === "wmoUnit:degC" ? value * 9 / 5 + 32 : value);
}

function percent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null;
}

function direction(angle) {
  const compass = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return Number.isFinite(angle) && angle >= 0 && angle <= 360 ? compass[Math.round(angle / 22.5) % 16] : "";
}

function windInMph(speed) {
  if (!Number.isFinite(speed?.value) || speed.value < 0) return null;
  return speed.value * (speed.unitCode === "wmoUnit:m_s-1" ? 2.23694 : 0.621371);
}

function windText(speed, angle) {
  const mph = windInMph(speed);
  if (mph === null) return "Unavailable";
  if (mph < .5) return "Calm";
  return [direction(angle), Math.round(mph) + " mph"].filter(Boolean).join(" ");
}

function weatherSymbol(text, daytime) {
  if (/thunder|t-?storm/i.test(text)) return "thunderstorm";
  if (/snow|sleet|ice|freezing/i.test(text)) return "ac_unit";
  if (/rain|shower|drizzle/i.test(text)) return "rainy";
  if (/fog|haze|smoke|mist/i.test(text)) return "foggy";
  if (/partly|mostly sunny|mostly clear/i.test(text)) return daytime ? "partly_cloudy_day" : "partly_cloudy_night";
  if (/cloud|overcast/i.test(text)) return "cloud";
  if (/sunny|clear|fair/i.test(text)) return daytime ? "clear_day" : "clear_night";
  if (/wind|breez/i.test(text)) return "air";
  return "cloud";
}

function setStatus(id, message) {
  const element = byId(id);
  element.textContent = message;
  element.hidden = !message;
}

let gridRequest;
let gridRequestedAt = 0;

function getGrid() {
  if (!gridRequest || Date.now() - gridRequestedAt >= 24 * 60 * MINUTE) {
    gridRequestedAt = Date.now();
    gridRequest = read(NWS + "/points/" + POINT).then(({ properties }) => ({
      hourly: safeNwsUrl(properties.forecastHourly, "api.weather.gov"),
      weekly: safeNwsUrl(properties.forecast, "api.weather.gov"),
    })).catch((error) => {
      gridRequest = undefined;
      throw error;
    });
  }
  return gridRequest;
}

async function getPeriods(kind) {
  const grid = await getGrid();
  const { properties } = await read(grid[kind]);
  const now = Date.now();
  const periods = properties.periods.filter((period) => (
    dateValue(period.endTime) > now && Number.isFinite(dateValue(period.startTime))
  ));
  if (!periods.length) throw new Error("No current forecast periods");
  return periods;
}

const stations = [
  { code: "KJLN", label: "Joplin Regional Airport" },
  { code: "KHFJ", label: "Monett" },
];

async function getObservation() {
  for (const station of stations) {
    try {
      const { properties } = await read(NWS + "/stations/" + station.code + "/observations/latest");
      const observedAt = dateValue(properties.timestamp);
      const age = Date.now() - observedAt;
      const temperature = degrees(properties.temperature?.value, properties.temperature?.unitCode);
      if (temperature !== null && age >= -5 * MINUTE && age <= 120 * MINUTE) {
        return { station, properties, observedAt, temperature };
      }
    } catch {
      // Try the next station when a request or report fails.
    }
  }
  throw new Error("No recent station observations");
}

async function updateCurrent() {
  try {
    const { station, properties, observedAt, temperature } = await getObservation();
    const feels = [properties.heatIndex, properties.windChill].find((metric) => Number.isFinite(metric?.value));
    const apparent = feels ? degrees(feels.value, feels.unitCode) : temperature;
    const humidity = percent(properties.relativeHumidity?.value);
    const description = properties.textDescription || "Current conditions";
    const hour = Number(new Intl.DateTimeFormat("en-US", {
      timeZone: ZONE, hour: "numeric", hourCycle: "h23",
    }).format(observedAt));
    byId("current-temp").textContent = temperature;
    byId("current-description").textContent = description;
    byId("current-icon").textContent = weatherSymbol(description, hour >= 6 && hour < 18);
    byId("feels-like").textContent = apparent + "°F";
    byId("wind").textContent = windText(properties.windSpeed, properties.windDirection?.value);
    byId("humidity").textContent = humidity === null ? "Unavailable" : humidity + "%";
    byId("conditions").hidden = false;
    byId("metrics").hidden = false;
    setStatus("current-status", "Observed at " + station.label + " · " + fullTime.format(observedAt));
    const strongWind = windInMph(properties.windSpeed) >= 18 || windInMph(properties.windGust) >= 25;
    updateWeatherHero(properties, POINT, strongWind);
  } catch {
    byId("conditions").hidden = true;
    byId("metrics").hidden = true;
    setStatus("current-status", "Current observations are temporarily unavailable.");
    updateWeatherHero(null, POINT);
  }
}

const alertPriority = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };

function alertDetail(feature, openAlerts) {
  const { id, properties } = feature;
  const details = node("details", "alert-detail");
  details.dataset.alertId = id || properties.id || "";
  details.open = openAlerts.has(details.dataset.alertId);
  const summary = node("summary", "", properties.event || properties.headline || "NWS weather alert");
  details.append(summary);
  const expiry = dateValue(properties.ends || properties.expires);
  const metadata = [properties.areaDesc, Number.isFinite(expiry) ? "Until " + fullTime.format(expiry) : ""];
  if (metadata.some(Boolean)) details.append(node("p", "alert-meta", metadata.filter(Boolean).join(" · ")));
  if (properties.description) details.append(node("p", "", properties.description));
  if (properties.instruction) details.append(node("p", "", properties.instruction));
  try {
    const link = node("a", "text-link", "Read the original NWS alert");
    link.href = safeNwsUrl(id || properties["@id"], "api.weather.gov");
    details.append(link);
  } catch {
    // The always-visible NWS Springfield link remains available.
  }
  return details;
}

async function updateAlerts() {
  const section = byId("alerts");
  const list = byId("alert-list");
  try {
    const response = await read(NWS + "/alerts/active?zone=MOC145,MOC119");
    if (!Array.isArray(response.features) || response.features.some((feature) => !feature?.properties)) {
      throw new Error("Incomplete alert response");
    }
    const active = response.features.sort((left, right) => (
      (alertPriority[left.properties.severity] ?? 4) - (alertPriority[right.properties.severity] ?? 4)
      || (dateValue(right.properties.sent) || 0) - (dateValue(left.properties.sent) || 0)
    ));
    const openAlerts = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.alertId));
    const details = active.map((feature) => alertDetail(feature, openAlerts));
    list.replaceChildren(...details);
    section.dataset.state = details.length ? "active" : "clear";
    byId("alert-icon").textContent = details.length ? "warning" : "verified_user";
    const title = details.length === 1 ? "1 active weather alert" : details.length + " active weather alerts";
    setStatus("alerts-title", details.length ? title : "No active weather alerts");
  } catch {
    list.replaceChildren();
    section.dataset.state = "unavailable";
    byId("alert-icon").textContent = "info";
    setStatus("alerts-title", "Weather alerts temporarily unavailable");
  }
}

function precipitation(value) {
  const chance = percent(value);
  const element = node("span", "precip", chance === null ? "—" : chance + "%");
  element.append(node("span", "sr-only", chance === null ? " precipitation chance unavailable" : " chance of precipitation"));
  return element;
}

const hours = byId("hour-list");
const hourBack = byId("hour-back");
const hourNext = byId("hour-next");

function updateHourControls() {
  hourBack.setAttribute("aria-disabled", String(hours.scrollLeft <= 2));
  hourNext.setAttribute("aria-disabled", String(hours.scrollLeft + hours.clientWidth >= hours.scrollWidth - 2));
}

function moveHours(button, direction) {
  if (button.getAttribute("aria-disabled") !== "true") {
    const card = hours.firstElementChild;
    const gap = parseFloat(getComputedStyle(hours).columnGap);
    const stride = card.getBoundingClientRect().width + gap;
    const count = Math.max(1, Math.floor(hours.clientWidth / stride));
    hours.scrollBy({ left: direction * stride * count });
  }
}

hourBack.addEventListener("click", () => moveHours(hourBack, -1));
hourNext.addEventListener("click", () => moveHours(hourNext, 1));
hours.addEventListener("scroll", updateHourControls, { passive: true });
new ResizeObserver(updateHourControls).observe(hours);

async function updateHourly() {
  try {
    const periods = (await getPeriods("hourly")).slice(0, 24);
    const now = Date.now();
    const today = calendarDay.format(now);
    const offset = hours.scrollLeft;
    const items = periods.map((period, index) => {
      const start = dateValue(period.startTime);
      const condition = period.shortForecast || "Conditions unavailable";
      const temperature = degrees(period.temperature, period.temperatureUnit);
      const item = node("li", "hour");
      const time = node("time", "hour-time", index === 0 && start <= now ? "Now" : clock.format(start));
      time.dateTime = period.startTime;
      if (calendarDay.format(start) !== today) time.append(node("span", "hour-date", dayLabel.format(start)));
      item.append(
        time,
        icon(weatherSymbol(condition, period.isDaytime), "weather-icon"),
        node("span", "hour-temp", temperature === null ? "—" : temperature + "°"),
        node("span", "hour-condition", condition),
        precipitation(period.probabilityOfPrecipitation?.value),
      );
      return item;
    });
    hours.replaceChildren(...items);
    hours.hidden = false;
    hours.scrollLeft = offset;
    byId("hour-controls").hidden = false;
    byId("hour-key").hidden = false;
    setStatus("hour-status", "");
    updateHourControls();
  } catch {
    hours.hidden = true;
    byId("hour-controls").hidden = true;
    byId("hour-key").hidden = true;
    setStatus("hour-status", "Hourly forecast temporarily unavailable.");
  }
}

function dailyForecast(periods) {
  const days = new Map();
  for (const period of periods) {
    const start = dateValue(period.startTime);
    const date = calendarDay.format(start);
    const day = days.get(date) || { date, start };
    day[period.isDaytime ? "daylight" : "night"] = period;
    days.set(date, day);
  }
  return [...days.values()].slice(0, 7);
}

function forecastDay(day, openDates) {
  const { daylight, night, date, start } = day;
  const primary = daylight || night;
  const condition = primary.shortForecast || "Conditions unavailable";
  const dayName = date === calendarDay.format(Date.now()) ? "Today" : dayLabel.format(start);
  const high = degrees(daylight?.temperature, daylight?.temperatureUnit);
  const low = degrees(night?.temperature, night?.temperatureUnit);
  const chance = primary.probabilityOfPrecipitation?.value;
  const summary = node("summary", "day-summary");
  const conditionCell = node("span", "day-condition");
  conditionCell.append(icon(weatherSymbol(condition, primary.isDaytime), "weather-icon"), node("span", "", condition));
  const temps = node("span", "day-temp");
  const highText = high === null ? "—" : high + "°";
  const lowText = low === null ? "—" : low + "°";
  temps.append(
    node("span", "sr-only", "High "),
    node("span", "day-high", highText),
    node("span", "sr-only", "Low "),
    node("span", "day-low", lowText),
  );
  summary.append(
    node("span", "day-name", dayName), conditionCell, precipitation(chance), temps,
    icon("expand_more", "day-toggle"),
  );

  const description = node("div", "day-desc");
  for (const period of [daylight, night].filter(Boolean)) {
    const paragraph = node("p");
    paragraph.append(
      node("strong", "", period.isDaytime ? "Day. " : "Night. "),
      period.detailedForecast || period.shortForecast || "Forecast details unavailable.",
    );
    description.append(paragraph);
  }
  const details = node("details", "day");
  details.dataset.date = date;
  details.open = openDates.has(date);
  details.append(summary, description);
  return details;
}

async function updateWeekly() {
  try {
    const days = dailyForecast(await getPeriods("weekly"));
    const list = byId("week-list");
    const openDates = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.date));
    list.replaceChildren(...days.map((day) => forecastDay(day, openDates)));
    byId("week-table").hidden = false;
    setStatus("week-status", "");
  } catch {
    byId("week-table").hidden = true;
    setStatus("week-status", "7-day forecast temporarily unavailable.");
  }
}

function imageUrl(base, params) {
  return base + "?" + new URLSearchParams(params);
}

async function loadImage(url, id, alt) {
  const image = new Image(800, 600);
  image.id = id;
  image.alt = alt;
  image.src = url;
  await image.decode();
  return image;
}

let baseImage;

function getBasemap() {
  if (!baseImage) {
    const url = imageUrl(BASEMAP, {
      bbox: RADAR_BOUNDS, bboxSR: "3857", imageSR: "3857", size: "800,600", format: "jpg", f: "image",
    });
    baseImage = loadImage(url, "radar-base", "").catch((error) => {
      baseImage = undefined;
      throw error;
    });
  }
  return baseImage;
}

async function latestRadar() {
  const xml = await read(imageUrl(RADAR, { service: "WMS", version: "1.3.0", request: "GetCapabilities" }), "xml");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const dimension = document.querySelector('Dimension[name="time"]');
  const stamp = dimension?.getAttribute("default");
  const time = dateValue(stamp);
  const age = Date.now() - time;
  if (!Number.isFinite(age) || age < -5 * MINUTE || age > 30 * MINUTE) {
    throw new Error("No recent NOAA radar frame");
  }
  const url = imageUrl(RADAR, {
    service: "WMS", version: "1.3.0", request: "GetMap", layers: "conus_bref_qcd",
    styles: "", crs: "EPSG:3857", bbox: RADAR_BOUNDS, width: "800", height: "600",
    format: "image/png", transparent: "true", time: stamp,
  });
  const frame = await loadImage(url, "radar-frame", "Latest NOAA precipitation radar around Seneca, Missouri");
  return { time, frame };
}

async function updateRadar() {
  try {
    const [base, { time, frame }] = await Promise.all([getBasemap(), latestRadar()]);
    if (byId("radar-base") !== base) byId("radar-base").replaceWith(base);
    byId("radar-frame").replaceWith(frame);
    byId("radar-map").hidden = false;
    byId("radar-legend").hidden = false;
    const observed = node("time", "", zonedClock.format(time));
    observed.dateTime = new Date(time).toISOString();
    byId("radar-caption").replaceChildren("Radar as of ", observed);
  } catch {
    byId("radar-map").hidden = true;
    byId("radar-legend").hidden = true;
    byId("radar-caption").textContent = "Local radar temporarily unavailable. Use the full NWS radar for the latest view.";
  }
}

function refreshWhileVisible(update, interval) {
  let lastStarted = 0;
  let inProgress = false;
  function refreshIfDue() {
    const now = Date.now();
    if (document.hidden || inProgress || now - lastStarted < interval) return;
    inProgress = true;
    lastStarted = now;
    void update().finally(() => { inProgress = false; });
  }
  refreshIfDue();
  window.setInterval(refreshIfDue, interval);
  document.addEventListener("visibilitychange", refreshIfDue);
}

refreshWhileVisible(updateAlerts, 2 * MINUTE);
refreshWhileVisible(() => Promise.all([updateCurrent(), updateHourly(), updateWeekly(), updateRadar()]), 10 * MINUTE);
