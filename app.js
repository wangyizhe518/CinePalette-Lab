const $ = selector => document.querySelector(selector);
const escapeText = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[char]);
const decadeOf = year => Math.floor(year / 10) * 10;
const lastYear = Math.max(2026, ...films.map(movie => movie.year));
const decadeLabel = start => start + ' — ' + Math.min(start + 9, lastYear);
const dateLabel = new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'long', day:'numeric'});
const timeLabel = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
const searchName = value => String(value || '').normalize('NFKC').toLocaleLowerCase().trim();
const lab = $('#lab-template').content.firstElementChild.cloneNode(true);
$('#home-slot').append(lab);

let catalog = { movies: films, message: 'TMDB 海报 · 本地片库' };
let records = [];
let activeRecord = null;
let draft = null;
let mode = 'home';
let generation = 0;
let busy = '';
let renderedDraft;
let importing = false;
let galleryYear = 'all';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const easeOut = 'cubic-bezier(.23,1,.32,1)';

// Analytic critically damped spring. Position and velocity survive a change of target.
function spring(paint, settled = () => {}) {
  let x = 0, velocity = 0, frame, last, target;
  function tick(now) {
    const dt = Math.max(0, (now-last)/1000);
    last = now;
    const decay = Math.exp(-25*dt);
    const slope = velocity + 25*(x-target);
    x = target + (x-target + slope*dt)*decay;
    velocity = (velocity-25*slope*dt)*decay;
    if (reduceMotion.matches || (Math.abs(x-target)<.45 && Math.abs(velocity)<8)) {
      velocity = 0;
      paint(x = target);
      settled(target);
    } else {
      paint(x);
      frame = requestAnimationFrame(tick);
    }
  }
  return {
    get value() { return x; },
    hold(value = x) {
      cancelAnimationFrame(frame);
      velocity = 0;
      paint(x = value);
    },
    to(value, speed = velocity) {
      cancelAnimationFrame(frame);
      target = value;
      velocity = speed;
      last = performance.now();
      tick(last);
    }
  };
}

function trackDrag(node, begin, move, release) {
  let drag;
  node.addEventListener('dragstart', e => e.preventDefault());
  node.onpointerdown = e => {
    if (drag || !e.isPrimary || e.button || e.target.closest('button') || !begin(e)) return;
    node.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId, start:e.clientX, top:e.clientY, last:e.clientX, time:e.timeStamp, speed:0};
  };
  node.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dt = e.timeStamp-drag.time;
    if (dt > 0) {
      const speed = (e.clientX-drag.last)/dt;
      drag.speed = dt>60 ? speed : .4*drag.speed + .6*speed;
    }
    drag.time = e.timeStamp;
    drag.last = e.clientX;
    move(e.clientX-drag.start, e.clientY-drag.top);
  };
  node.onlostpointercapture = node.onpointerup = node.onpointercancel = e => {
    if (drag?.id !== e.pointerId) return;
    const speed = e.timeStamp-drag.time > 80 ? 0 : Math.max(-2,Math.min(2,drag.speed));
    drag = null;
    release(speed, e.type !== 'pointerup');
  };
}

function enableTilt(link) {
  if (!link) return;
  let startX, startY, width, height, touch, dragged = false;
  function paint() {
    link.style.transform = yaw.value || pitch.value
      ? 'perspective('+Math.max(420,width*1.6)+'px) rotateY('+yaw.value+'deg) rotateX('+pitch.value+'deg)' : '';
  }
  const yaw = spring(paint);
  const pitch = spring(paint);
  trackDrag(link, e => {
    dragged = false;
    if (!link.dataset.ready || reduceMotion.matches) return false;
    touch = e.pointerType === 'touch';
    width = link.offsetWidth;
    height = link.offsetHeight;
    startX = yaw.value;
    startY = pitch.value;
    yaw.hold();
    pitch.hold();
    return true;
  }, (dx,dy) => {
    if (!dragged) {
      if (Math.hypot(dx,dy) < (touch ? 8 : 5)) return;
      if (touch && Math.abs(dy) > Math.abs(dx)) return;
      dragged = true;
      link.classList.add('tilting');
    }
    yaw.hold(Math.max(-16,Math.min(16,startX+dx*48/width)));
    pitch.hold(Math.max(-10,Math.min(10,startY-dy*32/height)));
  }, (speed,cancelled) => {
    link.classList.remove('tilting');
    yaw.to(0, cancelled || !dragged ? 0 : speed*12000/width);
    pitch.to(0);
  });
  link.addEventListener('click', e => {
    if (dragged && e.detail) {
      e.preventDefault();
      e.stopPropagation();
    }
    dragged = false;
  });
}

function swatches(palette, withLabels = false) {
  if (!palette?.length) return '<span class="missing-colors">无法恢复原海报色卡</span>';
  const chips = palette.map(color => {
    const hex = /^#[a-f\d]{6}$/i.test(color.hex) ? color.hex.toUpperCase() : '#EEEEEE';
    const pct = Math.round(color.weight * 100) + '%';
    return withLabels
      ? '<button type="button" class="sample" data-hex="'+hex+'" aria-label="复制 '+hex+'，占比 '+pct+'"><i style="background:'+hex+'"></i><b>'+hex+'</b><small>'+pct+'</small></button>'
      : '<i title="'+hex+' · '+pct+'" style="background:'+hex+'"></i>';
  });
  return '<div class="'+(withLabels ? 'samples' : 'strip')+'" role="group" aria-label="五色色卡">'+chips.join('')+'</div>';
}

let copyRequest = 0;
let copyTimer;
function resetCopy() {
  copyRequest++;
  clearTimeout(copyTimer);
  document.querySelector('.sample.copied')?.classList.remove('copied');
  const feedback = document.querySelector('.feedback[data-original]');
  if (feedback) {
    feedback.textContent = feedback.dataset.original;
    delete feedback.dataset.original;
  }
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-hex]');
  if (!button) return;
  resetCopy();
  const request = copyRequest;
  const feedback = button.closest('.analyzer, .comparison, #film-content').querySelector('.feedback');
  const hex = button.dataset.hex;
  feedback.dataset.original = feedback.textContent;
  try {
    await navigator.clipboard.writeText(hex);
    if (request !== copyRequest || !button.isConnected) return;
    button.classList.add('copied');
    feedback.textContent = '已复制 ' + hex;
    copyTimer = setTimeout(resetCopy, 1800);
  } catch {
    if (request !== copyRequest || !button.isConnected) return;
    const value = document.createElement('code');
    value.textContent = hex;
    feedback.replaceChildren('请手动复制 ', value);
    const range = document.createRange();
    range.selectNodeContents(value);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  }
});

