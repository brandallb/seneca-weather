import { ZONE, apparentTemperature, degrees, percent, windInMph, windText } from "./weather-data.js?v=3";
import { readCurrentUv } from "./hourly-data.js?v=2";
import { HOUR, pressureInches, readAirQuality, readAstronomy, readObservationHistory, visibilityMiles } from "./conditions-data.js?v=1";

const clock = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
const localTime = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const miles = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const clamp = (value) => Math.max(0, Math.min(1, value));
const temperatureIn = (measurement) => degrees(measurement?.value, measurement?.unitCode);
const observationKeys = ["temperature", "feels", "wind", "humidity", "dew", "pressure", "visibility"];

export function createWeatherDetails(node, icon) {
  const byId = (id) => document.getElementById(id);
  const grid = byId("weather-detail-cards");
  const status = byId("weather-details-status");
  const sources = byId("weather-details-sources");
  const observed = byId("weather-details-observed");
  const cards = new Map();
  const names = [
    ["temperature", "Temperature", "thermostat"], ["feels", "Feels Like", "thermostat"], ["wind", "Wind", "air"],
    ["humidity", "Humidity", "water_drop"], ["uv", "UV Index", "clear_day"], ["aqi", "Air Quality", "air"],
    ["dew", "Dew Point", "water_drop"], ["pressure", "Pressure", "schedule"], ["visibility", "Visibility", "foggy"],
    ["sun", "Sunrise · Sunset", "clear_day"], ["moon", "Moonrise · Moonset", "clear_night"], ["phase", "Moon Phase", "clear_night"],
  ];
  for (const [key, title, symbol] of names) {
    const card = node("div", "weather-detail-card");
    const heading = node("h3", "weather-detail-name", title);
    const content = node("div", "weather-detail-content");
    heading.prepend(icon(symbol));
    card.dataset.metric = key;
    card.hidden = true;
    card.append(heading, content);
    cards.set(key, { card, content });
    grid.append(card);
  }

  let observationRevision = 0;
  let supplementalRevision = 0;
  let loadingObservation = true;
  let loadingSupplements = true;

  function reading(text) { return node("strong", "weather-detail-reading", text); }
  function note(text) { return node("span", "weather-detail-note", text); }
  function setCard(key, ...result) {
    const { card, content } = cards.get(key);
    content.replaceChildren(...result);
    card.hidden = !result.length;
  }

  function updateStatus() {
    grid.hidden = [...cards.values()].every(({ card }) => card.hidden);
    status.hidden = !grid.hidden;
    status.textContent = loadingObservation || loadingSupplements
      ? "Loading weather details…" : "Weather details are temporarily unavailable.";
    sources.hidden = [...sources.children].every((source) => source.hidden);
  }

  function dial(value, fraction, description, color = "#a63251") {
    const frame = node("div", "weather-detail-dial");
    const arc = node("span", "weather-detail-dial-arc");
    arc.setAttribute("aria-hidden", "true");
    arc.style.setProperty("--sweep", 180 * clamp(fraction) + "deg");
    arc.style.setProperty("--tone", color);
    frame.append(arc, reading(value));
    if (description) frame.append(note(description));
    return frame;
  }

  function solidBar(fraction) {
    const track = node("div", "weather-detail-track");
    track.setAttribute("aria-hidden", "true");
    track.style.setProperty("--progress", clamp(fraction) * 100 + "%");
    track.append(node("span"));
    return track;
  }

  function windCompass(direction) {
    const compass = node("div", "weather-detail-compass");
    compass.setAttribute("aria-hidden", "true");
    const arrow = node("span", "weather-detail-needle");
    arrow.style.rotate = (direction + 180) + "deg";
    compass.append(node("span", "weather-detail-north", "N"), arrow);
    return compass;
  }

  function bars(reports, convert, unit, graphName, now) {
    if (reports.length < 2) return null;
    const bucketCount = 12;
    const since = now - 24 * HOUR;
    const values = [];
    const buckets = Array(bucketCount).fill(null);
    for (const [time, report] of reports) {
      const value = convert(report);
      if (value === null) continue;
      values.push(value);
      const index = Math.min(bucketCount - 1, Math.floor((time - since) / (2 * HOUR)));
      if (index >= 0) buckets[index] = { time, value };
    }
    if (buckets.filter(Boolean).length < 2) return null;
    const low = Math.min(...values);
    const high = Math.max(...values);
    const graph = node("div", "weather-detail-bars");
    graph.setAttribute("aria-hidden", "true");
    for (const sample of buckets) {
      const bar = node("span");
      if (sample) {
        const fraction = low === high ? .65 : .24 + .76 * (sample.value - low) / (high - low);
        bar.style.setProperty("--bar", fraction * 100 + "%");
        bar.title = clock.format(sample.time) + " · " + miles.format(sample.value) + unit;
      }
      graph.append(bar);
    }
    return { graph, low, high, caption: graphName };
  }

  function renderObservation({ properties, temperature, observedAt }, reports, now) {
    const tempBars = bars(reports, (report) => temperatureIn(report.temperature), "°F", "Past 24 hours", now);
    const tempValue = reading(temperature + "°F");
    if (tempBars) {
      const range = note("Low " + tempBars.low + "° · High " + tempBars.high + "°");
      setCard("temperature", tempValue, range, tempBars.graph, note(tempBars.caption));
    } else {
      setCard("temperature", tempValue, note("Latest observation"));
    }

    const reportedFeels = [properties.heatIndex, properties.windChill].some((value) => Number.isFinite(value?.value));
    const feels = reading(apparentTemperature(properties, temperature) + "°F");
    feels.classList.add("weather-detail-orb");
    setCard("feels", feels, ...(reportedFeels ? [] : [note("Air temperature shown")]));

    const direction = properties.windDirection?.value;
    const speed = windInMph(properties.windSpeed);
    const wind = windText(properties.windSpeed, direction);
    const gust = windInMph(properties.windGust);
    const compass = speed > .5 && Number.isFinite(direction) && direction >= 0 && direction <= 360;
    if (wind) {
      setCard("wind", ...(compass ? [windCompass(direction)] : []), reading(wind),
        ...(gust !== null && Math.round(gust) > Math.round(speed) ? [note("Gusts to " + Math.round(gust) + " mph")] : []));
    } else {
      setCard("wind");
    }

    const humidity = percent(properties.relativeHumidity?.value);
    setCard("humidity", ...(humidity === null ? [] : [dial(humidity + "%", humidity / 100), note("Relative humidity")]));

    const dew = temperatureIn(properties.dewpoint);
    setCard("dew", ...(dew === null ? [] : [reading(dew + "°F"), solidBar((dew + 20) / 100), note("Scale −20° to 80°F")]));

    const pressureKey = pressureInches(properties.seaLevelPressure) === null ? "barometricPressure" : "seaLevelPressure";
    const pressure = pressureInches(properties[pressureKey]);
    const earlier = reports.findLast(([time, report]) => observedAt - time >= 3 * HOUR && observedAt - time <= 4 * HOUR
      && pressureInches(report[pressureKey]) !== null);
    const change = earlier && pressure !== null ? pressure - pressureInches(earlier[1][pressureKey]) : null;
    const trend = change === null ? "" : change >= .03 ? "Rising" : change <= -.03 ? "Falling" : "Steady";
    const pressureLabel = pressureKey === "seaLevelPressure" ? "Sea-level pressure" : "Station pressure";
    setCard("pressure", ...(pressure === null ? [] : [dial(pressure.toFixed(2) + " inHg", (pressure - 28) / 3.5, trend), note(pressureLabel)]));

    const visibility = visibilityMiles(properties.visibility);
    const visBars = bars(reports, (report) => visibilityMiles(report.visibility), " mi", "Past 24 hours", now);
    setCard("visibility", ...(visibility === null ? [] : [
      reading(miles.format(visibility) + " mi"),
      ...(visBars ? [visBars.graph, note(visBars.caption)] : [note("Latest observation")]),
    ]));
  }

  function updateObservation(observation) {
    const revision = ++observationRevision;
    loadingObservation = false;
    if (!observation) {
      for (const key of observationKeys) setCard(key);
      observed.hidden = true;
      updateStatus();
      return;
    }
    const { station, properties, observedAt } = observation;
    const now = Date.now();
    observed.textContent = "Observed at " + station.label + " · " + localTime.format(observedAt);
    observed.hidden = false;
    renderObservation(observation, [[observedAt, properties]], now);
    updateStatus();
    void readObservationHistory(observation, now).then((reports) => {
      if (revision === observationRevision) renderObservation(observation, reports, now);
    }).catch(() => {});
  }

  function orbit(events, name, now) {
    const { Rise, Set } = events;
    if (Rise === undefined && Set === undefined) return [];
    const times = node("div", "weather-detail-times");
    for (const [label, value] of [[name + "rise", Rise], [name + "set", Set]]) {
      if (value === undefined) continue;
      const block = node("div");
      const time = node("time", "", clock.format(value));
      time.dateTime = new Date(value).toISOString();
      block.append(note(label), time);
      times.append(block);
    }
    const arc = node("div", name === "Sun" ? "weather-detail-orbit" : "weather-detail-orbit weather-detail-orbit-moon");
    arc.setAttribute("aria-hidden", "true");
    if (now >= Rise && now <= Set && Set > Rise) {
      const progress = (now - Rise) / (Set - Rise);
      const dot = node("span");
      dot.style.setProperty("--position-x", (progress * 100) + "%");
      dot.style.setProperty("--position-y", ((1 - Math.sqrt(1 - (2 * progress - 1) ** 2)) * 100) + "%");
      arc.append(dot);
    }
    return [times, arc, note("Central Time")];
  }

  function moonDisc(phase, lit) {
    const disk = node("canvas", "weather-detail-moon");
    disk.width = 112;
    disk.height = 112;
    disk.setAttribute("aria-hidden", "true");
    const ctx = disk.getContext("2d");
    if (!ctx) return disk;
    const r = 55;
    const center = 56;
    const waning = /waning|last|third/i.test(phase);
    ctx.translate(center, center);
    if (waning) ctx.scale(-1, 1);
    ctx.fillStyle = "#402135";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.fill();
    if (lit > 0) {
      ctx.fillStyle = "#ebcad5";
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
      const terminator = 1 - 2 * lit / 100;
      if (Math.abs(terminator) < .001) ctx.lineTo(0, -r);
      else ctx.ellipse(0, 0, r * Math.abs(terminator), r, 0, Math.PI / 2, -Math.PI / 2, terminator > 0);
      ctx.closePath();
      ctx.fill();
    }
    return disk;
  }

  async function refreshSupplements() {
    const revision = ++supplementalRevision;
    const now = Date.now();
    function load(promise, apply) {
      return promise.catch(() => null).then((value) => {
        if (revision !== supplementalRevision) return;
        apply(value);
        updateStatus();
      });
    }
    await Promise.all([
      load(readCurrentUv(now), (uv) => {
        setCard("uv", ...(uv ? [dial(String(uv.value), uv.value / 11, uv.category), note("Hourly forecast")] : []));
        byId("weather-details-uv-source").hidden = !uv;
      }),
      load(readAirQuality(now), (aqi) => {
        setCard("aqi", ...(aqi ? [dial(String(aqi.value), aqi.value / 500, "", aqi.color),
          note(aqi.category), note("Model estimate · " + clock.format(aqi.time))] : []));
        byId("weather-details-aqi-source").hidden = !aqi;
      }),
      load(readAstronomy(now), (astronomy) => {
        const { sun, moon, phase, lit } = astronomy || {};
        setCard("sun", ...(sun ? orbit(sun, "Sun", now) : []));
        setCard("moon", ...(moon ? orbit(moon, "Moon", now) : []));
        setCard("phase", ...(phase ? [...(lit === null ? [] : [moonDisc(phase, lit)]),
          reading(phase), ...(lit === null ? [] : [note(lit + "% illuminated")])] : []));
        byId("weather-details-astronomy-source").hidden = ["sun", "moon", "phase"].every((key) => cards.get(key).card.hidden);
      }),
    ]);
    if (revision === supplementalRevision) {
      loadingSupplements = false;
      updateStatus();
    }
  }

  return { updateObservation, refreshSupplements };
}
