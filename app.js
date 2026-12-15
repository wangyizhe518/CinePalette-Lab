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
let busy = false;
let importing = false;
let galleryYear = 'all';

function swatches(palette, withLabels = false) {
  if (!palette?.length) return '<span class="missing-colors">无法恢复原海报色卡</span>';
  const chips = palette.map(color => {
    const hex = /^#[a-f\d]{6}$/i.test(color.hex) ? color.hex.toUpperCase() : '#EEEEEE';
    const pct = Math.round(color.weight * 100) + '%';
    return withLabels
      ? '<button class="sample" data-hex="'+hex+'" title="复制 '+hex+'"><i style="background:'+hex+'"></i><b>'+hex+'</b><small>'+pct+'</small></button>'
      : '<i title="'+hex+' · '+pct+'" style="background:'+hex+'"></i>';
  });
  return '<div class="'+(withLabels ? 'samples' : 'strip')+'" aria-label="五色色卡">'+chips.join('')+'</div>';
}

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

async function loadCard(placeholder) {
  const link = placeholder.parentElement;
  if (!link) return;
  try {
    const img = await preparedImage({version:placeholder.dataset.version,poster:placeholder.dataset.src});
    img.alt = placeholder.alt;
    img.className = 'poster-image';
    placeholder.replaceWith(img);
    link.dataset.ready = 'true';
  } catch {
    if (!link.isConnected) return;
    link.textContent = '海报加载失败，点击重试';
    link.onclick = event=>{
      event.preventDefault();
      event.stopPropagation();
      link.onclick = null;
      link.replaceChildren(placeholder);
      loadCard(placeholder);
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
  return '<article class="film">'+posterLink(movie, 'poster', true,recordId,artwork)+'<div class="film-title"><h4>'+escapeText(movie.title)+'</h4><time>'+movie.year+'</time></div>'+swatches(artwork.palette)+'</article>';
}

function groupedGrid(list,recordId) {
  const groups = new Map();
  for (const movie of list) {
    const decade = decadeOf(movie.year);
    if (!groups.has(decade)) groups.set(decade, []);
    groups.get(decade).push(movie);
  }
  return [...groups.keys()].sort((a,b) => a-b).map(start => {
    const group = groups.get(start);
    return '<section class="decade"><div class="decade-head"><h3>'+decadeLabel(start)+'</h3><span>'+group.length+' 部</span></div><div class="film-grid">'+group.map(m=>filmCard(m,recordId)).join('')+'</div></section>';
  }).join('');
}

function drawLibrary() {
  const focusedFilm = document.activeElement.closest('#library a[data-film]')?.hash;
  const list = catalog.movies.filter(movie => galleryYear === 'all' || decadeOf(movie.year) === Number(galleryYear));
  $('#library-note').textContent = catalog.message + (catalog.movies.length ? ' · 共 '+catalog.movies.length+' 部' : '');
  $('#library').innerHTML = groupedGrid([...list].sort((a,b) => a.year-b.year || a.id-b.id))
    || '<p class="empty">'+(catalog.movies.length ? '这个年代暂未收录影片，可以切换到其他年代。' : '正在准备电影海报…')+'</p>';
  prepareCards($('#library'));
  if (focusedFilm) $('#library a[href="'+CSS.escape(focusedFilm)+'"]')?.focus({preventScroll:true});
}

function updateForm(message) {
  const ready = Boolean(draft);
  $('#drop-empty').hidden = ready;
  $('#preview').hidden = !ready;
  if (ready) $('#preview').src = draft.photo;
  else $('#preview').removeAttribute('src');
  $('#drop').classList.toggle('filled', ready);
  $('#pick').textContent = ready ? '更换照片' : '选择照片';
  $('#input-palette').innerHTML = ready ? swatches(draft.palette, true)
    : '<div class="blank-swatches" aria-label="等待照片">'+['#F2F2F1','#E5E5E3','#D8D8D6','#C8C8C6','#B5B5B3'].map(hex => '<i style="background:'+hex+'"></i>').join('')+'</div>';
  $('#input-status').textContent = message || (importing ? '正在提取照片主色…' : ready
    ? '点击色值即可复制。' : '选取照片后，在这里查看色值与占比。');
  $('#match').textContent = busy ? '正在保存…' : (mode === 'rematch' ? '确认匹配' : '开始匹配');
  $('#match').disabled = !ready || !catalog.movies.length || busy || importing;
}

function placeLab(nextMode) {
  generation++;
  importing = false;
  mode = nextMode;
  draft = null;
  const rematch = mode === 'rematch';
  lab.hidden = mode === 'closed';
  $('#rematch-slot').hidden = !rematch;
  (rematch ? $('#rematch-slot') : $('#home-slot')).append(lab);
  $('#cancel').hidden = !rematch;
  $('#lab-title').textContent = rematch ? '重新匹配' : '照片实验室';
  $('#palette-heading').textContent = rematch ? '新照片五色色卡' : '照片五色色卡';
  $('#lab-help').textContent = rematch ? '选择新照片，确认后将生成一条新的匹配记录。' : '从一张照片的五种颜色，找到配色相近的电影海报。';
  updateForm();
}

async function importPhoto(file) {
  if (!file || busy) return;
  const task = ++generation;
  draft = null;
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
  } catch { error = '无法读取这张照片，请选择有可见内容的 JPG、PNG 或 WebP 图片。'; }
  if (task === generation) {
    importing = false;
    updateForm(error);
  }
}

function drawResult(record) {
  const movie = record.winner;
  $('#result-summary').innerHTML = '<div class="hero-poster">'+posterLink(movie, 'poster',false,record.id)+swatches(movie.palette)+'</div>'
    + '<div class="result-body"><p class="result-label">'+(record.demo ? '演示匹配结果' : '匹配结果')+'</p><h1 tabindex="-1" id="result-name">'+escapeText(movie.title)+'</h1>'
    + '<p class="result-meta">'+movie.year+' <span>·</span> <a target="_blank" rel="noreferrer" href="'+escapeText(movie.awardUrl || 'https://www.oscars.org/oscars/ceremonies/'+movie.ceremony)+'">'+escapeText(movie.award)+' ↗</a></p>'
    + '<div class="comparison"><div><h3>你的照片</h3><img class="result-photo" src="'+escapeText(record.photo)+'" alt="当时用于匹配的照片缩略图"></div>'
    + '<div class="compare-col"><div><h3>照片五色</h3>'+swatches(record.palette)+'</div><div><h3>匹配时的海报五色</h3>'+swatches(movie.palette)+'</div></div></div>'
    + '<button id="rematch" class="secondary" aria-controls="rematch-slot" aria-expanded="false">重新匹配</button></div>';
  $('#recommendations').innerHTML = groupedGrid(record.recommendations,record.id) || '<p class="empty">当前片库暂无其他可推荐的海报。</p>';
  if (record.unavailableTitles?.length) {
    const note = document.createElement('p');
    note.textContent = '无法恢复原海报或色卡：'+record.unavailableTitles.join('、');
    $('#recommendations').append(note);
  }
  prepareCards($('#result-view'));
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
  content.innerHTML = '<div class="film-frame"><div class="film-image"></div><button type="button" class="poster-next" aria-label="查看下一张海报" hidden>›</button></div>'
    + '<div class="film-colors" aria-label="海报五色色卡"></div><div class="poster-status" role="status"></div>'
    + '<div class="film-info">'+heading+'<p>'+escapeText(movie.originalTitle)+'</p><p>上映时间　'+escapeText(release)+(data.releaseRegion?'（'+escapeText(data.releaseRegion)+'）':'')+'</p></div>'
    + '<section class="film-copy"><h2>平台评分</h2><ul class="rating-list">'+scores+'</ul></section>'
    + '<section class="film-copy"><h2>剧情简介</h2><p>'+escapeText(data.synopsis || '暂无剧情简介')+'</p></section>';
  const slot = content.querySelector('.film-image');
  const next = content.querySelector('.poster-next');
  const status = content.querySelector('.poster-status');
  const band = content.querySelector('.film-colors');
  const wide = [...versions.values()].filter(asset=>asset.wide).map(asset=>asset.version);
  const order = wide.length ? [...wide] : [...versions.keys()];
  if (version && versions.has(version) && !order.includes(version)) order.unshift(version);
  // The tallest horizontal edition sets the frame height for the whole gallery.
  const frameRatio = Math.min(16/9,...wide.map(key=>{
    const asset = versions.get(key);
    return asset.width / asset.height;
  }));
  const frame = slot.parentElement;
  frame.style.aspectRatio = frameRatio;
  let shown;
  let loading = false;
  async function show(key) {
    if (loading) return;
    const hash = location.hash;
    const asset = versions.get(key);
    if (!asset || (recordId && !record)) {
      status.textContent = '无法恢复原海报或色卡';
      return;
    }
    const current = ()=>slot.isConnected && location.hash===hash;
    loading = true;
    next.setAttribute('aria-disabled','true');
    status.textContent = '正在加载海报…';
    try {
      const image = await preparedImage(asset);
      image.alt = title+' 海报';
      if (!current()) return;
      frame.style.aspectRatio = asset.wide ? frameRatio : '12 / 7';
      slot.replaceChildren(image);
      band.replaceChildren(...asset.palette.map(color=>{
        const chip = document.createElement('div');
        chip.innerHTML = '<i></i><code></code>';
        chip.firstChild.style.background = color.hex;
        chip.lastChild.textContent = color.hex;
        chip.title = color.hex+' · '+Math.round(color.weight*100)+'%';
        return chip;
      }));
      shown = key;
      history.replaceState(history.state,'',filmHash({id:movie.id,version:key},recordId));
      status.textContent = order.length > 1 ? '海报 '+(order.indexOf(key)+1)+' / '+order.length : '';
      const source = sources.querySelector('.poster-source') || document.createElement('a');
      source.className = 'poster-source';
      if (/^https:\/\//.test(asset.source)) {
        source.href = asset.source;
        source.textContent = '当前海报来源 ↗';
        source.target = '_blank';
        source.rel = 'noreferrer';
        sources.append(source);
      } else source.remove();
      next.hidden = order.length<2;
    } catch {
      if (!current()) return;
      status.textContent = '海报加载失败。';
      const retry = document.createElement('button');
      retry.textContent = '重试';
      retry.onclick = ()=>show(key);
      status.append(retry);
    } finally {
      loading = false;
      next.removeAttribute('aria-disabled');
    }
  }
  next.onclick = ()=>show(order[(order.indexOf(shown)+1)%order.length]);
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
    $('#history').showModal();
    $('#history-list').scrollTop = saved.drawerScroll;
  }
  $(saved.selector)?.focus({preventScroll:true});
  window.scrollTo(0,saved.scroll);
}