function poster(movie, lazy = false) {
  return '<img class="poster-image" '+(lazy ? 'loading="lazy" ' : '')+'alt="'+escapeText(movie.title)+' 海报" data-version="'+escapeText(movie.version)+'" data-src="'+escapeText(movie.poster)+'">';
}

const cardObserver = new IntersectionObserver(entries=>{
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    cardObserver.unobserve(entry.target);
    loadCard(entry.target);
  }
},{rootMargin:'300px'});

async function loadCard(placeholder, record) {
  const link = placeholder.parentElement;
  if (!link) return;
  try {
    const img = await preparedImage({version:placeholder.dataset.version,poster:placeholder.dataset.src});
    img.alt = placeholder.alt;
    img.className = 'poster-image';
    placeholder.replaceWith(img);
    link.dataset.ready = 'true';
    if (record) archiveRecommendation(record, placeholder.dataset.version);
  } catch {
    if (!link.isConnected) return;
    link.textContent = '加载失败，点击重试';
    link.setAttribute('aria-label', '重新加载' + placeholder.alt);
    link.onclick = event=>{
      event.preventDefault();
      event.stopPropagation();
      link.onclick = null;
      link.setAttribute('aria-label', '查看' + placeholder.alt + '详情');
      link.replaceChildren(placeholder);
      loadCard(placeholder, record);
    };
  }
}
function prepareCards(container) {
  for (const img of container.querySelectorAll('img[data-src]')) {
    cardObserver.observe(img);
  }
}


function filmHash(movie, recordId) {
  return '#film/'+encodeURIComponent(movie.id)+'/'+encodeURIComponent(movie.version)
    +(recordId ? '?record='+encodeURIComponent(recordId) : '');
}

function posterLink(movie, className, lazy = false, recordId, artwork = movie) {
  if (movie.unavailable || !movie.poster) return '<span class="'+className+'">无法恢复原海报</span>';
  const href = filmHash(movie,recordId);
  return '<a class="'+className+'" href="'+href+'" data-film aria-label="查看《'+escapeText(movie.title)+'》海报详情">'+poster(artwork, lazy)+'</a>';
}

function filmCard(movie,recordId) {
  const portrait = !recordId && bundledVersions.get(movie.id)?.[0];
  const artwork = portrait ? {...portrait,title:movie.title} : movie;
  return '<article class="film" data-id="'+escapeText(movie.id)+'">'+posterLink(movie, 'poster', true,recordId,artwork)+'<div class="film-title"><h4>'+escapeText(movie.title)+'</h4><time>'+movie.year+'</time></div>'+swatches(artwork.palette)+'</article>';
}

function groupedGrid(list) {
  const groups = new Map();
  for (const movie of list) {
    const decade = decadeOf(movie.year);
    if (!groups.has(decade)) groups.set(decade, []);
    groups.get(decade).push(movie);
  }
  return [...groups.keys()].sort((a,b) => b-a).map(start => {
    const group = groups.get(start);
    return '<section class="decade"><div class="decade-head"><h3>'+decadeLabel(start)+'</h3><span>'+group.length+' 部</span></div><div class="film-grid">'+group.map(movie => filmCard(movie)).join('')+'</div></section>';
  }).join('');
}

function drawLibrary(reflow = false) {
  const library = $('#library');
  const old = new Map();
  if (reflow) for (const card of library.querySelectorAll('.film')) {
    old.set(card.dataset.id, {card, rect:card.getBoundingClientRect()});
  }
  const focusedFilm = document.activeElement.closest('#library a[data-film]')?.hash;
  const list = catalog.movies.filter(movie => galleryYear === 'all' || decadeOf(movie.year) === Number(galleryYear));
  $('#library-note').textContent = '奥斯卡最佳影片 · '+list.length+' 部';
  for (const img of library.querySelectorAll('img[data-src]')) cardObserver.unobserve(img);
  library.innerHTML = groupedGrid([...list].sort((a,b) => b.year-a.year || b.id-a.id))
    || '<p class="empty">'+(catalog.movies.length ? '这个年代暂未收录影片，可以切换到其他年代。' : '正在准备电影海报…')+'</p>';
  if (reflow) {
    for (const placeholder of library.querySelectorAll('.film')) {
      const previous = old.get(placeholder.dataset.id);
      if (!previous) continue;
      previous.card.getAnimations().forEach(a => a.cancel());
      placeholder.replaceWith(previous.card);
    }
    if (!reduceMotion.matches) for (const card of library.querySelectorAll('.film')) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) continue;
      const before = old.get(card.dataset.id)?.rect;
      const dy = before ? before.top-rect.top : 0;
      if (before && !dy && before.left === rect.left) continue;
      const from = before && Math.abs(dy)<innerHeight
        ? {transform:'translate('+(before.left-rect.left)+'px,'+dy+'px)'}
        : {opacity:0,transform:'translateY(10px)'};
      card.animate([from,{opacity:1,transform:'none'}],{duration:260,easing:easeOut});
    }
  }
  prepareCards(library);
  if (focusedFilm) $('#library a[href="'+CSS.escape(focusedFilm)+'"]')?.focus({preventScroll:true});
}

function updateForm(message = '') {
  const ready = Boolean(draft);
  if (renderedDraft !== draft) {
    resetCopy();
    renderedDraft = draft;
    $('#drop-empty').hidden = ready;
    $('#preview').hidden = !ready;
    if (ready) $('#preview').src = draft.photo;
    else $('#preview').removeAttribute('src');
    $('#drop').classList.toggle('filled', ready);
    $('#pick').textContent = ready ? '更换照片' : '选择照片';
    $('#pick').className = ready ? 'secondary' : 'primary';
    $('#input-palette').innerHTML = ready ? swatches(draft.palette, true)
      : '<div class="blank-swatches" aria-label="等待照片"><i></i><i></i><i></i><i></i><i></i></div>';
    $('#input-status').textContent = ready ? '点击色块复制 HEX 色值' : '选取照片后，在这里查看色值与占比';
  }
  $('#photo-status').classList.toggle('error', Boolean(message));
  $('#photo-status').textContent = message || (importing ? '正在提取主色…' : '照片仅在浏览器内取色');
  $('#pick').disabled = Boolean(busy);
  $('#match').textContent = busy || (mode === 'rematch' ? '确认匹配' : '开始匹配');
  $('#match').disabled = !ready || !catalog.movies.length || Boolean(busy) || importing;
}

