export function drawHourlyChart(canvas, columns) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(canvas.width / width, canvas.height / height);

  const temperatures = columns.flatMap(({ temperature }) => Number.isFinite(temperature) ? [temperature] : []);
  if (!temperatures.length) return;
  const low = Math.min(...temperatures);
  const high = Math.max(...temperatures);
  const midpoint = (low + high) / 2;
  const range = Math.max(high - low, 12);
  const center = (element) => element.offsetLeft + element.offsetWidth / 2;
  const segments = [];
  let current = [];
  for (const { element, temperature, marker, breakBefore } of columns) {
    if (marker) continue;
    if (breakBefore || !Number.isFinite(temperature)) {
      if (current.length) segments.push(current);
      current = [];
    }
    if (!Number.isFinite(temperature)) continue;
    const position = .5 + (midpoint - temperature) / range * .86;
    element.style.setProperty("--temp-position", position);
    current.push({ x: center(element), y: position * height });
  }
  if (current.length) segments.push(current);

  const line = context.createLinearGradient(0, 0, width, 0);
  line.addColorStop(0, "#478fa6");
  for (const { element, marker } of columns) {
    if (!marker) continue;
    const at = center(element) / width;
    const edge = element.offsetWidth * 1.6 / width;
    line.addColorStop(Math.max(0, at - edge), "#478fa6");
    line.addColorStop(at, "#ce883e");
    line.addColorStop(Math.min(1, at + edge), "#478fa6");
  }
  line.addColorStop(1, "#478fa6");
  const fill = context.createLinearGradient(0, 0, 0, height);
  fill.addColorStop(0, "#74b3c363");
  fill.addColorStop(1, "#74b3c30c");
  context.lineWidth = 2.75;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const points of segments) {
    const first = points[0];
    const last = points.at(-1);
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (const { x, y } of points.slice(1)) context.lineTo(x, y);
    context.strokeStyle = line;
    context.stroke();
    context.lineTo(last.x, height);
    context.lineTo(first.x, height);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    for (const { x, y } of points) {
      context.beginPath();
      context.arc(x, y, 4.5, 0, 2 * Math.PI);
      context.fillStyle = line;
      context.fill();
      context.strokeStyle = "#fffdfb";
      context.stroke();
    }
  }
}
