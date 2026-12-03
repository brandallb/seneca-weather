import { updateWeatherMotion } from "./weather-motion.js";

const hero = document.querySelector(".current");
const snowPhenomena = new Set(["snow", "snow_grains", "snow_pellets", "ice_pellets"]);
const rainPhenomena = new Set(["rain", "drizzle"]);
let requestedPhoto;

function isHeavy(phenomena, descriptionReportsHeavy) {
  return phenomena.some((item) => item.intensity === "heavy")
    || (descriptionReportsHeavy && !phenomena.some((item) => item.intensity === "light"));
}

function describeObservation(observation) {
  if (!observation) return null;

  const description = (observation.textDescription || "").toLowerCase().replace(
    /\b(?:light |heavy )?(?:rain(?: showers?)?|snow(?: showers?)?|showers?|drizzle|flurries|thunderstorms?|fog|hail) in (?:the )?vicinity\b/g,
    "",
  );
  const weather = (observation.presentWeather || []).filter((item) => !item.inVicinity);
  return { description, weather, cloudLayers: observation.cloudLayers || [] };
}

function photoForObservation(report) {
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

function isAfterDark(now, point) {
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

export function updateWeatherHero(observation, point, strongWind = false) {
  const afterDark = isAfterDark(new Date(), point);
  hero.classList.toggle("is-night", afterDark);
  const report = describeObservation(observation);
  const photo = photoForObservation(report);
  updateWeatherMotion(report, photo, afterDark, strongWind);
  if (photo === requestedPhoto) return;
  requestedPhoto = photo;

  if (!photo) {
    hero.style.removeProperty("--hero-image");
    return;
  }

  const image = new Image();
  image.src = new URL("./assets/weather/" + photo + ".webp", import.meta.url).href;
  void image.decode().then(() => {
    if (requestedPhoto === photo) hero.style.setProperty("--hero-image", 'url("' + image.src + '")');
  }).catch(() => {
    if (requestedPhoto !== photo) return;
    hero.style.removeProperty("--hero-image");
    requestedPhoto = undefined;
  });
}
