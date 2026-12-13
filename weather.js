import { updateWeatherHero } from "./weather-hero.js?v=3";
import { drawHourlyChart } from "./hourly-chart.js?v=1";
import { readHourlyGrid, readHourlyUv, solarMarkers } from "./hourly-data.js?v=2";
import { createWeatherDetails } from "./conditions.js?v=1";
import {
  NWS, POINT, ZONE, MINUTE, read, dateValue, degrees, percent, windInMph, windText, weatherSymbol, getObservation,
  apparentTemperature,
} from "./weather-data.js?v=3";

const RADAR = "https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows";
const BASEMAP = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export";
const RADAR_BOUNDS = "-10616770,4352786,-10446770,4480286";
const byId = (id) => document.getElementById(id);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
const zonedClock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const fullTime = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const dayLabel = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short" });
const dayNumber = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, day: "numeric" });
const hourDate = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "long", month: "short", day: "numeric" });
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

const weatherDetails = createWeatherDetails(node, icon);

function safeNwsUrl(value, host) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== host) throw new Error("Unexpected weather source");
  return url.href;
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
      details: properties.forecastGridData,
    })).catch((error) => {
      gridRequest = undefined;
      throw error;
    });
  }
  return gridRequest;
}

async function getPeriods(kind, cache = "default") {
  const grid = await getGrid();
  const { properties } = await read(grid[kind], "json", cache);
  const now = Date.now();
  const periods = (Array.isArray(properties?.periods) ? properties.periods : []).filter((period) => (
    dateValue(period?.endTime) > now && Number.isFinite(dateValue(period?.startTime))
  ));
  if (!periods.length) throw new Error("No current forecast periods");
  return periods;
}

