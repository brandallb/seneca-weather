import { updateWeatherMotion } from "./weather-motion.js?v=2";
import { campusPhotoForObservation, describeObservation, photoForObservation, isAfterDark } from "./weather-data.js?v=3";

const hero = document.querySelector(".current");
let requestedPhoto;

export function updateWeatherHero(observation, point, strongWind = false) {
  const now = new Date();
  const afterDark = isAfterDark(now, point);
  hero.classList.toggle("is-night", afterDark);
  const report = describeObservation(observation);
  const basePhoto = photoForObservation(report);
  const photo = campusPhotoForObservation(report, basePhoto, now, afterDark);
  updateWeatherMotion(report, basePhoto, afterDark, strongWind);
  if (photo === requestedPhoto) return;
  requestedPhoto = photo;

  if (!photo) {
    hero.style.removeProperty("--hero-image");
    delete hero.dataset.heroPhoto;
    return;
  }

  const image = new Image();
  image.src = new URL("./assets/weather/" + photo + ".webp", import.meta.url).href;
  void image.decode().then(() => {
    if (requestedPhoto !== photo) return;
    hero.style.setProperty("--hero-image", 'url("' + image.src + '")');
    hero.dataset.heroPhoto = photo;
  }).catch(() => {
    if (requestedPhoto !== photo) return;
    hero.style.removeProperty("--hero-image");
    delete hero.dataset.heroPhoto;
    requestedPhoto = undefined;
  });
}
