function thumbnail(image, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.86);
}

async function readImage(blob, callback) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return callback(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const remoteVersions = new Map();
function dataURL(blob) {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>resolve(reader.result);
    reader.onerror = ()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function fingerprint(blob) {
  const digest = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
async function measureBlob(blob, source) {
  const {palette,profile} = await readImage(blob,img=>{
    const samples = samplePixels(img);
    return {palette:dominantColors(samples), profile:colorProfile(samples)};
  });
  if (palette.length !== 5) throw new Error('海报没有可见内容');
  return {poster:await dataURL(blob), source, version:await fingerprint(blob), palette, profile, paletteVersion:2};
}
async function getPoster(movie) {
  const res = await fetch('./image?path='+encodeURIComponent(movie.poster_path),{signal:AbortSignal.timeout(16000)});
  if (!res.ok) throw new Error('海报暂不可用');
  const asset = await measureBlob(await res.blob(),'https://image.tmdb.org/t/p/original'+movie.poster_path);
  const bundled = bundledVersions.get(movie.id)?.find(v=>v.version===asset.version);
  if (bundled) asset.palette = bundled.palette;
  return {...movie,...asset};
}
const cacheKey = movie => movie.id+'/'+movie.version;
async function loadCatalogCache() {
  const saved = await recordStore.cached().catch(()=>null);
  for (const movie of saved?.versions || []) {
    if (movie.paletteVersion===2 && movie.poster?.startsWith('data:image/') && movie.palette?.length===5)
      remoteVersions.set(cacheKey(movie),movie);
  }
  return saved?.defaults || {};
}
async function prepareCatalog(defaults,update) {
  const library = new Map(films.map(movie=>[movie.id,movie.wide ? movie : remoteVersions.get(movie.id+'/'+defaults[movie.id]) || movie]));
  const publish = message=>update({movies:[...library.values()],message});
  publish('电影海报 · 本地片库');
  if (location.protocol==='file:' || location.hostname.endsWith('.github.io')) return;
  try {
    const response = await fetch('./api/movies',{signal:AbortSignal.timeout(120000)});
    const result = await response.json();
    if (result.source!=='tmdb') return;
    const pending = result.movies.filter(m=>library.has(m.id) && m.poster_path);
    async function worker() {
      while (pending.length) {
        const movie = pending.shift();
        const bundled = films.find(f=>f.id===movie.id);
        if (bundled.wide || movie.poster_path===bundled.poster_path) {
          library.set(movie.id,{...bundled,title:movie.title});
          continue;
        }
        try {
          const current = await getPoster(movie);
          remoteVersions.set(cacheKey(current),current);
          library.set(movie.id,current);
        } catch { /* Keep the complete last available pair. */ }
      }
    }
    await Promise.all(Array.from({length:4},worker));
    await recordStore.cache({defaults:Object.fromEntries([...library].map(([id,m])=>[id,m.version])),versions:[...remoteVersions.values()]});
    publish('电影海报 · 片库已同步');
  } catch { publish('电影海报 · 使用本地片库'); }
}

// Concurrent consumers of the same file share one verified byte stream.
const posterFiles = new Map();
function verifiedBlob(asset) {
  const key = asset.version+'|'+asset.poster;
  if (!posterFiles.has(key)) {
    const pending = (async()=>{
      const response = await fetch(asset.poster,{signal:AbortSignal.timeout(20000)});
      if (!response.ok) throw new Error('海报暂不可用');
      const blob = await response.blob();
      if (await fingerprint(blob)!==asset.version) throw new Error('海报资源已更新');
      return blob;
    })().catch(error=>{posterFiles.delete(key); throw error;});
    posterFiles.set(key,pending);
  }
  return posterFiles.get(key);
}

async function preparedImage(asset) {
  const image = new Image();
  let url;
  try {
    if (location.protocol==='file:' && asset.poster.startsWith('./posters/')) {
      const known = films.some(f=>bundledVersions.get(f.id).some(v=>v.poster===asset.poster && v.version===asset.version));
      if (!known) throw new Error('原海报版本不可用');
      image.src = asset.poster;
    } else {
      url = URL.createObjectURL(await verifiedBlob(asset));
      image.src = url;
    }
    await image.decode();
    return image;
  } finally { if (url) URL.revokeObjectURL(url); }
}


async function snapshot(movie) {
  if (movie.poster.startsWith('data:')) {
    await verifiedBlob(movie);
    return movie;
  }
  if (location.protocol==='file:') {
    await preparedImage(movie);
    return movie;
  }
  const blob = await verifiedBlob(movie);
  return {...movie,poster:await dataURL(blob)};
}

async function repairMovie(movie,legacyCache) {
  const row = catalogRows.find(r=>String(r.id)===String(movie.id))
    || catalogRows.find(r=>r.originalTitle===movie.originalTitle && r.year===movie.year);
  if (row) movie = {...movie,id:row.id};
  const bundled = bundledVersions.get(row?.id)?.[0];
  if (!movie.poster && movie.poster_path && movie.poster_path!==row?.posterPath) {
    const cached = legacyCache.find(m=>m.id===movie.id && m.poster_path===movie.poster_path);
    if (cached?.poster?.startsWith('data:image/')) movie = {...movie,poster:cached.poster};
  }
  if (movie.poster?.startsWith('data:image/')) {
    try {
      const blob = await (await fetch(movie.poster)).blob();
      const asset = await measureBlob(blob,movie.source || (movie.poster_path ? 'https://image.tmdb.org/t/p/original'+movie.poster_path : '历史记录'));
      const known = row?.legacy?.fingerprint===asset.version && matchesLegacyPalette(row,movie);
      return {...movie,...asset,id:movie.id ?? 'archive-'+asset.version,paletteVersion:known ? 1 : 2,
        palette:known ? movie.palette : asset.palette};
    } catch { /* Report unavailable below. */ }
  } else if (row?.legacy && row.legacy.fingerprint===bundled.version && (
    movie.poster==='./posters/'+row.id+'.jpg' && (!movie.poster_path || movie.poster_path===row.posterPath)
    || !movie.poster && movie.poster_path===row.posterPath)) {
    const known = matchesLegacyPalette(row,movie);
    try {
      return await snapshot({...bundled,...movie,poster:bundled.poster,version:bundled.version,source:bundled.source,
        paletteVersion:known ? 1 : 2,palette:known ? movie.palette : bundled.palette});
    } catch { /* Keep the original result for a later recovery. */ }
  }
  // Older snapshots may identify a TMDB poster without embedding its bytes.
  if (!movie.poster && /^\/[\w-]+\.(jpg|png|webp)$/i.test(movie.poster_path)) {
    try {
      const source = 'https://image.tmdb.org/t/p/w500'+movie.poster_path;
      const response = await fetch(source,{signal:AbortSignal.timeout(8000)});
      if (response.ok) {
        const asset = await measureBlob(await response.blob(),source);
        return {...movie,...asset,id:movie.id ?? 'archive-'+asset.version};
      }
    } catch { /* The exact identified image is unavailable. */ }
  }
  return {...movie, poster:null, palette:[], unavailable:true};
}
function matchesLegacyPalette(row,movie) {
  return movie.palette?.length===5 && row.legacy.colors.every(([hex,weight],i)=>
    movie.palette[i].hex===hex && movie.palette[i].weight===weight);
}
async function repairRecord(record,legacyCache) {
  if (record.posterSchema===2) {
    if (!record.unavailableTitles?.length || !record.originalResult) return record;
    record = {...record,...record.originalResult,unavailableTitles:[]};
  }
  const winner = await repairMovie(record.winner,legacyCache);
  const previous = record.recommendations || [];
  let recommendations = await Promise.all(previous.map(m=>repairMovie(m,legacyCache)));
  const missingRecommendations = recommendations.filter(m=>m.unavailable).map(m=>m.title);
  const same = (a,b)=>a.palette?.length===b.palette.length && b.palette.every((c,i)=>
    c.hex===a.palette[i].hex && c.weight===a.palette[i].weight);
  const changed = !same(record.winner,winner) || recommendations.some((m,i)=>!same(previous[i],m));
  if (changed && !winner.unavailable) {
    const candidates = new Map(films.map(m=>[m.id,m]));
    for (const m of recommendations) candidates.set(m.id,m);
    const ranked = closestFilms(winner.palette,[...candidates.values()].filter(m=>!m.unavailable && m.id!==winner.id),winner.profile).slice(0,5);
    recommendations = await Promise.all(ranked.map(async m=>{
      try { return await snapshot(m); } catch { return {...m,poster:null,palette:[],unavailable:true}; }
    }));
  }
  const repaired = {...record,winner,recommendations,posterSchema:2};
  if (changed) {
    repaired.originalResult = {winner:record.winner,recommendations:previous};
    repaired.distance = winner.unavailable ? null : scorePoster(matchInput(record.palette,record.profile),winner).distance;
    repaired.unavailableTitles = [winner].filter(m=>m.unavailable).map(m=>m.title);
    repaired.unavailableTitles.push(...missingRecommendations);
  }
  await recordStore.put(repaired).catch(()=>{});
  return repaired;
}


function matchInput(palette, profile) {
  const photo = matchingColors(palette,profile || paletteProfile(palette));
  photo.features = photoFeatures(photo);
  return photo;
}

function scorePoster(photo, asset) {
  const poster = matchingColors(asset.palette,asset.profile || paletteProfile(asset.palette));
  const colors = paletteDistance(photo.colors,poster.colors);
  if (!Number.isFinite(colors)) return {distance:Infinity,limited:true};
  const {penalty,missingColor} = featureDeficit(photo.features,poster.tones);
  const distance = colors + profileDistance(photo.profile,poster.profile) + penalty;
  // Relative ranking always has a winner. Require absolute similarity too.
  return {distance,limited:distance >= 32 || !!missingColor,missingColor};
}

function compareMatches(a,b) {
  // Only show the fallback notice when no edition in the library qualifies.
  return Number(a.limited) - Number(b.limited) || a.distance - b.distance;
}

// Keep the library at one card per film. Only the ranking step expands poster versions.
function rankFilms(palette, movies, profile = paletteProfile(palette)) {
  if (!profile) return [];
  const photo = matchInput(palette,profile);
  const results = [];
  for (const movie of movies) {
    const wide = bundledVersions.get(movie.id)?.filter(asset => asset.wide);
    const candidates = wide?.length ? wide : [movie];
    let best;
    for (const asset of candidates) {
      const score = scorePoster(photo,asset);
      if (!best || compareMatches(score,best) < 0) best = {movie:{...movie,...asset},...score};
    }
    results.push(best);
  }
  return results.sort((a,b) => compareMatches(a,b) || a.movie.id - b.movie.id);
}

function closestFilms(palette, movies, profile) {
  return rankFilms(palette,movies,profile).map(entry => entry.movie);
}