function drawRoute(focus = true) {
  const detail = location.hash.startsWith('#film/');
  const wasDetail = !$('#film-view').hidden;
  if ($('#history').open) $('#history').close();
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
  history.pushState({fromLabel:labels[section], fromHash:location.hash || '#home'}, '', link.hash);
  drawRoute();
});

function openRecord(id) {
  if ($('#history').open) $('#history').close();
  const hash = '#match/'+id;
  if (activeRecord) history.replaceState({},'',hash);
  else history.pushState({},'',hash);
  drawRoute();
}

async function commitMatch() {
  if (busy || importing || !draft || !catalog.movies.length) return;
  busy = true;
  updateForm();
  const [winner] = closestFilms(draft.palette, catalog.movies);
  const recommendations = closestFilms(winner.palette, catalog.movies.filter(movie => movie.id !== winner.id)).slice(0,5);
  const input = draft;
  const task = generation;
  let snapshots;
  try { snapshots = await Promise.all([winner,...recommendations].map(snapshot)); }
  catch {
    busy = false;
    updateForm('海报加载失败，请重试匹配。');
    return;
  }
  const record = {id: crypto.randomUUID ? crypto.randomUUID() : Date.now()+'-'+Math.random().toString(36).slice(2), created: Date.now(), ...input, distance:paletteDistance(input.palette,winner.palette), winner:snapshots[0], recommendations:snapshots.slice(1), posterSchema:2, demo: false};
  let saved = true;
  try { await recordStore.put(record); } catch { saved = false; }
  records.unshift(record);
  busy = false;
  $('#notice').textContent = saved ? '' : '浏览器存储不可用，本次记录仅在当前页面保留。';
  if (generation === task) openRecord(record.id);
  else updateForm();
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
$('#input-palette').onclick = async event => {
  const button = event.target.closest('[data-hex]');
  if (!button) return;
  try { await navigator.clipboard.writeText(button.dataset.hex); $('#input-status').textContent = '已复制 '+button.dataset.hex; }
  catch { $('#input-status').textContent = '色值为 '+button.dataset.hex; }
};
$('#match').onclick = commitMatch;
$('#cancel').onclick = cancelRematch;
$('#history-open').onclick = () => {
  $('#search').value = '';
  drawHistory();
  $('#history').showModal();
  $('#search').focus();
};
$('#history-close').onclick = () => $('#history').close();
$('#history').onclick = event => {
  const entry = event.target.closest('[data-record]');
  if (entry) openRecord(entry.dataset.record);
  else if (event.target === $('#history') && event.clientX < $('#history').getBoundingClientRect().left) $('#history').close();
};
$('#search').oninput = drawHistory;
const firstDecade = decadeOf(Math.min(1920, ...films.map(movie => movie.year)));
for (let decade=firstDecade; decade<=lastYear; decade+=10) $('#decade').add(new Option(decadeLabel(decade),String(decade)));
$('#decade').onchange = event => { galleryYear=event.target.value; drawLibrary(); };

async function start() {
  drawLibrary();
  const defaults = await loadCatalogCache();
  try {
    const saved = await recordStore.all();
    const legacyCache = saved.some(r=>r.posterSchema!==2 || r.unavailableTitles?.length)
      ? await recordStore.legacyCache().catch(()=>[]) : [];
    for (const record of saved) records.push(await repairRecord(record,legacyCache || []));
  } catch { /* Session-only history remains available. */ }
  drawRoute(false);
  history.scrollRestoration = 'manual';
  window.addEventListener('popstate', () => drawRoute());
  await prepareCatalog(defaults,next => {
    catalog = next;
    drawLibrary();
    updateForm();
  });
}
start();
