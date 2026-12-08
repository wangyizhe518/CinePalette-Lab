function parseHex(hex) {
  const value = hex.replace('#', '');
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function toHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function samplePixels(source) {
  const width = source.naturalWidth || source.videoWidth || source.width;
  const height = source.naturalHeight || source.videoHeight || source.height;
  if (!width || !height) return [];
  const scale = Math.min(1, 90 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const colors = [];
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 180) continue;
    colors.push([pixels[i], pixels[i + 1], pixels[i + 2]]);
  }
  return colors;
}

function colorRange(box) {
  const mins = [255, 255, 255];
  const maxs = [0, 0, 0];
  for (const color of box) for (let channel = 0; channel < 3; channel++) {
    mins[channel] = Math.min(mins[channel], color[channel]);
    maxs[channel] = Math.max(maxs[channel], color[channel]);
  }
  return maxs.map((value, i) => value - mins[i]);
}

function medianCut(pixels, count = 5) {
  if (!pixels.length) return [];
  const boxes = [pixels];
  while (boxes.length < count) {
    let bestIndex = -1;
    let bestRange = -1;
    let splitChannel = 0;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      const ranges = colorRange(box);
      const channel = ranges.indexOf(Math.max(...ranges));
      const score = ranges[channel] * Math.log2(box.length + 1);
      if (score > bestRange) { bestRange = score; bestIndex = index; splitChannel = channel; }
    });
    if (bestIndex < 0) break;
    const box = boxes.splice(bestIndex, 1)[0].sort((a, b) => a[splitChannel] - b[splitChannel]);
    const middle = Math.floor(box.length / 2);
    boxes.push(box.slice(0, middle), box.slice(middle));
  }
  const total = pixels.length;
  const palette = boxes.map((box) => {
    const sum = box.reduce((acc, color) => acc.map((value, i) => value + color[i]), [0, 0, 0]);
    const rgb = sum.map((value) => Math.round(value / box.length));
    return { hex: toHex(rgb), rgb, weight: box.length / total };
  }).sort((a, b) => b.weight - a.weight).slice(0, count);
  // Keep the five-slot layout even for an image smaller than five visible pixels.
  while (palette.length < count) palette.push({ ...palette[0], weight: 0 });
  return palette;
}

function rgbToLab(rgb) {
  let [r, g, b] = rgb.map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  let x = (r * .4124 + g * .3576 + b * .1805) / .95047;
  let y = (r * .2126 + g * .7152 + b * .0722);
  let z = (r * .0193 + g * .1192 + b * .9505) / 1.08883;
  const f = (v) => v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;
  [x, y, z] = [f(x), f(y), f(z)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function paletteDistance(first, second) {
  const supplies = first.map((c) => ({ lab: rgbToLab(c.rgb || parseHex(c.hex)), left: c.weight }));
  const demands = second.map((c) => ({ lab: rgbToLab(c.rgb || parseHex(c.hex)), left: c.weight }));
  let distance = 0;
  let flowTotal = 0;
  for (let step = 0; step < first.length * second.length; step++) {
    let min = Infinity, pair = null;
    supplies.forEach((s, i) => demands.forEach((d, j) => {
      if (s.left <= 0 || d.left <= 0) return;
      const cost = Math.hypot(s.lab[0] - d.lab[0], s.lab[1] - d.lab[1], s.lab[2] - d.lab[2]);
      if (cost < min) { min = cost; pair = [i, j]; }
    }));
    if (!pair) break;
    const [i, j] = pair;
    const flow = Math.min(supplies[i].left, demands[j].left);
    distance += flow * min;
    flowTotal += flow;
    supplies[i].left -= flow;
    demands[j].left -= flow;
  }
  return flowTotal ? distance / flowTotal : 100;
}
if (typeof module !== 'undefined') module.exports = { medianCut };

