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
  // Older match snapshots stored a movie ID and colors but no image.
  const bundled = films.find(film => film.id === movie.id || film.originalTitle === movie.originalTitle);
  const src = movie.poster || bundled?.poster;
  if (!src) return '<span>该历史记录缺少海报</span>';
  return '<img class="poster-image" '+(lazy ? 'loading="lazy" ' : '')+'alt="'+escapeText(movie.title)+' 海报" src="'+escapeText(src)+'">';
}

function posterLink(movie, className, lazy = false) {
  const film = films.find(f => String(f.id) === String(movie.id))
    || films.find(f => f.originalTitle === movie.originalTitle && f.year === movie.year);
  const href = '#film/' + encodeURIComponent(film?.id ?? movie.id ?? 'unknown');
  return '<a class="'+className+'" href="'+href+'" data-film aria-label="查看《'+escapeText(movie.title)+'》海报详情">'+poster(movie, lazy)+'</a>';
}

function filmCard(movie) {
  return '<article class="film">'+posterLink(movie, 'poster', true)+'<div class="film-title"><h4>'+escapeText(movie.title)+'</h4><time>'+movie.year+'</time></div>'+swatches(posterPalette(movie))+'</article>';
}

function posterPalette(movie) {
  return filmDetails[movie.id]?.landscape?.palette || movie.palette;
}

function groupedGrid(list) {
  const groups = new Map();
  for (const movie of list) {
    const decade = decadeOf(movie.year);
    if (!groups.has(decade)) groups.set(decade, []);
    groups.get(decade).push(movie);
  }
  return [...groups.keys()].sort((a,b) => a-b).map(start => {
    const group = groups.get(start);
    return '<section class="decade"><div class="decade-head"><h3>'+decadeLabel(start)+'</h3><span>'+group.length+' 部</span></div><div class="film-grid">'+group.map(filmCard).join('')+'</div></section>';
  }).join('');
}

function drawLibrary() {
  const focusedFilm = document.activeElement.closest('#library a[data-film]')?.hash;
  const list = catalog.movies.filter(movie => galleryYear === 'all' || decadeOf(movie.year) === Number(galleryYear));
  $('#library-note').textContent = catalog.message + (catalog.movies.length ? ' · 共 '+catalog.movies.length+' 部' : '');
  $('#library').innerHTML = groupedGrid([...list].sort((a,b) => a.year-b.year || a.id-b.id))
    || '<p class="empty">'+(catalog.movies.length ? '这个年代暂未收录影片，可以切换到其他年代。' : '正在准备电影海报…')+'</p>';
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
      const palette = medianCut(samplePixels(image));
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
  $('#result-summary').innerHTML = '<div class="hero-poster">'+posterLink(movie, 'poster')+swatches(posterPalette(movie))+'</div>'
    + '<div class="result-body"><p class="result-label">'+(record.demo ? '演示匹配结果' : '匹配结果')+'</p><h1 tabindex="-1" id="result-name">'+escapeText(movie.title)+'</h1>'
    + '<p class="result-meta">'+movie.year+' <span>·</span> <a target="_blank" rel="noreferrer" href="'+escapeText(movie.awardUrl || 'https://www.oscars.org/oscars/ceremonies/'+movie.ceremony)+'">'+escapeText(movie.award)+' ↗</a></p>'
    + '<div class="comparison"><div><h3>你的照片</h3><img class="result-photo" src="'+escapeText(record.photo)+'" alt="当时用于匹配的照片缩略图"></div>'
    + '<div class="compare-col"><div><h3>照片五色</h3>'+swatches(record.palette)+'</div><div><h3>匹配时的海报五色</h3>'+swatches(movie.palette)+'</div></div></div>'
    + '<button id="rematch" class="secondary" aria-controls="rematch-slot" aria-expanded="false">重新匹配</button></div>';
  $('#recommendations').innerHTML = groupedGrid(record.recommendations) || '<p class="empty">当前片库暂无其他可推荐的海报。</p>';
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

function drawFilm() {
  const movie = films.find(f => '#film/'+f.id === location.hash);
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
      ...(data.sources || []), ...(data.landscape?.source ? [data.landscape.source] : [])];
    sources.innerHTML = '<h2>资料来源</h2>'+links.map(s=>'<a target="_blank" rel="noreferrer" href="'+escapeText(s.url)+'">'+escapeText(s.label)+' ↗</a>').join('');
  }
  const heading = '<h1 id="film-name" tabindex="-1">'+escapeText(title)+'</h1>';
  if (!movie) { content.innerHTML = heading; return; }
  const asset = data.landscape || movie;
  const colors = asset.palette;
  const hasColors = colors?.length === 5 && colors.every(c=>/^#[0-9A-F]{6}$/i.test(c.hex));
  const band = hasColors ? colors.map(c=>'<div><i style="background:'+c.hex+'"></i><code>'+c.hex.toUpperCase()+'</code></div>').join('') : '暂无海报色卡';
  const date = data.releaseDate?.split('-');
  const release = date ? date[0]+'年'+Number(date[1])+'月'+Number(date[2])+'日' : movie.year+'年';
  const scores = Object.entries({douban:'豆瓣',imdb:'IMDb',tmdb:'TMDB'}).map(([key,name])=>
    '<div><dt>'+name+'</dt><dd>'+escapeText(data.ratings?.[key] || '暂无评分')+'</dd></div>').join('');
  content.innerHTML = '<div class="film-frame"><span hidden>电影海报</span><img alt="'+escapeText(title)+' 海报"></div>'
    + '<div class="film-colors" aria-label="海报五色色卡">'+band+'</div>'
    + '<div class="film-info">'+heading+'<p>'+escapeText(movie.originalTitle)+'</p><p>上映时间　'+escapeText(release)+(data.releaseRegion?'（'+escapeText(data.releaseRegion)+'）':'')+'</p></div>'
    + '<section class="film-copy"><h2>平台评分</h2><dl>'+scores+'</dl></section>'
    + '<section class="film-copy"><h2>剧情简介</h2><p>'+escapeText(data.synopsis || '暂无剧情简介')+'</p></section>';
  const img = content.querySelector('img');
  img.onerror = () => { img.hidden = true; img.previousElementSibling.hidden = false; };
  img.src = data.landscape ? asset.src : movie.poster;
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
  const record = {id: crypto.randomUUID ? crypto.randomUUID() : Date.now()+'-'+Math.random().toString(36).slice(2), created: Date.now(), ...draft, winner, recommendations, demo: false};
  const task = generation;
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
    rows.push('<div class="history-row" data-row="'+escapeText(record.id)+'">'+posterLink(record.winner,'history-thumb')+'<div class="entry"><b>'+escapeText(record.winner.title)+'</b><small>'+record.winner.year+' · 匹配于 '+timeLabel.format(record.created)+'</small>'+swatches(record.palette)+'<button type="button" data-record="'+escapeText(record.id)+'">查看这次匹配 →</button></div></div>');
  }
  $('#history-list').innerHTML = rows.join('') || '<p class="empty">'+(query ? '没有找到这部电影，试试其他片名关键词。' : '完成一次匹配，记录就会出现在这里。')+'</p>';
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
  try { records = await recordStore.all(); } catch { /* Session-only history remains available. */ }
  drawRoute(false);
  history.scrollRestoration = 'manual';
  window.addEventListener('popstate', () => drawRoute());
  await prepareCatalog(next => {
    catalog = next;
    drawLibrary();
    updateForm();
  });
}
start();