function placeLab(nextMode) {
  generation++;
  busy = '';
  importing = false;
  mode = nextMode;
  draft = null;
  const rematch = mode === 'rematch';
  lab.hidden = mode === 'closed';
  $('#rematch-slot').hidden = !rematch;
  (rematch ? $('#rematch-slot') : $('#home-slot')).append(lab);
  $('#cancel').hidden = !rematch;
  $('#lab-title').textContent = rematch ? '重新匹配' : '照片实验室';
  $('#palette-heading').textContent = rematch ? '新照片五色' : '照片五色';
  $('#lab-help').textContent = rematch ? '选择新照片，确认后将生成一条新的匹配记录。' : '从一张照片的五种颜色，找到配色相近的电影海报。';
  updateForm();
}

async function importPhoto(file) {
  if (!file || busy) return;
  const task = ++generation;
  importing = true;
  updateForm();
  let error = '';
  try {
    const photo = await readImage(file, image => {
      const palette = dominantColors(samplePixels(image));
      if (!palette.length) throw new Error('blank');
      return {photo: thumbnail(image, 600), palette};
    });
    if (task === generation) draft = photo;
  } catch { error = draft ? '新照片无法读取，仍可用上一张匹配。' : '无法读取图片，请选择有效的 JPG、PNG 或 WebP。'; }
  if (task === generation) {
    importing = false;
    updateForm(error);
  }
}

