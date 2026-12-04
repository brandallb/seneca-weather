export const NWS = "https://api.weather.gov";
export const POINT = "36.8379,-94.6085";
export const ZONE = "America/Chicago";
export const MINUTE = 60_000;

export async function read(url, type = "json", cache = "default") {
  const headers = type === "json" ? { Accept: "application/geo+json" } : {};
  const response = await fetch(url, { headers, cache, credentials: "omit", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error("Weather source returned " + response.status);
  return type === "json" ? response.json() : response.text();
}

export function dateValue(value) {
  return typeof value === "string" && value ? Date.parse(value) : NaN;
}

export function degrees(value, unit = "F") {
  if (!Number.isFinite(value)) return null;
  return Math.round(unit === "C" || unit === "wmoUnit:degC" ? value * 9 / 5 + 32 : value);
}

export function percent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null;
}

function direction(angle) {
  const compass = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return Number.isFinite(angle) && angle >= 0 && angle <= 360 ? compass[Math.round(angle / 22.5) % 16] : "";
}

export function windInMph(speed) {
  if (!Number.isFinite(speed?.value) || speed.value < 0) return null;
  return speed.value * (speed.unitCode === "wmoUnit:m_s-1" ? 2.23694 : 0.621371);
}

export function windText(speed, angle) {
  const mph = windInMph(speed);
  if (mph === null) return "";
  if (mph < .5) return "Calm";
  return [direction(angle), Math.round(mph) + " mph"].filter(Boolean).join(" ");
}

export function weatherSymbol(text, daytime) {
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

const stations = [
  { code: "KJLN", label: "Joplin Regional Airport" },
  { code: "KHFJ", label: "Monett" },
];

export async function getObservation({ revalidate = false } = {}) {
  for (const station of stations) {
    try {
      const endpoint = NWS + "/stations/" + station.code + "/observations/latest";
      const { properties } = await read(endpoint, "json", revalidate ? "no-cache" : "default");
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

export function apparentTemperature(properties, temperature) {
  const feels = [properties.heatIndex, properties.windChill].find((metric) => Number.isFinite(metric?.value));
  return feels ? degrees(feels.value, feels.unitCode) : temperature;
}

const snowPhenomena = new Set(["snow", "snow_grains", "snow_pellets", "ice_pellets"]);
const rainPhenomena = new Set(["rain", "drizzle"]);
const localHour = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", hourCycle: "h23" });

function isHeavy(phenomena, descriptionReportsHeavy) {
  return phenomena.some((item) => item.intensity === "heavy")
    || (descriptionReportsHeavy && !phenomena.some((item) => item.intensity === "light"));
}

export function describeObservation(observation) {
  if (!observation) return null;

  const description = (observation.textDescription || "").toLowerCase().replace(
    /\b(?:light |heavy )?(?:rain(?: showers?)?|snow(?: showers?)?|showers?|drizzle|flurries|thunderstorms?|lightning|fog|mist|hail) in (?:the )?vicinity\b/g,
    "",
  );
  const weather = (observation.presentWeather || []).filter((item) => !item.inVicinity);
  return { description, weather, cloudLayers: observation.cloudLayers || [] };
}

export function photoForObservation(report) {
  if (!report) return null;
  const { description, weather, cloudLayers } = report;
  const snow = weather.filter((item) => snowPhenomena.has(item.weather));
  const rain = weather.filter((item) => rainPhenomena.has(item.weather));

  if (snow.length || /\b(?:snow|flurries|sleet|ice pellets)\b/.test(description)) {
    const heavy = isHeavy(snow, /\bheavy\s+snow\b/.test(description));
    return heavy ? "heavy-snow" : "snow";
  }
  if (rain.length || /\b(?:rain|showers?|drizzle)\b/.test(description)) {
    const heavy = isHeavy(rain, /\bheavy\s+(?:freezing\s+)?(?:rain|showers?|drizzle)\b/.test(description));
    return heavy ? "heavy-rain" : "rain";
  }
  if (/\b(?:partly\s+(?:cloudy|sunny)|mostly\s+(?:sunny|clear)|few clouds|scattered clouds)\b/.test(description)) {
    return "partly-cloudy";
  }
  if (/\b(?:cloudy|overcast)\b/.test(description)) return "overcast";
  if (/\b(?:clear|fair|sunny)\b/.test(description)) return "sunny";

  const layers = cloudLayers.map(({ amount }) => amount);
  if (layers.some((amount) => ["OVC", "BKN", "VV"].includes(amount))) return "overcast";
  if (layers.some((amount) => ["SCT", "FEW"].includes(amount))) return "partly-cloudy";
  if (layers.some((amount) => ["SKC", "CLR"].includes(amount))) return "sunny";
  return null;
}

export function campusPhotoForObservation(report, basePhoto, now, afterDark) {
  if (!report) return basePhoto;
  const { description, weather } = report;
  if (weather.some((item) => item.weather === "hail") || /\bhail\b/.test(description)) return "hail";
  if (weather.some((item) => item.weather === "thunderstorms")
    || /\b(?:thunder(?:storms?)?|t-?storms?|lightning)\b/.test(description)) return "thunderstorm";

  const fog = weather.some((item) => item.weather === "fog" || item.weather === "fog_mist")
    || /\b(?:fog|mist)\b/.test(description);
  if (!fog || basePhoto?.startsWith("heavy-") || basePhoto === "snow") return basePhoto;

  const denseFog = /\b(?:dense|heavy)\s+fog\b/.test(description)
    || weather.some((item) => (item.weather === "fog" || item.weather === "fog_mist") && item.intensity === "heavy");
  const brightMorning = !afterDark && Number(localHour.format(now)) < 12;
  return brightMorning && !denseFog && basePhoto !== "rain" ? "fog-morning" : "fog";
}

export function isAfterDark(now, point) {
  // NOAA solar position equations and the standard sunrise/sunset zenith of 90.833°.
  const radians = Math.PI / 180;
  const [latitude, longitude] = point.split(",").map(Number);
  const year = now.getUTCFullYear();
  const dayMs = 86_400_000;
  const yearStart = Date.UTC(year, 0, 1);
  const daysInYear = (Date.UTC(year + 1, 0, 1) - yearStart) / dayMs;
  const gamma = 2 * Math.PI * ((now.getTime() - yearStart) / dayMs - .5) / daysInYear;
  const sin = Math.sin;
  const cos = Math.cos;
  const equationOfTime = 229.18 * (
    .000075 + .001868 * cos(gamma) - .032077 * sin(gamma) - .014615 * cos(2 * gamma) - .040849 * sin(2 * gamma)
  );
  const declination = .006918 - .399912 * cos(gamma) + .070257 * sin(gamma)
    - .006758 * cos(2 * gamma) + .000907 * sin(2 * gamma) - .002697 * cos(3 * gamma) + .00148 * sin(3 * gamma);
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  const solarMinutes = utcMinutes + equationOfTime + 4 * longitude;
  const hourAngle = (solarMinutes / 4 - 180) * radians;
  const lat = latitude * radians;
  const cosineOfZenith = sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle);
  return cosineOfZenith < cos(90.833 * radians);
}
