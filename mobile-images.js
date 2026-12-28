// Only public, versioned derivatives are stored here. Photos stay in the record store.
const phoneImages = (() => {
  const pending = new Map();
  const cacheName = 'cine-mobile-images-v2';
  let cache, throughput, samples = 0;

  function constrained() {
    const connection = navigator.connection;
    if (connection?.saveData) return true;
    if (samples >= 2) return throughput < 350000;
    return /[23]g/.test(connection?.effectiveType) || connection?.downlink < 3;
  }

  async function read(url, priority) {
    if (!cache && window.isSecureContext && 'caches' in window) {
      try { cache = caches.open(cacheName).catch(()=>null); } catch { cache = null; }
    }
    const storage = await cache;
    const hit = await storage?.match(url).catch(()=>null);
    if (hit) return hit.blob();

    const start = performance.now();
    const response = await fetch(url,{priority,signal:AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error('手机预览图暂不可用');
    const blob = await response.blob();
    const elapsed = performance.now() - start;
    // A fast local transfer must also override a stale browser network hint.
    // Cap single bursts so they do not mask subsequent congestion.
    if (blob.size > 4096) {
      const rate = Math.min(2000000,blob.size * 1000 / Math.max(1,elapsed));
      throughput = samples ? .65 * throughput + .35 * rate : rate;
      samples++;
    }
    if (storage && (blob.type.startsWith('image/') || blob.type.includes('json'))) {
      storage.put(url,new Response(blob)).catch(()=>{});
    }
    return blob;
  }

  function get(file, version, priority='high') {
    const url = './posters/mobile/'+file+'?v=2-'+version;
    if (!pending.has(url)) {
      pending.set(url,read(url,priority).finally(()=>pending.delete(url)));
    }
    return pending.get(url);
  }

  async function decode(blob) {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    try {
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }

  async function cover(id, version, high, width) {
    const hd = width * devicePixelRatio > 320 && !constrained();
    const blob = await get(id+(hd ? '.webp' : '.jpg'),version,high ? 'high' : 'low');
    // Looping rows clone loaded cards. A revoked Blob URL cannot be cloned.
    const image = new Image();
    image.src = await dataURL(blob);
    await image.decode();
    return image;
  }

  function gallery(id) {
    const versions = bundledVersions.get(Number(id));
    if (!versions) return Promise.resolve(null);
    const key = versions.map(asset=>asset.version.slice(0,12)).join('-');
    return get(id+'.json',key).then(blob=>blob.text()).then(JSON.parse).catch(()=>null);
  }

  async function match(movie) {
    const source = movie.poster.match(/^\.\/posters\/([a-z0-9-]+)\.jpg\?/);
    if (!source || !movie.wide || location.protocol==='file:') return preparedImage(movie);
    try {
      const blob = await get(source[1]+'.webp',movie.version);
      return await decode(blob);
    } catch { return preparedImage(movie); }
  }

  return {constrained,cover,gallery,match};
})();