function drawResult(record) {
  const movie = record.winner;
  $('#save-status').textContent = record.sessionOnly ? '浏览器存储不可用，本次记录仅在当前页面保留。' : '';
  const posterClass = movie.wide ? 'hero-poster' : 'hero-poster portrait';
  $('#result-summary').innerHTML = '<div class="'+posterClass+'">'+posterLink(movie, 'poster',false,record.id)+'</div>'
    + '<div class="result-body"><p class="result-label">'+(record.demo ? '演示匹配结果' : '与你的照片配色最接近的电影')+'</p><h1 tabindex="-1" id="result-name">'+escapeText(movie.title)+'</h1>'
    + '<p class="result-meta">'+movie.year+' <span>·</span> <a target="_blank" rel="noreferrer" href="'+escapeText(movie.awardUrl || 'https://www.oscars.org/oscars/ceremonies/'+movie.ceremony)+'">'+escapeText(movie.award)+' ↗</a></p>'
    + '<div class="comparison"><h3><img class="result-photo" src="'+escapeText(record.photo)+'" alt="匹配照片缩略图">照片五色</h3>'+swatches(record.palette,true)
    + '<h3>海报五色</h3>'+swatches(movie.palette,true)
    + '<p class="feedback" role="status">点击色块复制 HEX 色值</p></div>'
    + '<div class="result-actions"><button id="rematch" class="secondary" aria-controls="rematch-slot" aria-expanded="false">重新匹配</button>'
    + '<button id="download-poster" class="primary">下载海报</button></div><p class="download-status" role="status"></p></div>';
  const download = $('#download-poster');
  download.disabled = movie.unavailable || !movie.poster;
  download.onclick = async () => {
    download.disabled = true;
    const status = download.parentElement.nextElementSibling;
    status.textContent = '';
    let objectURL;
    try {
      let href = movie.poster;
      let extension = 'jpg';
      if (location.protocol !== 'file:' || !href.startsWith('./posters/')) {
        const blob = await verifiedBlob(movie);
        extension = ({'image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif'})[blob.type] || 'jpg';
        objectURL = URL.createObjectURL(blob);
        href = objectURL;
      }
      if (!download.isConnected || activeRecord !== record || $('#result-view').hidden) return;
      const link = document.createElement('a');
      link.href = href;
      link.download = movie.title.replace(/[<>:"/\\|?*]/g, '_')+'-'+movie.year+'-海报.'+extension;
      download.after(link);
      link.click();
      link.remove();
    } catch {
      status.textContent = '海报下载失败，请重试。';
    } finally {
      if (objectURL) setTimeout(() => URL.revokeObjectURL(objectURL), 60000);
      download.disabled = false;
    }
  };
  $('#recommendations').innerHTML = record.recommendations.length
    ? '<div class="film-grid">'+record.recommendations.map(item => filmCard(item,record.id)).join('')+'</div>'
    : '<p class="empty">当前片库暂无其他可推荐的海报。</p>';
  if (record.unavailableTitles?.length) {
    const note = document.createElement('p');
    note.textContent = '无法恢复原海报或色卡：'+record.unavailableTitles.join('、');
    $('#recommendations').append(note);
  }
  enableTilt($('.hero-poster a'));
  prepareCards($('#result-summary'));
  // Each recommendation can be displayed, archived and retried independently.
  $('#recommendations').querySelectorAll('img[data-src]').forEach(img => loadCard(img, record));
  $('#rematch').onclick = () => {
    if (mode === 'rematch') { cancelRematch(); return; }
    placeLab('rematch');
    $('#rematch').setAttribute('aria-expanded','true');
    $('#pick').focus();
  };
}

function cancelRematch() {
  placeLab('closed');
  $('#rematch').setAttribute('aria-expanded','false');
  $('#rematch').focus();
}

function ratingRows(movie) {
  const platforms = [
    ['douban','豆瓣','https://movie.douban.com/subject/'],
    ['maoyan','猫眼','https://m.maoyan.com/asgard/movie/'],
    ['imdb','IMDb','https://www.imdb.com/title/'],
    ['tmdb','TMDB','https://www.themoviedb.org/movie/']
  ];
  return platforms.map(([key,name,base])=>{
    const entry = filmRatings[movie.id]?.[key];
    const score = Number.isFinite(entry?.score) ? entry.score.toFixed(1)+' / 10'
      : entry?.score===null ? '平台暂无评分' : '评分待核实';
    const label = '<b>'+name+'</b><span>'+score+(entry ? ' ↗' : '')+'</span>';
    if (!entry) return '<li><div>'+label+'</div></li>';
    const url = base+encodeURIComponent(entry.id)+(['imdb','douban'].includes(key) ? '/' : '');
    const checked = entry.checked ? '<small>采集于 '+escapeText(entry.checked)+'</small>' : '';
    return '<li><a href="'+url+'" target="_blank" rel="noopener noreferrer" aria-label="'
      +escapeText('在'+name+'查看《'+movie.title+'》，'+score)+'">'+label+checked+'</a></li>';
  }).join('');
}

// Keep the same CIELAB conversion and unrounded cluster weights as the matcher.
function posterPoints(palette) {
  return palette.filter(({hex, weight}) => /^#[0-9a-f]{6}$/i.test(hex) && weight > 0).map(({hex, weight}) => {
    const [lightness, a, b] = rgbToLab(parseHex(hex));
    return {hex, weight, lightness, chroma: Math.hypot(a, b)};
  });
}

// Only move the annotations. The centers always stay at their measured coordinates.
function placeColorLabels(points, width, height) {
  const labels = [];
  const halfWidth = 31;
  const halfHeight = 17;
  for (const point of points) {
    let best;
    for (let y = 22; y <= height - 48; y += 8) {
      for (let x = 32 + halfWidth; x <= width - halfWidth - 4; x += 8) {
        if (labels.some(label => Math.abs(label.x-x) < 2*halfWidth + 4 &&
          Math.abs(label.y-y) < 2*halfHeight + 4)) continue;
        const dx = Math.max(0, Math.abs(point.x-x) - halfWidth);
        const dy = Math.max(0, Math.abs(point.y-y) - halfHeight);
        const gap = Math.hypot(dx, dy) - point.radius;
        let cost = Math.abs(gap - 19) + Math.hypot(point.x-x, point.y-y) * .2;
        if (gap < 12) cost += (12-gap) * 5;
        if (best && cost >= best.cost) continue;
        for (const other of points) {
          const edgeX = Math.max(0, Math.abs(other.x-x) - halfWidth);
          const edgeY = Math.max(0, Math.abs(other.y-y) - halfHeight);
          const overlap = other.radius + 5 - Math.hypot(edgeX, edgeY);
          if (overlap > 0) cost += overlap * 20;
        }
        if (!best || cost < best.cost) best = {x, y, cost};
      }
    }
    labels.push(best);
  }
  return labels;
}

function createPosterPlot(figure, editions) {
  const svg = figure.querySelector('svg');
  const readout = figure.querySelector('output');
  const palettes = new Map(editions.map(asset => [asset.version, posterPoints(asset.palette)]));
  // A single range for all versions of this film keeps the scale stable on a switch.
  const maxChroma = Math.max(...Array.from(palettes.values()).flat().map(p => p.chroma));
  const tick = Math.max(1, Math.ceil(maxChroma / 4));
  let selected;
  let points = [];
  let pending = [];
  const visibility = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.intersectionRatio >= .8)) {
      for (const animation of pending) animation.play();
      pending = [];
      visibility.disconnect();
    }
  }, {threshold: .8});

  function inspect(index) {
    const point = points[index];
    for (const item of svg.querySelectorAll('[data-point]')) {
      item.classList.toggle('inspected', Number(item.dataset.point) === index);
    }
    readout.textContent = point
      ? point.hex+'　L* '+point.lightness.toFixed(2)+'　C*ab '+point.chroma.toFixed(2)+'　'+(point.weight*100).toFixed(2)+'%'
      : 'CIELAB · D65　气泡面积表示颜色占比';
  }
  function inspectTarget(event) {
    const item = event.target.closest('[data-point]');
    if (item) inspect(Number(item.dataset.point));
  }
  svg.addEventListener('pointerover', inspectTarget);
  svg.addEventListener('click', inspectTarget);
  svg.addEventListener('focusin', inspectTarget);
  svg.addEventListener('focusout', () => inspect(-1));
  svg.addEventListener('pointerleave', () => {
    if (!svg.contains(document.activeElement)) inspect(-1);
  });

  function render(animate) {
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    if (!selected || width < 200 || !height) return;
    const radius = Math.min(46, width * .09);
    const left = 30 + radius;
    const right = width - radius - 6;
    const top = radius + 6;
    const bottom = height - radius - 32;
    const x = value => left + (right-left) * value / 100;
    const y = value => bottom - (bottom-top) * value / (4*tick);
    // When a second switch interrupts the first, start from the visible circles.
    const rect = svg.getBoundingClientRect();
    const previous = animate ? Array.from(svg.querySelectorAll('circle'), circle => {
      const bounds = circle.getBoundingClientRect();
      return {
        x:bounds.left - rect.left + bounds.width/2,
        y:bounds.top - rect.top + bounds.height/2,
        radius:bounds.width/2, hex:getComputedStyle(circle).fill
      };
    }) : [];
    points = selected.map(point => ({
      ...point, x:x(point.lightness), y:y(point.chroma), radius:radius*Math.sqrt(point.weight)
    }));
    const labels = placeColorLabels(points, width, height);
    const grid = [];
    for (let i = 0; i <= 4; i++) {
      const px = x(i*25);
      const py = y(i*tick);
      grid.push(`<path d="M${px} ${top}V${bottom} M${left} ${py}H${right}"/>
        <text x="${px}" y="${height-10}" text-anchor="middle">${i*25}</text>
        <text x="21" y="${py+4}" text-anchor="end">${i*tick}</text>`);
    }
    const bubbles = points.map((point, index) =>
      `<circle data-point="${index}" cx="${point.x}" cy="${point.y}" r="${point.radius}" fill="${point.hex}"/>`);
    const annotations = points.map((point, index) => {
      const label = labels[index];
      const dx = label.x-point.x;
      const dy = label.y-point.y;
      const start = point.radius / Math.hypot(dx,dy);
      const end = 1 - Math.min(31/Math.abs(dx), 17/Math.abs(dy));
      const description = point.hex+'，占比 '+(point.weight*100).toFixed(2)+'%，明度 '+point.lightness.toFixed(2)+'，彩度 '+point.chroma.toFixed(2);
      return `<g class="plot-label" data-point="${index}" tabindex="0" role="img" aria-label="${description}">
        <path d="M${point.x+dx*start} ${point.y+dy*start} L${point.x+dx*end} ${point.y+dy*end}"/>
        <rect x="${label.x-31}" y="${label.y-17}" width="62" height="34" rx="5"/>
        <text x="${label.x}" y="${label.y-3}">${point.hex}</text>
        <text x="${label.x}" y="${label.y+12}">${(point.weight*100).toFixed(1)}%</text>
      </g>`;
    });
    visibility.disconnect();
    pending = [];
    svg.innerHTML = `<g class="plot-grid" aria-hidden="true">${grid.join('')}</g>
      <g class="plot-bubbles" aria-hidden="true">${bubbles.join('')}</g>
      <g class="plot-annotations">${annotations.join('')}</g>`;
    inspect(-1);
    if (!animate || !previous.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animations = Array.from(svg.querySelectorAll('circle'), (circle, index) => {
      const point = points[index];
      const from = previous[index] || point;
      return circle.animate([
        {transform:`translate(${from.x-point.x}px,${from.y-point.y}px) scale(${from.radius/point.radius})`, fill:from.hex},
        {transform:'none', fill:point.hex}
      ], {duration:420, easing:'cubic-bezier(.23,1,.32,1)'});
    });
    animations.push(svg.querySelector('.plot-annotations').animate([{opacity:0},{opacity:1}],
      {delay:210,duration:180,fill:'backwards'}));
    // The poster arrows can be a full screen above this chart.
    const visibleHeight = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
    if (innerHeight >= height && visibleHeight < height * .8) {
      pending = animations;
      for (const animation of pending) animation.pause();
      visibility.observe(svg);
    }
  }
  const resize = new ResizeObserver(() => {
    if (!svg.isConnected) {
      resize.disconnect();
      visibility.disconnect();
    } else if (svg.clientWidth) render(false);
  });
  resize.observe(svg);
  return key => {
    selected = palettes.get(key);
    render(true);
  };
}

