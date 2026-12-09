function parseHex(hex) {
  const value = hex.replace('#', '');
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function toHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

// Stratified sampling on the decoded image excludes layout pixels. Alpha is visible area.
function sampleRGBA(data, width, height) {
  const scale = Math.min(1, 128 / Math.max(width, height));
  const cols = Math.max(1, Math.round(width * scale));
  const rows = Math.max(1, Math.round(height * scale));
  const samples = [];
  for (let y = 0; y < rows; y++) {
    const py = Math.floor((y + 0.5) * height / rows);
    for (let x = 0; x < cols; x++) {
      const px = Math.floor((x + 0.5) * width / cols);
      const i = (py * width + px) * 4;
      if (data[i+3]) samples.push([data[i], data[i+1], data[i+2], data[i+3] / 255]);
    }
  }
  return samples;
}

function samplePixels(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(image, 0, 0);
  return sampleRGBA(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

function dominantColors(samples) {
  const bins = new Map();
  for (const [r,g,b,area] of samples) {
    const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    const bin = bins.get(key) || {sum:[0,0,0], area:0};
    bin.sum[0] += r*area; bin.sum[1] += g*area; bin.sum[2] += b*area;
    bin.area += area;
    bins.set(key,bin);
  }
  const points = [...bins.values()].sort((a,b)=>b.area-a.area);
  if (!points.length) return [];
  for (const p of points) p.lab = rgbToLab(p.sum.map(v=>v/p.area));
  const dist = (a,b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
  let centers = [points[0].lab];
  while (centers.length < Math.min(5, points.length)) {
    let best, score = -1;
    for (const p of points) {
      const loss = p.area * Math.min(...centers.map(c=>dist(p.lab,c)));
      if (loss > score) { best = p; score = loss; }
    }
    centers.push(best.lab);
  }
  let groups;
  for (let pass=0; pass<16; pass++) {
    groups = centers.map(()=>({area:0, sum:[0,0,0], lab:[0,0,0]}));
    for (const p of points) {
      const costs = centers.map(c=>dist(p.lab,c));
      const group = groups[costs.indexOf(Math.min(...costs))];
      group.area += p.area;
      for (let i=0;i<3;i++) { group.sum[i]+=p.sum[i]; group.lab[i]+=p.lab[i]*p.area; }
    }
    const next = groups.map((g,i)=>g.area ? g.lab.map(v=>v/g.area) : centers[i]);
    if (centers.every((c,i)=>dist(c,next[i])<0.000001)) break;
    centers = next;
  }
  const total = groups.reduce((n,g)=>n+g.area,0);
  const palette = groups.filter(g=>g.area).map(g=>({hex:toHex(g.sum.map(v=>v/g.area)),weight:g.area/total}))
    .sort((a,b)=>b.weight-a.weight || a.hex.localeCompare(b.hex));
  while (palette.length<5) palette.push({...palette[0],weight:0});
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
if (typeof module !== 'undefined') module.exports = { sampleRGBA, dominantColors };

