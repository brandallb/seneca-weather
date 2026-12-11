import { MINUTE, NWS, POINT, ZONE, dateValue, read } from "./weather-data.js?v=3";

export const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const airQualityCategories = [
  [50, "Good", "#478362"], [100, "Moderate", "#9b711d"], [150, "Unhealthy for sensitive groups", "#b55a30"],
  [200, "Unhealthy", "#ac2845"], [300, "Very unhealthy", "#824471"], [Infinity, "Hazardous", "#721c35"],
];

export async function readObservationHistory({ station, properties, observedAt }, now) {
  const since = now - DAY;
  const params = new URLSearchParams({ start: new Date(since).toISOString(), limit: "100" });
  const { features } = await read(NWS + "/stations/" + station.code + "/observations?" + params);
  const reports = new Map(features.flatMap(({ properties: report }) => {
    const time = dateValue(report?.timestamp);
    return time >= since && time <= observedAt ? [[time, report]] : [];
  }));
  reports.set(observedAt, properties);
  return [...reports].sort(([first], [second]) => first - second);
}

export function pressureInches(quantity) {
  if (!Number.isFinite(quantity?.value) || quantity.value <= 0) return null;
  if (quantity.unitCode === "wmoUnit:Pa") return quantity.value / 3386.389;
  if (quantity.unitCode === "wmoUnit:hPa") return quantity.value / 33.86389;
  return null;
}

export function visibilityMiles(quantity) {
  if (!Number.isFinite(quantity?.value) || quantity.value < 0 || quantity.unitCode !== "wmoUnit:m") return null;
  return quantity.value / 1609.344;
}

export async function readAirQuality(now) {
  const [latitude, longitude] = POINT.split(",");
  const params = new URLSearchParams({ latitude, longitude, current: "us_aqi", timeformat: "unixtime" });
  const { current } = await read("https://air-quality-api.open-meteo.com/v1/air-quality?" + params);
  const value = current?.us_aqi;
  const time = current?.time * 1000;
  if (!Number.isFinite(time) || time > now || now - time >= 2 * HOUR || !Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value);
  const [, category, color] = airQualityCategories.find(([maximum]) => rounded <= maximum);
  return { value: rounded, category, color, time };
}

function centralDate(time) {
  const fields = Object.fromEntries(localDate.formatToParts(time).map(({ type, value }) => [type, value]));
  return [fields.year, fields.month, fields.day].join("-");
}

const ephemerides = new Map();
function readEphemeris(time) {
  const date = new Date(time).toISOString().slice(0, 10);
  if (!ephemerides.has(date)) {
    const params = new URLSearchParams({ date, coords: POINT, tz: "0" });
    const request = read("https://aa.usno.navy.mil/api/rstt/oneday?" + params).then(({ properties }) => {
      if (!properties?.data) throw new Error("Sun and moon data unavailable");
      return properties.data;
    }).catch((error) => {
      ephemerides.delete(date);
      throw error;
    });
    ephemerides.set(date, request);
  }
  return ephemerides.get(date);
}

export async function readAstronomy(now) {
  const date = centralDate(now);
  const utcMidnight = dateValue(date);
  const dates = [utcMidnight, utcMidnight + DAY];
  for (const cached of ephemerides.keys()) {
    if (!dates.some((time) => new Date(time).toISOString().startsWith(cached))) ephemerides.delete(cached);
  }
  // The Central calendar date spans two UTC dates, including when the clocks change.
  const results = await Promise.allSettled(dates.map(readEphemeris));
  const events = (kind) => Object.fromEntries(results.flatMap((result, index) => {
    if (result.status !== "fulfilled") return [];
    return (result.value[kind] || []).flatMap(({ phen, time }) => {
      if (!["Rise", "Set"].includes(phen) || !/^\d\d:\d\d$/.test(time)) return [];
      const eventTime = dateValue(new Date(dates[index]).toISOString().slice(0, 10) + "T" + time + ":00Z");
      return Number.isFinite(eventTime) && centralDate(eventTime) === date ? [[phen, eventTime]] : [];
    });
  }));
  const data = results[0].status === "fulfilled" ? results[0].value : null;
  const phase = data?.curphase || (data?.closestphase?.day === data?.day ? data?.closestphase?.phase : "");
  const lit = typeof data?.fracillum === "string" && /^\d+%$/.test(data.fracillum) ? Number.parseInt(data.fracillum, 10) : null;
  return { sun: events("sundata"), moon: events("moondata"), phase, lit: lit !== null && lit <= 100 ? lit : null };
}