function drawFilm() {
  const [path,query] = location.hash.split('?');
  const [,id,version] = path.split('/');
  const recordId = new URLSearchParams(query).get('record');
  const record = records.find(r=>r.id===recordId);
  const snapshots = record ? [record.winner,...record.recommendations] : [];
  const movie = films.find(f=>String(f.id)===id) || snapshots.find(f=>String(f.id)===id);
  const versions = new Map();
  if (movie) {
    for (const asset of bundledVersions.get(movie.id) || []) versions.set(asset.version,asset);
    for (const asset of remoteVersions.values()) if (asset.id===movie.id) versions.set(asset.version,asset);
    for (const asset of snapshots) if (asset.id===movie.id && asset.poster) versions.set(asset.version,asset);
  }
  const back = $('#film-back');
  back.href = history.state?.fromHash || '#home';
  back.textContent = '← 返回'+(history.state?.fromLabel || '电影库');
  const title = movie?.title || '未找到这部影片';
  document.title = title+' · 电影海报详情';
  const content = $('#film-content');
  const data = filmDetails[movie?.id] || {};
  const sources = $('#film-sources');
  sources.hidden = !movie;
  sources.replaceChildren();
  if (movie) {
    const links = [{label:'片目与海报 · TMDB', url:'https://www.themoviedb.org/movie/'+movie.id},
      ...(data.sources || [])];
    sources.innerHTML = '<h2>资料来源</h2>'+links.map(s=>'<a target="_blank" rel="noreferrer" href="'+escapeText(s.url)+'">'+escapeText(s.label)+' ↗</a>').join('');
  }
  const heading = '<h1 id="film-name" tabindex="-1">'+escapeText(title)+'</h1>';
  if (!movie) { content.innerHTML = heading; return; }
  const date = data.releaseDate?.split('-');
  const release = date ? date[0]+'年'+Number(date[1])+'月'+Number(date[2])+'日' : movie.year+'年';
  const scores = ratingRows(movie);
  content.innerHTML = '<div class="film-frame"><div class="film-image"></div>'
    + '<button type="button" class="poster-prev" aria-label="查看上一张海报" hidden>‹</button>'
    + '<button type="button" class="poster-next" aria-label="查看下一张海报" hidden>›</button></div>'
    + '<div class="film-colors" aria-label="海报五色色卡"></div>'
    + '<div class="film-tools"><p class="feedback" role="status"></p><div class="poster-status" role="status"></div></div>'
    + '<div class="film-info">'+heading+'<p>'+escapeText(movie.originalTitle)+'</p><p>上映时间　'+escapeText(release)+(data.releaseRegion?'（'+escapeText(data.releaseRegion)+'）':'')+'</p></div>'
    + '<div class="film-analysis"><section class="film-copy"><h2>平台评分</h2><ul class="rating-list">'+scores+'</ul></section>'
    + '<figure class="poster-plot"><figcaption>海报配色分布</figcaption>'
    + '<div class="plot-switch" hidden><button type="button" aria-label="对比上一张海报的配色">‹</button>'
    + '<span aria-live="polite"></span><button type="button" aria-label="对比下一张海报的配色">›</button></div>'
    + '<div class="plot-axis"><span>彩度 C*<sub>ab</sub> ↑</span><span>明度 L* →</span></div>'
    + '<svg role="group" aria-label="横轴为明度，纵轴为彩度，气泡面积与颜色占比成正比"></svg>'
    + '<output></output><div class="plot-status" role="status" hidden></div></figure>'
    + '<section class="film-copy synopsis"><h2>剧情简介</h2><p>'+escapeText(data.synopsis || '暂无剧情简介')+'</p></section></div>';
  const slot = content.querySelector('.film-image');
  const prev = content.querySelector('.poster-prev');
  const next = content.querySelector('.poster-next');
  const status = content.querySelector('.poster-status');
  const band = content.querySelector('.film-colors');
  const wide = [...versions.values()].filter(asset=>asset.wide).map(asset=>asset.version);
  const order = wide.length ? [...wide] : [...versions.keys()];
  if (version && versions.has(version) && !order.includes(version)) order.unshift(version);
  const plot = content.querySelector('.poster-plot');
  const plotSwitch = plot.querySelector('.plot-switch');
  const plotStatus = plot.querySelector('.plot-status');
  const updatePlot = createPosterPlot(plot, order.map(key => versions.get(key)));
  // The tallest horizontal edition sets the frame height for the whole gallery.
  const frameRatio = Math.min(16/9,...wide.map(key=>{
    const asset = versions.get(key);
    return asset.width / asset.height;
  }));
  const frame = slot.parentElement;
  frame.style.aspectRatio = frameRatio;
  const initial = versions.get(version || order[0]);
  if (initial) slot.dataset.ratio = initial.width/initial.height;
  let shown;
  let revision = 0;
  let requested;
  let dragStart, dragging = false;
  const slide = spring(x => slot.style.transform = x ? 'translateX('+x+'px)' : '');
  if (order.length > 1) {
    frame.classList.add('swipeable');
    trackDrag(frame, () => {
      if (!shown) return false;
      dragging = true;
      dragStart = slide.value;
      slide.hold();
      return true;
    }, dx => {
      const limit = frame.clientWidth*.45;
      const x = dragStart+dx;
      slide.hold(Math.abs(x)<limit ? x : Math.sign(x)*(limit+Math.min(limit*.25,(Math.abs(x)-limit)*.2)));
    }, (speed,cancelled) => {
      dragging = false;
      const dx = slide.value-dragStart;
      const projected = dx + speed*150;
      if (!cancelled && Math.abs(dx)>8 && Math.abs(projected)>=frame.clientWidth*.25) {
        step(-Math.sign(projected));
      } else {
        slide.to(0,speed*300);
      }
    });
  }
  async function show(key, direction = 0) {
    const request = ++revision;
    requested = key;
    const hash = location.hash;
    const asset = versions.get(key);
    if (!asset || (recordId && !record)) {
      status.textContent = '无法恢复原海报或色卡';
      return;
    }
    const current = () => slot.isConnected && location.hash === hash && request === revision;
    if (shown === key) {
      if (!dragging) slide.to(0);
      frame.setAttribute('aria-busy','false');
      plotStatus.hidden = true;
      status.textContent = '海报 '+(order.indexOf(key)+1)+' / '+order.length;
      return;
    }
    // On a slow connection restore the committed poster while the next one decodes.
    const restore = slide.value && setTimeout(() => {
      if (current() && !dragging) slide.to(0);
    },120);
    frame.setAttribute('aria-busy', 'true');
    status.textContent = '正在加载海报…';
    plotStatus.hidden = false;
    plotStatus.textContent = status.textContent;
    try {
      const image = await preparedImage(asset);
      image.alt = title+' 海报';
      if (!current()) return;
      resetCopy();
      const previous = slot.firstElementChild;
      if (previous && direction && !reduceMotion.matches && !dragging) {
        const offset = slide.value;
        slide.hold(0);
        frame.querySelector('.outgoing')?.remove();
        previous.className = 'outgoing';
        previous.alt = '';
        frame.insertBefore(previous,slot);
        const motion = previous.animate([
          {transform:'translateX('+offset+'px)'},
          {transform:'translateX('+(offset-direction*frame.clientWidth*.18)+'px)',opacity:0}
        ],{duration:230,easing:easeOut});
        motion.onfinish = () => previous.remove();
        slide.hold(direction*frame.clientWidth*.18);
        slide.to(0);
      } else if (!dragging) slide.to(0);
      slot.replaceChildren(image);
      band.innerHTML = swatches(asset.palette,true);
      updatePlot(key);
      plotStatus.hidden = true;
      plotSwitch.hidden = order.length < 2;
      plotSwitch.querySelector('span').textContent = (order.indexOf(key)+1)+' / '+order.length;
      content.querySelector('.feedback').textContent = '点击色块复制 HEX 色值';
      shown = key;
      history.replaceState(history.state,'',filmHash({id:movie.id,version:key},recordId));
      status.textContent = '海报 '+(order.indexOf(key)+1)+' / '+order.length;
      const source = sources.querySelector('.poster-source') || document.createElement('a');
      source.className = 'poster-source';
      if (/^https:\/\//.test(asset.source)) {
        source.href = asset.source;
        source.textContent = '当前海报来源 ↗';
        source.target = '_blank';
        source.rel = 'noreferrer';
        sources.append(source);
      } else source.remove();
      prev.hidden = next.hidden = order.length < 2;
    } catch {
      if (!current()) return;
      requested = shown;
      if (!dragging) slide.to(0);
      status.textContent = '海报加载失败。';
      const retry = document.createElement('button');
      retry.textContent = '重试';
      retry.onclick = ()=>show(key,direction);
      status.append(retry);
      plotStatus.textContent = '海报加载失败。';
      const plotRetry = retry.cloneNode(true);
      plotRetry.onclick = retry.onclick;
      plotStatus.append(plotRetry);
    } finally {
      clearTimeout(restore);
      if (request === revision) frame.setAttribute('aria-busy', 'false');
    }
  }
  function step(direction) {
    show(order[(order.indexOf(requested) + direction + order.length) % order.length],direction);
  }
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  plotSwitch.firstElementChild.onclick = prev.onclick;
  plotSwitch.lastElementChild.onclick = next.onclick;
  show(version || order[0]);

}

