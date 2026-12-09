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

async function getPoster(movie) {
  if (!movie.poster_path) throw new Error('缺少海报');
  const url = './image?path=' + encodeURIComponent(movie.poster_path);
  const response = await fetch(url, {signal: AbortSignal.timeout(16000)});
  if (!response.ok) throw new Error('海报暂不可用');
  return readImage(await response.blob(), image => {
    const palette = medianCut(samplePixels(image));
    if (!palette.length) throw new Error('缺少海报色卡');
    return { id: movie.id, title: movie.title, originalTitle: movie.originalTitle,
      year: movie.year, award: movie.award, awardUrl: movie.awardUrl, ceremony: movie.ceremony, poster_path: movie.poster_path,
      poster: thumbnail(image, 540), palette };
  });
}

async function prepareCatalog(update) {
  const library = new Map(films.map(movie => [movie.id, movie]));
  const stored = await recordStore.cached().catch(() => []);
  for (const movie of stored || []) {
    if (library.has(movie.id) && movie.poster?.startsWith('data:image/') && movie.palette?.length === 5) {
      const bundled = library.get(movie.id);
      library.set(movie.id, {...bundled, poster_path: movie.poster_path, poster: movie.poster,
        palette: filmDetails[movie.id]?.landscape?.palette || movie.palette});
    }
  }
  const publish = message => update({movies: [...library.values()], message});
  publish('TMDB 海报 · 本地片库');
  if (location.protocol === 'file:' || location.hostname.endsWith('.github.io')) return;

  try {
    const response = await fetch('./api/movies', {signal: AbortSignal.timeout(120000)});
    if (!response.ok) throw new Error('同步失败');
    const result = await response.json();
    if (result.source !== 'tmdb' || !Array.isArray(result.movies)) return;
    const pending = result.movies.filter(movie => movie.poster_path && library.has(movie.id));
    let synced = 0;
    async function worker() {
      while (pending.length) {
        const movie = pending.shift();
        const current = library.get(movie.id);
        if (movie.poster_path === current.poster_path) {
          library.set(movie.id, {...current, title: movie.title, year: movie.year});
          synced++;
          continue;
        }
        // Replace a poster and its palette together, only after decoding succeeds.
        try {
          const refreshed = await getPoster(movie);
          refreshed.palette = filmDetails[movie.id]?.landscape?.palette || refreshed.palette;
          library.set(movie.id, refreshed);
          synced++;
        } catch { /* The existing real poster remains available. */ }
      }
    }
    await Promise.all(Array.from({length: 4}, worker));
    publish(synced === library.size ? 'TMDB 海报 · 片库已同步' : 'TMDB 海报 · 部分影片使用本地版本');
    await recordStore.cache([...library.values()].filter(movie => movie.poster.startsWith('data:image/'))).catch(() => {});
  } catch {
    publish('TMDB 海报 · 使用本地片库');
  }
}

function closestFilms(palette, movies) {
  return movies.map(movie => ({movie, distance: paletteDistance(palette, movie.palette)}))
    .sort((a,b) => a.distance - b.distance || a.movie.id - b.movie.id).map(entry => entry.movie);
}
