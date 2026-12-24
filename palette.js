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

// Use the same alpha-weighted pixels as the swatches, before reducing them to five colors.
// Split hues by lightness so a pale green sky cannot stand in for a dark green forest.
function colorProfile(samples) {
  const shadows = Array(12).fill(0), lights = Array(12).fill(0);
  const lightness = Array(8).fill(0), saturation = Array(6).fill(0);
  const cells = new Map();
  let warmth = 0, total = 0;
  function add(bins, position, area) {
    const i = Math.floor(position);
    const fraction = position - i;
    bins[i % bins.length] += area * (1 - fraction);
    bins[(i + 1) % bins.length] += area * fraction;
  }
  for (const [r,g,blue,area] of samples) {
    if (!area) continue;
    const [l,a,b] = rgbToLab([r,g,blue]);
    const chroma = Math.hypot(a,b);
    // Keep joint Lab coverage. Separate hue and saturation histograms cannot
    // distinguish a vivid foreground from a dull patch of the same hue.
    const key = (Math.round(l/12)*32 + Math.round(a/12))*32 + Math.round(b/12);
    let cell = cells.get(key);
    if (!cell) cells.set(key,cell=[0,0,0,0]);
    cell[0] += l*area; cell[1] += a*area; cell[2] += b*area; cell[3] += area;
    // Suppress unstable hues near the neutral axis, especially JPEG noise in black.
    const strength = Math.min(1, Math.max(0, (chroma - 2) / (9 + .08*l)));
    const hue = (Math.atan2(b,a) / (2*Math.PI) + 1) % 1;
    const bright = Math.max(0, Math.min(1, (l - 30) / 40));
    add(shadows, hue * shadows.length, area * strength * (1 - bright));
    add(lights, hue * lights.length, area * strength * bright);
    add(lightness, Math.min(1,l/100) * (lightness.length - 1), area);
    add(saturation, Math.min(1,chroma/(20 + .4*l)) * (saturation.length - 1), area);
    // Project hue onto the orange / blue-green axis, independent of exposure.
    warmth += area * strength * (.6*a + .8*b) / Math.max(1,chroma);
    total += area;
  }
  if (!total) return null;
  // JSON stores -0 as 0. Canonicalize it in the live profile too.
  const rounded = value => Math.round(value) + 0;
  const normalized = value => rounded(value / total * 10000) / 10000;
  // Compact tuples of mean L*, a*, b* and visible area in ten-thousandths.
  const tones = [];
  for (const [l,a,b,area] of cells.values()) {
    const share = Math.round(area/total*10000);
    if (share >= 5) tones.push(rounded(l/area),rounded(a/area),rounded(b/area),share);
  }
  return {shadows:shadows.map(normalized), lights:lights.map(normalized),
    lightness:lightness.map(normalized), saturation:saturation.map(normalized), warmth:normalized(warmth), tones};
}

function paletteProfile(palette) {
  return colorProfile(palette.map(c => [...(c.rgb || parseHex(c.hex)), c.weight]));
}

// Compare ordered distributions by the amount of mass crossing each bin boundary.
function distributionDistance(first, second) {
  let balance = 0, cost = 0;
  for (let i=0; i<first.length-1; i++) {
    balance += first[i] - second[i];
    cost += Math.abs(balance);
  }
  return cost / (first.length - 1);
}

function profileDistance(photo, poster) {
  let hue = 0, missing = 0;
  for (const band of ['shadows','lights']) {
    const source = photo[band], target = poster[band];
    for (let i=0; i<source.length; i++) {
      hue += Math.abs(source[i] - target[i]);
      // A coarse check for broad color casts, including muted shadows.
      if (source[i] <= .04) continue;
      const nearby = target[(i+1)%target.length] + target[(i+target.length-1)%target.length];
      const coverage = target[i] + .12*nearby;
      const deficit = Math.log2((.5*source[i] + .005) / (coverage + .005));
      missing += (source[i] - .04) * Math.min(4, Math.max(0,deficit));
    }
  }
  return 9*hue + 16*missing + 5*Math.abs(photo.warmth - poster.warmth)
    + 12*distributionDistance(photo.saturation,poster.saturation)
    + 6*distributionDistance(photo.lightness,poster.lightness);
}

// Reweight the score only. The original swatches and area labels stay untouched.
function matchingColors(palette, profile) {
  const total = palette.reduce((sum,c)=>sum+c.weight,0);
  const colors = palette.filter(c=>c.weight>0).map(c=>{
    const lab = rgbToLab(c.rgb || parseHex(c.hex));
    const chroma = Math.hypot(lab[1],lab[2]);
    const neutral = Math.min(1,Math.max(0,(12-chroma)/8));
    // Relative chroma preserves saturated dark greens as well as bright oranges.
    const vivid = Math.min(1,Math.max(0,(chroma/(19+.44*lab[0])-.22)/.75));
    return {hex:c.hex,lab,neutral,vivid,area:c.weight/total};
  });
  const background = colors.reduce((largest,c)=>Math.max(largest,c.area*c.neutral),0);
  const accents = colors.reduce((sum,c)=>sum+c.area*c.vivid,0);
  // Only suppress a broad neutral field when there is a distinct color subject.
  // A monochrome image keeps its tonal balance, even with a small colored logo.
  const reduction = .75 * Math.min(1,Math.max(0,(background-.25)/.30)) * Math.min(1,accents/.12);
  for (const c of colors) c.weight = c.area * (1-reduction*c.neutral) * (1+.65*c.vivid);
  const tones = profile?.tones || paletteProfile(palette)?.tones || [];
  return {colors,tones,profile};
}