function restoreOrigin(saved) {
  if (!saved) return;
  if (galleryYear !== saved.year) {
    galleryYear = saved.year;
    $('#decade').value = galleryYear;
    drawLibrary();
  }
  if (saved.drawer) {
    $('#search').value = saved.query;
    drawHistory();
    openDrawer();
    $('#history-list').scrollTop = saved.drawerScroll;
  }
  $(saved.selector)?.focus({preventScroll:true});
  window.scrollTo(0,saved.scroll);
}

// Use the displayed image bounds, excluding any bars around a contained poster.
function posterBounds(node) {
  const rect = node.getBoundingClientRect();
  const img = node.querySelector('img');
  const ratio = img?.naturalWidth / img?.naturalHeight || Number(node.dataset.ratio);
  if (!ratio || node.closest('#library')) return rect;
  const width = Math.min(rect.width,rect.height*ratio);
  const height = width/ratio;
  return new DOMRect(rect.left+(rect.width-width)/2,rect.top+(rect.height-height)/2,width,height);
}

let flight;
function capturePoster(node) {
  const interrupted = flight;
  flight = null;
  if (interrupted) {
    const rect = interrupted.getBoundingClientRect();
    const opacity = Number(getComputedStyle(interrupted).opacity);
    interrupted.getAnimations().forEach(a => a.cancel());
    interrupted.remove();
    if (opacity>.2 && !reduceMotion.matches) return {canvas:interrupted,rect,opacity};
  }
  const image = node?.querySelector('img');
  if (!image?.naturalWidth || reduceMotion.matches || $('#history').open) return;
  const rect = posterBounds(node);
  if (!rect.width || rect.bottom<=0 || rect.top>=innerHeight) return;
  // The verified image's Blob URL is already revoked. Snapshot decoded pixels.
  const canvas = document.createElement('canvas');
  const scale = Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width = Math.round(image.naturalWidth*scale);
  canvas.height = Math.round(image.naturalHeight*scale);
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(image,0,0,canvas.width,canvas.height);
  canvas.className = 'poster-flight';
  canvas.setAttribute('aria-hidden','true');
  return {canvas,rect,opacity:1};
}

