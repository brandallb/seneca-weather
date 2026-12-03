import { updateWeatherMotion } from "./weather-motion.js";
import { describeObservation, photoForObservation, isAfterDark } from "./weather-data.js?v=2";

const hero = document.querySelector(".current");
let requestedPhoto;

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