// CIE Lab hue difference squared, excluding the part due only to chroma.
function hueDifference(a,b,x,y) {
  const dc = Math.hypot(a,b) - Math.hypot(x,y);
  return Math.max(0,(a-x)**2 + (b-y)**2 - dc*dc);
}

// Soft coverage near a specific photo color. The same metric is used on both
// images so even a broad cluster is compared against its own measured support.
function nearColor([l,a,b],tones) {
  let area = 0;
  for (let i=0; i<tones.length; i+=4) {
    const x = tones[i+1], y = tones[i+2];
    const squared = (l-tones[i])**2 + (a-x)**2 + (b-y)**2;
    if (squared >= 26**2) continue;
    const gap = Math.sqrt(squared + hueDifference(a,b,x,y));
    area += tones[i+3] * Math.max(0,Math.min(1,(26-gap)/16));
  }
  return area / 10000;
}

function photoFeatures(photo) {
  const features = [];
  for (const c of photo.colors) {
    if (c.area < .05 || !c.vivid) continue;
    const support = nearColor(c.lab,photo.tones);
    if (support < .02) continue;
    features.push({lab:c.lab,hex:c.hex,support,importance:c.vivid*Math.min(c.area,support)});
  }
  return features;
}

function featureDeficit(features,tones) {
  let loss = 0, strongest = 0, missingColor = null;
  for (const feature of features) {
    const fraction = nearColor(feature.lab,tones)/feature.support;
    const shortage = feature.importance * Math.max(0,1-fraction/.65);
    loss += shortage;
    if (fraction < .3 && shortage > strongest) {
      strongest = shortage;
      missingColor = feature.hex;
    }
  }
  return {penalty:42*loss, missingColor:strongest >= .055 ? missingColor : null};
}

// Minimum-cost transport between weighted swatches. Reverse edges let a later
// pairing correct an earlier choice, including when a color has to be split.
function paletteDistance(first, second) {
  const supply = first.filter(c=>c.weight>0), demand = second.filter(c=>c.weight>0);
  if (!supply.length || !demand.length) return Infinity;
  const source = supply.length + demand.length, sink = source + 1;
  const graph = Array.from({length:sink+1}, () => []);
  function connect(from, to, capacity, cost) {
    const edge = {from,to,capacity,cost};
    const reverse = {from:to,to:from,capacity:0,cost:-cost,reverse:edge};
    edge.reverse = reverse;
    graph[from].push(edge);
    graph[to].push(reverse);
  }
  const sum = colors => colors.reduce((n,c)=>n+c.weight,0);
  const toLab = c => c.lab || rgbToLab(c.rgb || parseHex(c.hex));
  const totalA = sum(supply), totalB = sum(demand);
  const targets = demand.map(toLab);
  supply.forEach((c,i) => {
    connect(source,i,c.weight/totalA,0);
    const [l,a,b] = toLab(c);
    targets.forEach(([ll,aa,bb],j) => {
      const squared = (.75*(l-ll))**2 + (a-aa)**2 + (b-bb)**2;
      connect(i,supply.length+j,1,Math.sqrt(squared + .85*hueDifference(a,b,aa,bb)));
    });
  });
  demand.forEach((c,j) => connect(supply.length+j,sink,c.weight/totalB,0));

  let distance = 0;
  const epsilon = 1e-10;
  while (true) {
    const costs = Array(graph.length).fill(Infinity), previous = Array(graph.length);
    costs[source] = 0;
    // Bellman-Ford handles the negative costs of the reverse edges on this tiny graph.
    for (let pass=1; pass<graph.length; pass++) {
      let changed = false;
      for (let i=0; i<sink; i++) {
        if (costs[i] === Infinity) continue;
        for (const edge of graph[i]) {
          const next = costs[i] + edge.cost;
          if (edge.capacity <= epsilon || next >= costs[edge.to] - epsilon) continue;
          costs[edge.to] = next;
          previous[edge.to] = edge;
          changed = true;
        }
      }
      if (!changed) break;
    }
    if (!previous[sink]) return distance;
    let flow = 1;
    for (let i=sink; i!==source; i=previous[i].from) flow = Math.min(flow,previous[i].capacity);
    for (let i=sink; i!==source; i=previous[i].from) {
      previous[i].capacity -= flow;
      previous[i].reverse.capacity += flow;
    }
    distance += flow * costs[sink];
  }
}
if (typeof module !== 'undefined') module.exports = { sampleRGBA, dominantColors, colorProfile, paletteDistance, profileDistance, paletteProfile };