function flyPoster(snapshot, destination, expanding) {
  if (!destination || reduceMotion.matches || $('#history').open) return;
  const end = posterBounds(destination);
  if (!end.width || end.bottom<=0 || end.top>=innerHeight) return;
  if (!snapshot) {
    destination.animate([{opacity:0},{opacity:1}],{duration:150});
    return;
  }
  const {canvas,rect,opacity} = snapshot;
  const geometry = (box,radius) => ({
    transform:'translate('+box.left+'px,'+box.top+'px)',
    width:box.width+'px',height:box.height+'px',borderRadius:radius+'px'
  });
  document.body.append(canvas);
  flight = canvas;
  const duration = expanding ? 370 : 320;
  canvas.animate([geometry(rect,expanding?10:0),geometry(end,expanding?0:10)],
    {duration,easing:'cubic-bezier(.22,.85,.25,1)'});
  const fade = canvas.animate([{opacity},{opacity,offset:.35},{opacity:0}],{duration});
  fade.onfinish = () => {
    canvas.remove();
    if (flight === canvas) flight = null;
  };
  destination.animate([{opacity:0},{opacity:0,offset:.25},{opacity:1}],{duration});
}

function drawRoute(focus = true) {
  resetCopy();
  if (importing || busy) {
    generation++;
    importing = false;
    busy = '';
    updateForm();
  }
  const detail = location.hash.startsWith('#film/');
  const wasDetail = !$('#film-view').hidden;
  const origin = detail ? history.state?.origin : history.state?.resume?.selector;
  const snapshot = detail !== wasDetail && capturePoster(wasDetail ? $('.film-image') : origin && $(origin));
  if ($('#history').open) dismissDrawer();
  document.body.classList.toggle('film-page', detail);
  $('#film-view').hidden = !detail;
  $('#notice').hidden = detail;
  $('#film-sources').hidden = !detail;
  if (detail) {
    $('#home-view').hidden = $('#result-view').hidden = true;
    drawFilm();
    window.scrollTo(0,0);
    $('#film-name').focus({preventScroll:true});
    restoreOrigin(history.state?.resume);
    if (!wasDetail && origin) flyPoster(snapshot,$('.film-image'),true);
    return;
  }
  const previousRecord = activeRecord;
  const id = location.hash.startsWith('#match/') ? location.hash.slice(7) : '';
  activeRecord = records.find(record => record.id === id) || null;
  if (id && !activeRecord) {
    history.replaceState({}, '', '#home');
    $('#notice').textContent = '当前浏览器里没有这条匹配记录。';
  }
  $('#home-view').hidden = !!activeRecord;
  $('#result-view').hidden = !activeRecord;
  const reuseView = wasDetail && previousRecord === activeRecord;
  if (!reuseView) placeLab(activeRecord ? 'closed' : 'home');
  if (activeRecord) {
    if (!reuseView) drawResult(activeRecord);
    if (focus) $('#result-name').focus({preventScroll:true});
  }
  document.title = (activeRecord ? activeRecord.winner.title+' · 匹配结果' : '同色银幕') + ' · 电影色卡实验室';
  window.scrollTo(0,0);
  restoreOrigin(history.state?.resume);
  if (wasDetail && origin) flyPoster(snapshot,$(origin),false);
}

// Save small navigation fields in the source history entry, never in a match snapshot.
document.addEventListener('click', event => {
  const link = event.target.closest('a[data-film], #film-back');
  if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (link.id === 'film-back') {
    if (history.state?.fromLabel) { event.preventDefault(); history.back(); }
    return;
  }
  event.preventDefault();
  const drawer = $('#history').open;
  const section = link.closest('#library, #result-summary, #recommendations, #history-list').id;
  const labels = {library:'电影库','result-summary':'匹配结果',recommendations:'同色推荐','history-list':'匹配记录'};
  const row = link.closest('[data-row]');
  const selector = (row ? '[data-row="'+CSS.escape(row.dataset.row)+'"]' : '#'+section)
    +' a[href="'+CSS.escape(link.hash)+'"]';
  const resume = {selector, year:galleryYear, scroll:window.scrollY, drawer,
    query:$('#search').value, drawerScroll:$('#history-list').scrollTop};
  history.replaceState({...history.state, resume}, '');
  history.pushState({fromLabel:labels[section], fromHash:location.hash || '#home',origin:selector}, '', link.hash);
  drawRoute();
});

function openRecord(id) {
  if ($('#history').open) dismissDrawer();
  const hash = '#match/'+id;
  if (activeRecord) history.replaceState({},'',hash);
  else history.pushState({},'',hash);
  drawRoute();
}

async function archiveRecommendation(record, version) {
  const index = record.recommendations.findIndex(item => item.version === version);
  const item = record.recommendations[index];
  if (!item || item.poster.startsWith('data:') || location.protocol === 'file:') return;
  try {
    const saved = await snapshot(item);
    record.recommendations[index] = saved;
    if (!record.sessionOnly) await recordStore.savePoster(record.id, index, saved);
  } catch {
    if (activeRecord === record && !record.sessionOnly) {
      $('#save-status').textContent = '部分推荐海报未能保存，回看时需要重新加载。';
    }
  }
}

