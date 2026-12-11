import { MINUTE, POINT, ZONE, dateValue, degrees, isAfterDark, read, windInMph } from "./weather-data.js?v=3";

const EPA_UV = "https://data.epa.gov/dmapservice/getEnvirofactsUVHOURLY/ZIP/64865/JSON";
const HOUR = 60 * MINUTE;
const uvClock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, month: "short", day: "2-digit", year: "numeric", hour: "2-digit", hour12: true,
});
const uvCategories = ["Low", "Moderate", "High", "Very high", "Extreme"];
let uvRequest;
let uvRequestedAt = 0;

function uvHourKey(time) {
  const parts = Object.fromEntries(uvClock.formatToParts(time).map(({ type, value }) => [type, value]));
  return (parts.month + "/" + parts.day + "/" + parts.year + " " + parts.hour + " " + parts.dayPeriod).toUpperCase();
}

function readUvValues() {
  const now = Date.now();
  if (!uvRequest || now - uvRequestedAt >= 10 * MINUTE) {
    uvRequestedAt = now;
    uvRequest = read(EPA_UV).then((response) => new Map(response.filter(({ ZIP, UV_VALUE, DATE_TIME }) => (
      String(ZIP) === "64865" && Number.isInteger(UV_VALUE) && UV_VALUE >= 0 && typeof DATE_TIME === "string"
    )).map(({ DATE_TIME, UV_VALUE }) => [DATE_TIME.trim().replace(/\s+/g, " ").toUpperCase(), UV_VALUE])));
  }
  return uvRequest;
}

function uvCategory(value) {
  return uvCategories[[3, 6, 8, 11].findIndex((threshold) => value < threshold)] || uvCategories[4];
}

export async function readCurrentUv(now) {
  const key = uvHourKey(now);
  if ([now - HOUR, now + HOUR].some((time) => uvHourKey(time) === key)) return null;
  const value = (await readUvValues()).get(key);
  return value === undefined ? null : { value, category: uvCategory(value) };
}

export async function readHourlyUv(periods) {
  const values = await readUvValues();
  const forecasts = periods.map(({ startTime }) => [startTime, uvHourKey(dateValue(startTime))]);
  const counts = new Map();
  for (const [, key] of forecasts) counts.set(key, (counts.get(key) || 0) + 1);
  return new Map(forecasts.flatMap(([startTime, key]) => {
    const value = values.get(key);
    if (counts.get(key) !== 1 || value === undefined) return [];
    return [[startTime, value + " " + uvCategory(value)]];
  }));
}

function validInterval(value) {
  const [start, duration] = (value || "").split("/");
  const from = dateValue(start);
  const parts = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
  if (!Number.isFinite(from) || !parts) return null;
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = parts;
  const length = days * 24 * HOUR + hours * HOUR + minutes * MINUTE + seconds * 1000;
  return length > 0 ? [from, from + length] : null;
}

function gridSeries(quantity) {
  return (quantity?.values || []).flatMap(({ validTime, value }) => {
    const interval = validInterval(validTime);
    return interval && Number.isFinite(value) ? [{ interval, value }] : [];
  });
}

export async function readHourlyGrid(url, periods) {
  const { properties } = await read(url);
  const { windGust, visibility, apparentTemperature } = properties;
  const gusts = gridSeries(windGust);
  const visibilities = gridSeries(visibility);
  const apparent = gridSeries(apparentTemperature);
  const valueAt = (series, time) => series.find(({ interval }) => interval[0] <= time && time < interval[1])?.value;
  const miles = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  return new Map(periods.map(({ startTime }) => {
    const start = dateValue(startTime);
    const gust = ["wmoUnit:km_h-1", "wmoUnit:m_s-1"].includes(windGust?.uom)
      ? windInMph({ value: valueAt(gusts, start), unitCode: windGust.uom }) : null;
    const visibleMeters = visibility?.uom === "wmoUnit:m" ? valueAt(visibilities, start) : null;
    const feelsLike = degrees(valueAt(apparent, start), apparentTemperature?.uom);
    return [startTime, {
      gust: gust !== null && Math.round(gust) > 0 ? Math.round(gust) + " mph" : "",
      visibility: Number.isFinite(visibleMeters) && visibleMeters >= 0 ? miles.format(visibleMeters / 1609.344) + " mi" : "",
      feelsLike: feelsLike === null ? "" : feelsLike + "°F",
    }];
  }));
}

export function solarMarkers(periods, now) {
  let previous = Math.ceil(Math.max(now, dateValue(periods[0].startTime)) / MINUTE) * MINUTE;
  const end = Math.min(now + 24 * HOUR, dateValue(periods.at(-1).endTime));
  let dark = isAfterDark(new Date(previous), POINT);
  const markers = [];
  while (previous < end) {
    const next = Math.min(previous + 30 * MINUTE, end);
    const nextDark = isAfterDark(new Date(next), POINT);
    if (nextDark !== dark) {
      let low = Math.floor(previous / MINUTE);
      let high = Math.ceil(next / MINUTE);
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (isAfterDark(new Date(middle * MINUTE), POINT) === dark) low = middle;
        else high = middle;
      }
      const time = high * MINUTE;
      if (time < end && periods.some((period) => dateValue(period.startTime) <= time && time < dateValue(period.endTime))) {
        markers.push({ time, label: nextDark ? "Sunset" : "Sunrise" });
      }
    }
    previous = next;
    dark = nextDark;
  }
  return markers;
}
