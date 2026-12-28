const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const MIME = {
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function loadLocalEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadLocalEnv();
const PORT = Number(process.env.PORT || 3000);

const films = require('./films.js');
let catalogueCache = null;
let catalogueCacheUntil = 0;
let syncInProgress;

async function getCatalogue() {
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  if (!token) return { source: 'bundled', movies: films };
  if (catalogueCache && Date.now() < catalogueCacheUntil) return catalogueCache;

  if (!syncInProgress) syncInProgress = refreshCatalogue(token).finally(() => { syncInProgress = null; });
  return syncInProgress;
}

async function refreshCatalogue(token) {
  async function readDetails(film) {
    const response = await fetch(`https://api.themoviedb.org/3/movie/${film.id}?language=zh-CN`, {
      headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`TMDB responded ${response.status} for movie ${film.id}`);
    const details = await response.json();
    return {
      ...film,
      title: details.title || film.title,
      originalTitle: details.original_title || film.originalTitle,
      year: film.year,
      overview: details.overview || '',
      poster_path: details.poster_path || null,
      tmdbUrl: `https://www.themoviedb.org/movie/${film.id}`,
    };
  }
  const pending = [...films];
  const enriched = [];
  let failures = 0;
  async function worker() {
    while (pending.length && failures < 5) {
      const film = pending.shift();
      try {
        enriched.push(await readDetails(film));
        failures = 0;
      } catch { failures++; }
    }
  }
  await Promise.all(Array.from({length: 4}, worker));
  if (!enriched.length) {
    catalogueCache = { source: 'bundled', movies: films };
    catalogueCacheUntil = Date.now() + 60000;
    return catalogueCache;
  }
  catalogueCache = { source: 'tmdb', movies: enriched, total: films.length };
  const cacheMinutes = enriched.length === films.length ? 1440 : 5;
  catalogueCacheUntil = Date.now() + cacheMinutes * 60000;
  return catalogueCache;
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function proxyPoster(url, response) {
  const posterPath = url.searchParams.get('path') || '';
  if (!/^\/[A-Za-z0-9/_-]+\.(?:jpg|jpeg|png|webp)$/i.test(posterPath)) {
    response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Invalid poster path');
    return;
  }
  try {
    const image = await fetch(`https://image.tmdb.org/t/p/w500${posterPath}`, { signal: AbortSignal.timeout(12000) });
    if (!image.ok) {
      response.writeHead(image.status);
      response.end();
      return;
    }
    response.writeHead(200, {
      'content-type': image.headers.get('content-type') || 'image/jpeg',
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    });
    response.end(Buffer.from(await image.arrayBuffer()));
  } catch {
    response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Could not load poster');
  }
}

const publicFiles = new Set(['/index.html', '/styles.css', '/app.js', '/photo-water.js', '/poster-gallery.js', '/rating-data.js', '/palette.js', '/catalog.js', '/film-data.js', '/films.js', '/records.js', '/posters/tmdb.svg']);
for (const {year} of films) {
  const name = year >= 2000 ? 'previews' : 'previews-'+Math.floor(year/10)*10;
  publicFiles.add('/posters/mobile/'+name+'.css');
}
publicFiles.add('/mobile-wall.js');
publicFiles.add('/mobile-images.js');
publicFiles.add('/fonts/hy-lingxin-brand.woff2');
for (const name of ['gsap.min.js','Flip.min.js','lenis.min.js','three.min.js','vanta.fog.min.js',
  'OrbitControls.js','GLTFLoader.js','screen.glb','poster-particles.js']) {
  publicFiles.add('/motion-vendor/' + name);
}
function serveStatic(url, response) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch { response.writeHead(400); response.end(); return; }
  if (pathname === '/') pathname = '/index.html';
  const phoneAsset = /^\/posters\/mobile\/[1-9][0-9]*(?:-[a-z0-9-]+)?\.(?:webp|json)$/.test(pathname);
  if (!phoneAsset && !publicFiles.has(pathname) && !/^\/posters\/(?:landscape\/|mobile\/)?[1-9][0-9]*(?:-[a-z0-9-]+)?\.jpg$/.test(pathname)) { response.writeHead(404); response.end(); return; }
  const target = path.resolve(ROOT, `.${pathname}`);
  if (!target.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }
  response.writeHead(200, { 'content-type': MIME[path.extname(target)] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(response);
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return;
  }
  if (url.pathname === '/api/movies') {
    try { sendJson(response, 200, await getCatalogue()); }
    catch (error) { sendJson(response, 502, { error: 'TMDB catalog is unavailable', detail: error.message }); }
    return;
  }
  if (url.pathname === '/image') { await proxyPoster(url, response); return; }
  serveStatic(url, response);
});

server.listen(PORT, process.env.PREVIEW_HOST || undefined, () => console.log(`同色银幕已启动：http://localhost:${PORT}`));