async function commitMatch() {
  if (busy || importing || !draft || !catalog.movies.length) return;
  busy = '正在匹配…';
  updateForm();
  const input = draft;
  const task = generation;
  const [winner] = closestFilms(input.palette, catalog.movies);
  const recommendations = closestFilms(winner.palette, catalog.movies.filter(movie => movie.id !== winner.id)).slice(0,5);
  let mainPoster;
  try {
    mainPoster = await snapshot(winner);
  } catch {
    if (generation !== task) return;
    busy = '';
    updateForm('匹配海报加载失败，请重试。');
    return;
  }
  if (generation !== task) return;
  const record = {
    id: crypto.randomUUID ? crypto.randomUUID() : Date.now()+'-'+Math.random().toString(36).slice(2),
    created: Date.now(), ...input, distance: paletteDistance(input.palette,winner.palette),
    winner: mainPoster, recommendations, posterSchema: 2, demo: false
  };
  busy = '正在保存…';
  updateForm();
  try { await recordStore.put(record); } catch { record.sessionOnly = true; }
  records.unshift(record);
  if (generation === task) openRecord(record.id);
}

function drawHistory() {
  const query = searchName($('#search').value);
  const list = records.filter(({winner}) => searchName(winner.title).includes(query) || searchName(winner.originalTitle).includes(query));
  const rows = [];
  let previous = '';
  for (const record of [...list].sort((a,b) => b.created-a.created)) {
    const day = dateLabel.format(record.created);
    if (previous !== day) rows.push('<h3 class="history-date">'+day+'</h3>');
    previous = day;
    rows.push('<div class="history-row" data-row="'+escapeText(record.id)+'">'+posterLink(record.winner,'history-thumb',false,record.id)+'<div class="entry"><b>'+escapeText(record.winner.title)+'</b><small>'+record.winner.year+' · 匹配于 '+timeLabel.format(record.created)+'</small>'+swatches(record.winner.palette)+'<button type="button" data-record="'+escapeText(record.id)+'">查看这次匹配 →</button></div></div>');
  }
  $('#history-list').innerHTML = rows.join('') || '<p class="empty">'+(query ? '没有找到这部电影，试试其他片名关键词。' : '完成一次匹配，记录就会出现在这里。')+'</p>';
  prepareCards($('#history-list'));
}

$('#pick').onclick = () => $('#file').click();
$('#file').onchange = event => {
  const input = event.target;
  const file = input.files[0];
  input.value = '';
  importPhoto(file);
};
$('#drop').ondragover = event => { event.preventDefault(); $('#drop').classList.add('dragging'); };
$('#drop').ondragleave = event => { if (!$('#drop').contains(event.relatedTarget)) $('#drop').classList.remove('dragging'); };
$('#drop').ondrop = event => { event.preventDefault(); $('#drop').classList.remove('dragging'); importPhoto(event.dataTransfer.files[0]); };
$('#drop').onclick = event => {
  if (!draft && !event.target.closest('button,input')) $('#pick').click();
};
$('#match').onclick = commitMatch;
$('#cancel').onclick = cancelRematch;
const drawerPanel = $('#history');
let drawerWidth, drawerStart;
const drawerSlide = spring(x => {
  const offset = Math.max(0,Math.min(drawerWidth,x));
  drawerPanel.style.transform = 'translateX('+offset+'px)';
  drawerPanel.style.setProperty('--shade',.28*(1-offset/drawerWidth));
}, target => {
  if (target && drawerPanel.open) {
    drawerPanel.close();
    $('#history-open').focus({preventScroll:true});
  }
});
function dismissDrawer() {
  drawerSlide.hold(0);
  drawerPanel.close();
}
function openDrawer() {
  if (!drawerPanel.open) {
    drawerPanel.showModal();
    drawerWidth = drawerPanel.offsetWidth;
    drawerSlide.hold(drawerWidth);
  }
  drawerSlide.to(0);
}
trackDrag($('.drawer-head'), () => {
  drawerWidth = drawerPanel.offsetWidth;
  drawerStart = drawerSlide.value;
  drawerSlide.hold();
  return true;
}, dx => drawerSlide.hold(Math.max(0,Math.min(drawerWidth,drawerStart+dx))),
(speed,cancelled) => {
  const close = !cancelled && drawerSlide.value + speed*160 > drawerWidth*.36;
  drawerSlide.to(close ? drawerWidth : 0, speed*1000);
});
$('#history-open').onclick = () => {
  $('#search').value = '';
  drawHistory();
  openDrawer();
  $('#history-list').scrollTop = 0;
  $('#search').focus();
};
function closeHistory() {
  drawerWidth = drawerPanel.offsetWidth;
  drawerSlide.to(drawerWidth);
}
$('#history-close').onclick = closeHistory;
$('#history').onkeydown = event => {
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault();
    closeHistory();
  }
};
$('#history').oncancel = event => {
  event.preventDefault();
  closeHistory();
};
$('#history').onclick = event => {
  const entry = event.target.closest('[data-record]');
  if (entry) openRecord(entry.dataset.record);
  else if (event.target === $('#history') && event.clientX < $('#history').getBoundingClientRect().left) closeHistory();
};
$('#search').oninput = drawHistory;
const firstDecade = decadeOf(Math.min(1920, ...films.map(movie => movie.year)));
for (let decade=firstDecade; decade<=lastYear; decade+=10) $('#decade').add(new Option(decadeLabel(decade),String(decade)));
$('#decade').onchange = event => { galleryYear=event.target.value; drawLibrary(true); };

async function start() {
  updateForm();
  drawLibrary();
  const defaults = await loadCatalogCache();
  try {
    const saved = await recordStore.all();
    const legacyCache = saved.some(r=>r.posterSchema!==2 || r.unavailableTitles?.length)
      ? await recordStore.legacyCache().catch(()=>[]) : [];
    for (const record of saved) records.push(await repairRecord(record,legacyCache || []));
  } catch { /* Session-only history remains available. */ }
  if (location.hash && location.hash !== '#home') drawRoute(false);
  else restoreOrigin(history.state?.resume);
  if ($('#history').open) drawHistory();
  history.scrollRestoration = 'manual';
  window.addEventListener('popstate', () => drawRoute());
  await prepareCatalog(defaults,next => {
    const changed = next.movies.some((movie, index) => movie !== catalog.movies[index]);
    catalog = next;
    if (changed) drawLibrary();
    $('#match').disabled = !draft || !catalog.movies.length || Boolean(busy) || importing;
  });
}
document.addEventListener('keydown', () => document.body.classList.add('keyboard'));
document.addEventListener('pointerdown', () => document.body.classList.remove('keyboard'), true);
start();