async function updateCurrent() {
  let observation;
  try {
    observation = await getObservation();
    const { station, properties, observedAt, temperature } = observation;
    const apparent = apparentTemperature(properties, temperature);
    const humidity = percent(properties.relativeHumidity?.value);
    const description = properties.textDescription || "Current conditions";
    const hour = Number(new Intl.DateTimeFormat("en-US", {
      timeZone: ZONE, hour: "numeric", hourCycle: "h23",
    }).format(observedAt));
    byId("current-temp").textContent = temperature;
    byId("current-description").textContent = description;
    byId("current-icon").textContent = weatherSymbol(description, hour >= 6 && hour < 18);
    byId("feels-like").textContent = apparent + "°F";
    const wind = byId("wind");
    wind.textContent = windText(properties.windSpeed, properties.windDirection?.value);
    wind.parentElement.hidden = !wind.textContent;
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
  weatherDetails.updateObservation(observation);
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
  const element = node("span", "day-precip");
  const display = node("span", "", chance === null ? "—" : chance + "%");
  display.setAttribute("aria-hidden", "true");
  if (chance !== null) element.classList.add("day-precip-reported");
  element.append(display, node("span", "sr-only",
    chance === null ? "Precipitation chance unavailable" : chance + "% chance of precipitation"));
  return element;
}

const hours = byId("hour-list");
const hourTrack = byId("hour-track");
const hourColumns = byId("hour-columns");
const hourChart = byId("hour-chart");
const hourBack = byId("hour-back");
const hourNext = byId("hour-next");
const hourVisibleDate = byId("hour-visible-date");
const hourDetails = node("section", "hour-details");
const hourDetailsTitle = node("h3");
const hourDetailsTime = node("span", "hour-details-time");
const hourDetailsSummary = node("p", "hour-details-summary");
const hourDetailsMetrics = node("dl", "hour-details-metrics");
const hourDetailsExtra = node("div", "hour-details-extra");
const hourMore = node("button", "hour-close", "More details");
const hourFeels = node("p", "hour-details-feels");
const hourDetailsForecast = node("p", "hour-details-forecast");
const hourDetailsSources = node("p", "hour-details-sources");
const hourNws = node("a", "text-link", "NWS hourly forecast");
const hourNwsUrl = "https://forecast.weather.gov/MapClick.php?lat=36.8379&lon=-94.6085&FcstType=graphical";
const hourEpa = node("a", "text-link", "EPA UV forecast");
const hourClose = node("button", "hour-close", "Close");
let hourlyCards = new Map();
let chartColumns = [];
let hourlyGrid = new Map();
let hourlyUv = new Map();
let hourlyRequest = 0;
let openHour = null;
let followCurrentHour = true;

hourDetails.id = "hour-details";
hourDetails.hidden = true;
hourDetailsTitle.id = "hour-details-title";
hourDetails.setAttribute("aria-labelledby", hourDetailsTitle.id);
hourDetailsExtra.id = "hour-details-extra";
hourDetailsExtra.hidden = true;
hourMore.type = "button";
hourMore.setAttribute("aria-controls", hourDetailsExtra.id);
hourMore.setAttribute("aria-expanded", "false");
hourClose.type = "button";
hourClose.setAttribute("aria-label", "Close hourly forecast details");
hourNws.href = hourNwsUrl;
hourEpa.href = "https://www.epa.gov/sunsafety/uv-index-applications";
hourDetailsSources.append(hourNws, hourEpa);
hourDetailsExtra.append(hourFeels, hourDetailsForecast, hourDetailsSources);
const hourDetailsHeading = node("div", "hour-details-heading");
const hourDetailsOverview = node("div");
const hourDetailsDate = node("span");
hourDetailsTitle.append(hourDetailsDate, " ", hourDetailsTime);
hourDetailsOverview.append(hourDetailsTitle, hourDetailsSummary);
const hourDetailsActions = node("div", "hour-details-actions");
hourDetailsActions.append(hourClose, hourMore);
hourDetailsHeading.append(hourDetailsOverview, hourDetailsActions);
hourDetails.append(hourDetailsHeading, hourDetailsMetrics, hourDetailsExtra);
hours.after(hourDetails);

function setMoreDetails(open) {
  hourDetailsExtra.hidden = !open;
  hourMore.setAttribute("aria-expanded", String(open));
  hourMore.textContent = open ? "Fewer details" : "More details";
}

function hourRange(period) {
  const start = dateValue(period.startTime);
  const end = dateValue(period.endTime);
  const zoneAt = (time) => zonedClock.formatToParts(time).find((part) => part.type === "timeZoneName")?.value;
  const startText = zoneAt(start) === zoneAt(end) ? clock.format(start) : zonedClock.format(start);
  return startText + " – " + zonedClock.format(end);
}

function showHourDetails(startTime) {
  if (startTime !== openHour) setMoreDetails(false);
  hourlyCards.get(openHour)?.button.setAttribute("aria-expanded", "false");
  const card = hourlyCards.get(startTime);
  openHour = card ? startTime : null;
  hourDetails.hidden = !card;
  if (!card) return;

  const { period, button } = card;
  button.setAttribute("aria-expanded", "true");
  hourDetailsDate.textContent = hourDate.format(dateValue(period.startTime));
  hourDetailsTime.textContent = hourRange(period);
  const temperature = degrees(period.temperature, period.temperatureUnit);
  const summary = [
    temperature === null ? "" : temperature + "°F",
    period.shortForecast,
  ].filter(Boolean).join(" · ") || "Hourly conditions unavailable";
  hourDetailsSummary.replaceChildren(forecastIcon(period), summary);

  const chance = percent(period.probabilityOfPrecipitation?.value);
  const humidity = percent(period.relativeHumidity?.value);
  const dewpoint = degrees(period.dewpoint?.value, period.dewpoint?.unitCode);
  const reportedSpeed = typeof period.windSpeed === "string" ? period.windSpeed.trim() : "";
  const speed = /^\d+(?:\s+to\s+\d+)?\s+mph$/i.test(reportedSpeed) ? reportedSpeed : "";
  const wind = /^0 mph$/i.test(speed) ? "Calm" : speed && [period.windDirection, speed].filter(Boolean).join(" ");
  const { gust, visibility, feelsLike } = hourlyGrid.get(startTime) || {};
  const uv = hourlyUv.get(startTime);
  const metrics = [
    ["Precipitation", chance === null ? "" : chance + "%", "Chance this hour"],
    [wind ? "Wind" : "Wind gusts", wind || gust, wind && gust ? "Gusts to " + gust : ""],
    [humidity === null ? "Dew point" : "Humidity",
      humidity === null ? (dewpoint === null ? "" : dewpoint + "°F") : humidity + "%",
      humidity !== null && dewpoint !== null ? "Dew point: " + dewpoint + "°F" : ""],
    uv ? ["UV Index", uv, visibility ? "Visibility: " + visibility : "EPA forecast"] : ["Visibility", visibility],
  ].filter(([, value]) => value).map(([label, value, note]) => {
    const metric = node("div");
    const reading = node("dd", "", value);
    if (note) reading.append(node("span", "hour-metric-note", note));
    metric.append(node("dt", "", label), reading);
    return metric;
  });
  hourDetailsMetrics.replaceChildren(...metrics);
  hourDetailsMetrics.hidden = metrics.length === 0;
  const forecast = typeof period.detailedForecast === "string" ? period.detailedForecast.trim() : "";
  hourDetailsForecast.textContent = forecast && forecast !== period.shortForecast ? forecast : "";
  hourDetailsForecast.hidden = !hourDetailsForecast.textContent;
  hourFeels.textContent = feelsLike ? "Feels like " + feelsLike : "";
  hourFeels.hidden = !feelsLike;
  hourEpa.hidden = !uv;
}

function forecastIcon(period) {
  const symbol = weatherSymbol(period.shortForecast, period.isDaytime);
  return icon(symbol, "weather-icon weather-icon--" + symbol);
}

hourMore.addEventListener("click", () => setMoreDetails(hourDetailsExtra.hidden));
hours.addEventListener("click", (event) => {
  const button = event.target.closest(".hour-toggle");
  if (!button) return;
  followCurrentHour = false;
  showHourDetails(button.dataset.hourStart === openHour ? null : button.dataset.hourStart);
});
hourClose.addEventListener("click", () => {
  const button = hourlyCards.get(openHour)?.button;
  followCurrentHour = false;
  showHourDetails(null);
  button?.focus();
});

function updateHourControls() {
  hourBack.setAttribute("aria-disabled", String(hours.scrollLeft <= 2));
  hourNext.setAttribute("aria-disabled", String(hours.scrollLeft + hours.clientWidth >= hours.scrollWidth - 2));
  const firstVisible = chartColumns.find(({ element, marker }) => (
    !marker && element.offsetLeft + element.offsetWidth / 2 > hours.scrollLeft
  ));
  if (firstVisible) {
    const { time } = firstVisible;
    const [month, day, year] = calendarDay.format(time).split("/");
    hourVisibleDate.dateTime = [year, month, day].join("-");
    hourVisibleDate.textContent = hourDate.format(time);
  }
}

function moveHours(button, direction) {
  if (button.getAttribute("aria-disabled") !== "true") {
    hours.scrollBy({ left: direction * hours.clientWidth });
  }
}

hourBack.addEventListener("click", () => moveHours(hourBack, -1));
hourNext.addEventListener("click", () => moveHours(hourNext, 1));
hours.addEventListener("scroll", updateHourControls, { passive: true });
new ResizeObserver(updateHourControls).observe(hours);
const hourPlot = hourChart.parentElement;
function refreshHourChart() {
  try {
    hourPlot.hidden = false;
    drawHourlyChart(hourChart, chartColumns);
  } catch {
    // The chart is decorative; the forecast cards must remain readable.
    hourPlot.hidden = true;
  }
}
new ResizeObserver(refreshHourChart).observe(hourTrack);

function hourCard(period, current, today) {
  const start = dateValue(period.startTime);
  const condition = period.shortForecast || "Conditions unavailable";
  const temperature = degrees(period.temperature, period.temperatureUnit);
  const chance = percent(period.probabilityOfPrecipitation?.value);
  const element = node("li", current ? "hour hour-now" : "hour");
  const button = node("button", "hour-toggle");
  const time = node("time", "hour-time", current ? "Now" : clock.format(start));
  time.dateTime = period.startTime;
  if (calendarDay.format(start) !== today) time.append(node("span", "hour-date", dayLabel.format(start)));
  button.type = "button";
  button.dataset.hourStart = period.startTime;
  button.setAttribute("aria-controls", hourDetails.id);
  button.setAttribute("aria-expanded", "false");
  if (current) button.setAttribute("aria-current", "time");
  button.setAttribute("aria-label", [
    current ? "Now" : "",
    fullTime.format(start),
    temperature === null ? "Temperature unavailable" : temperature + " degrees Fahrenheit",
    condition,
    chance === null ? "" : chance + "% chance of precipitation",
  ].filter(Boolean).join(", "));
  button.append(time, forecastIcon(period), node("span", "hour-temp", temperature === null ? "—" : temperature + "°"));
  if (current) button.append(node("span", "hour-condition", condition));
  if (chance !== null) button.append(node("span", "hour-precip", chance + "% precip."));
  element.append(button);
  hourlyCards.set(period.startTime, { period, button });
  return { element, time: start, temperature };
}

function markerCard({ time, label }) {
  const element = node("li", "hour hour-solar");
  const localTime = node("time", "hour-time", clock.format(time));
  localTime.dateTime = new Date(time).toISOString();
  const symbol = node("span", "hour-solar-icon");
  symbol.setAttribute("aria-hidden", "true");
  symbol.append(icon("expand_more"));
  symbol.dataset.solar = label.toLowerCase();
  element.append(localTime, symbol, node("span", "hour-solar-label", label));
  return { element, time, marker: true };
}

async function getHourlyPeriods() {
  try {
    return await getPeriods("hourly");
  } catch {
    // Retry once without the browser cache after a transient feed failure.
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    return getPeriods("hourly", "reload");
  }
}

function showHourlyFallback() {
  const status = byId("hour-status");
  const link = node("a", "text-link", "View the official NWS hourly forecast");
  link.href = hourNwsUrl;
  status.replaceChildren("Hourly forecast temporarily unavailable here. ", link);
  status.hidden = false;
}

async function updateHourly() {
  const request = ++hourlyRequest;
  try {
    const periods = (await getHourlyPeriods()).slice(0, 24);
    const now = Date.now();
    const today = calendarDay.format(now);
    const offset = hours.scrollLeft;
    const anchor = offset > 2 && chartColumns.find(({ element, marker }) => (
      !marker && element.offsetLeft + element.offsetWidth > offset + 2
    ));
    const focusedHour = hours.contains(document.activeElement) ? document.activeElement.dataset.hourStart : null;
    hourlyCards = new Map();
    const first = periods[0];
    const current = dateValue(first.startTime) <= now ? first.startTime : null;
    const cards = periods.map((period, index) => {
      const card = hourCard(period, period.startTime === current, today);
      card.breakBefore = index > 0 && dateValue(periods[index - 1].endTime) < card.time;
      return card;
    });
    const anchorOffset = anchor ? offset - anchor.element.offsetLeft : 0;
    let markers = [];
    try {
      markers = solarMarkers(periods, now).map(markerCard);
    } catch {
      // Sunrise and sunset markers are supplementary.
    }
    chartColumns = [...cards, ...markers].sort((a, b) => a.time - b.time);
    hourColumns.replaceChildren(...chartColumns.map(({ element }) => element));
    hours.hidden = false;
    byId("hour-controls").hidden = false;
    setStatus("hour-status", "");

    const nextAnchor = anchor && cards.find(({ time }) => time === anchor.time);
    const left = nextAnchor ? nextAnchor.element.offsetLeft + anchorOffset : offset;
    try {
      hours.scrollTo({ left, behavior: "instant" });
    } catch {
      hours.scrollLeft = left;
    }
    try {
      showHourDetails(followCurrentHour ? current : openHour);
    } catch {
      showHourDetails(null);
    }
    if (focusedHour) (hourlyCards.get(focusedHour)?.button || cards[0].element.firstElementChild).focus();
    updateHourControls();
    refreshHourChart();
    function applySupplement(promise, apply) {
      void promise.then((values) => {
        if (request !== hourlyRequest) return;
        apply(values);
        if (openHour) showHourDetails(openHour);
      }).catch(() => {
        // The primary hourly forecast is still available.
      });
    }
    applySupplement(getGrid().then(({ details }) => readHourlyGrid(safeNwsUrl(details, "api.weather.gov"), periods)),
      (values) => { hourlyGrid = values; });
    applySupplement(readHourlyUv(periods), (values) => { hourlyUv = values; });
  } catch {
    hours.hidden = true;
    byId("hour-controls").hidden = true;
    hourDetails.hidden = true;
    showHourlyFallback();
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
  return [...days.values()].slice(0, 7).map((day) => ({
    ...day,
    high: degrees(day.daylight?.temperature, day.daylight?.temperatureUnit),
    low: degrees(day.night?.temperature, day.night?.temperatureUnit),
  }));
}

function rangePosition(days) {
  const values = days.flatMap(({ low, high }) => [low, high]).filter(Number.isFinite);
  const lowest = values.length ? Math.min(...values) : 0;
  const highest = values.length ? Math.max(...values) : 0;
  const margin = Math.max((highest - lowest) * .07, 1);
  return (value) => 100 * (value - lowest + margin) / (highest - lowest + 2 * margin);
}

function rangeEndpoint(value, label) {
  const wrapper = node("span", "day-" + label.toLowerCase());
  const display = node("span", "", value === null ? "—" : value + "°");
  display.setAttribute("aria-hidden", "true");
  wrapper.append(display, node("span", "sr-only", label + (value === null ? " unavailable" : " " + value + " degrees Fahrenheit")));
  return wrapper;
}

function forecastDay(day, today, openDates, position) {
  const { daylight, night, date, start, low, high } = day;
  const primary = daylight || night;
  const condition = primary.shortForecast || "Conditions unavailable";
  const dayName = node("time", "day-name", date === today ? "Today" : dayLabel.format(start) + " " + dayNumber.format(start));
  const [month, dayOfMonth, year] = date.split("/");
  dayName.dateTime = [year, month, dayOfMonth].join("-");
  const summary = node("summary", "day-summary");
  const conditionCell = node("span", "day-condition");
  conditionCell.append(forecastIcon(primary), node("span", "", condition));
  const temps = node("span", "day-temp");
  const range = node("span", "day-range");
  range.setAttribute("aria-hidden", "true");
  if (low !== null && high !== null && low <= high) {
    const fill = node("span", low === high ? "day-range-fill day-range-point" : "day-range-fill");
    fill.style.setProperty("--range-left", position(low) + "%");
    fill.style.setProperty("--range-right", (100 - position(high)) + "%");
    range.append(fill);
  }
  temps.append(rangeEndpoint(low, "Low"), range, rangeEndpoint(high, "High"));
  summary.append(
    dayName, conditionCell, precipitation(primary.probabilityOfPrecipitation?.value), temps,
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
    const focusedRow = list.contains(document.activeElement) ? document.activeElement.closest(".day") : null;
    const openDates = new Set([...list.querySelectorAll("details[open]")].map((item) => item.dataset.date));
    const today = calendarDay.format(Date.now());
    const position = rangePosition(days);
    const rows = days.map((day) => forecastDay(day, today, openDates, position));
    list.replaceChildren(...rows);
    byId("week-table").hidden = false;
    if (focusedRow) {
      const replacement = rows.find((row) => row.dataset.date === focusedRow.dataset.date) || rows[0];
      replacement?.firstElementChild.focus({ preventScroll: true });
    }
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
refreshWhileVisible(weatherDetails.refreshSupplements, 10 * MINUTE);
