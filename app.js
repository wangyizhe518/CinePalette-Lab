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

async function loadCard(placeholder, record, prepared) {
  const link = placeholder.parentElement;
  if (!link) return;
  try {
    const img = prepared || await preparedImage({version:placeholder.dataset.version,poster:placeholder.dataset.src});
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
  const link = posterLink(movie, 'poster', true,recordId,artwork);
  const caption = '<div class="film-title"><h4>'+escapeText(movie.title)+'</h4><time>'+movie.year+'</time></div>';
  const strip = swatches(artwork.palette);
  const content = recordId ? link+caption+strip : '<div class="wall-face">'+link+strip+'</div>'+caption;
  return '<article class="film" data-id="'+escapeText(movie.id)+'">'+content+'</article>';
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
    return '<section class="decade"><div class="decade-head"><div class="era-caption"><h3>'+decadeLabel(start)+'</h3><span>'+group.length+' 部</span></div></div><div class="wall-row">'+group.map(movie => filmCard(movie)).join('')+'</div></section>';
  }).join('');
}

let disposeWall = () => {};
let wallPaused = false;

// Change the reflection on the pane without moving the type or the controls.
lab.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || reduceMotion.matches) return;
  const bounds = lab.getBoundingClientRect();
  lab.style.setProperty('--glint', (event.clientX-bounds.left)/bounds.width*100+'%');
});
lab.addEventListener('pointerleave', () => lab.style.removeProperty('--glint'));
function mountWall(library, searching) {
  const rows = new Map();
  const visible = new Set();
  const listeners = new AbortController();
  const options = {signal:listeners.signal};
  let frame = 0, previous = 0;
  const pause = $('#wall-pause');
  pause.hidden = searching || reduceMotion.matches || !library.querySelector('.wall-row');
  pause.setAttribute('aria-pressed', String(wallPaused));
  pause.textContent = wallPaused ? '继续滚动' : '暂停滚动';
  if (phoneView.matches) return mountPhoneWall(library,searching,pause,orientPosters);
  pause.onclick = () => {
    wallPaused = !wallPaused;
    pause.setAttribute('aria-pressed', String(wallPaused));
    pause.textContent = wallPaused ? '继续滚动' : '暂停滚动';
    wake();
  };

  function orientPosters(row, left = row.node.scrollLeft) {
    const {node,faces,step,width,cardWidth} = row;
    if (!step) return;
    if (left === row.lastLeft) return;
    row.lastLeft = left;
    const start = Math.max(0,Math.floor(left/step)-1);
    const end = Math.min(faces.length,Math.ceil((left+width)/step)+1);
    const distance = 6 * cardWidth;
    for (let i=start; i<end; i++) {
      const center = i*step + cardWidth/2 - left;
      const side = Math.max(-1,Math.min(1,2*center/width-1));
      const yaw = -12 * side * Math.abs(side);
      // Cancel perspective growth at the near edge. Both rows of corners stay level.
      const height = 1 - Math.abs(Math.sin(yaw*Math.PI/180)) * cardWidth/(2*distance);
      faces[i].style.transform = row.overflow
        ? `perspective(${distance}px) rotateY(${yaw}deg) scaleY(${height})` : '';
    }
  }
  function wake() {
    if (!frame && visible.size && !document.hidden && !wallPaused && !reduceMotion.matches && !searching) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    const dt = previous ? Math.min((now-previous)/1000,.05) : 0;
    previous = now;
    for (const row of visible) {
      const {node,cycle} = row;
      if (!cycle || row.touching || node.matches(':has(:focus-visible)') || $('#history').open || cancelPremiere) continue;
      row.speed += ((row.edge ? .6 : .5)-row.speed)*(1-Math.exp(-8*dt));
      row.position += row.direction*64*row.speed*dt;
      row.position = cycle + ((row.position-cycle)%cycle+cycle)%cycle;
      node.scrollLeft = row.position;
      orientPosters(row);
    }
    wake();
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const row = rows.get(entry.target);
      if (entry.isIntersecting) visible.add(row); else { visible.delete(row); row.edge=false; }
    }
    wake();
  });
  const resize = new ResizeObserver(entries => {
    for (const entry of entries) {
      const row = rows.get(entry.target);
      if (!entry.contentRect.width) continue;
      const phase = row.step ? row.position/row.step : 0;
      // Measure the stationary layout box, never the projected poster.
      row.cardWidth=row.node.firstElementChild.getBoundingClientRect().width;
      row.step=row.cardWidth+parseFloat(getComputedStyle(row.node).columnGap);
      row.width=entry.contentRect.width;
      row.overflow=row.node.scrollWidth>row.node.clientWidth;
      row.lastLeft=null;
      row.cycle=row.repeats ? row.step*row.originals : 0;
      row.position=row.cycle ? row.cycle+(phase%row.originals)*row.step : 0;
      row.node.scrollLeft=row.position;
      orientPosters(row);
    }
  });
  library.querySelectorAll('.wall-row').forEach((node,index) => {
    const originals = Array.from(node.children);
    const repeats = !searching && !reduceMotion.matches && originals.length>1;
    // Fill a complete viewport beyond either wrap point, including short decades.
    if (repeats) for (let copy=1;copy<=1+Math.ceil(9/originals.length);copy++) {
      for (const card of originals) {
        const clone=card.cloneNode(true);
        const link=clone.querySelector('a');
        if (link) { link.tabIndex=-1; link.dataset.copy=copy; }
        clone.setAttribute('aria-hidden','true');
        node.append(clone);
      }
    }
    const row={node, originals:originals.length, repeats, faces:node.querySelectorAll('.wall-face'),step:0,width:0,position:0,cycle:0,direction:index%2 ? -1 : 1,speed:.5,edge:false,touching:false};
    rows.set(node,row);
    observer.observe(node);
    resize.observe(node);
    node.addEventListener('pointermove',event=>{
      if(event.pointerType!=='mouse') return;
      const x=event.clientX-node.getBoundingClientRect().left, edge=Math.min(100,row.width*.16);
      row.edge=x<edge || x>row.width-edge;
    },options);
    node.addEventListener('pointerleave',()=>row.edge=false,options);
    node.addEventListener('pointerdown',e=>{row.touching=e.pointerType!=='mouse'},options);
    node.addEventListener('scroll',()=>{
      if (Math.abs(node.scrollLeft-row.position)>1) row.position=node.scrollLeft;
      orientPosters(row);
    },{...options,passive:true});
  });
  function endTouch(){for(const row of rows.values())row.touching=false;}
  window.addEventListener('pointerup',endTouch,options);
  window.addEventListener('touchend',endTouch,options);
  window.addEventListener('touchcancel',endTouch,options);
  document.addEventListener('visibilitychange',wake,options);
  return () => {cancelAnimationFrame(frame); listeners.abort(); observer.disconnect(); resize.disconnect();};
}
reduceMotion.addEventListener('change',()=>drawLibrary());
phoneView.addEventListener('change',()=>drawLibrary());

function drawLibrary() {
  const library = $('#library');
  disposeWall();
  const focusedFilm = document.activeElement.closest('#library a[data-film]')?.hash;
  const query = searchName($('#library-search').value);
  const list = catalog.movies.filter(movie =>
    (galleryYear === 'all' || decadeOf(movie.year) === Number(galleryYear)) &&
    (!query || searchName(movie.title).includes(query) || searchName(movie.originalTitle).includes(query)));
  $('#library-note').textContent = (query ? '搜索结果' : '奥斯卡最佳影片')+' · '+list.length+' 部';
  for (const img of library.querySelectorAll('img[data-src]')) cardObserver.unobserve(img);
  library.innerHTML = groupedGrid([...list].sort((a,b) => b.year-a.year || b.id-a.id))
    || '<p class="empty">'+(!catalog.movies.length ? '正在准备电影海报…' : query
      ? '没有找到符合条件的影片，可以更换片名或年代。' : '这个年代暂未收录影片，可以切换到其他年代。')+'</p>';
  disposeWall = mountWall(library, !!query);

  if (!phoneView.matches) prepareCards(library);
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
  $('#match').textContent = busy || '开始匹配';
  $('#match').disabled = !ready || !catalog.movies.length || Boolean(busy) || importing;
}

function resetLab() {
  generation++;
  draft = null;
  updateForm();
}

let tossEffect;
function clearToss() {
  tossEffect?.abort();
  tossEffect = null;
}
async function tossPhoto(src, task) {
  if (reduceMotion.matches) return;
  const slot = $('#drop');
  const card = new Image();
  card.src = src;
  card.alt = '';
  card.className = 'toss-photo';
  await card.decode();
  if (task !== generation || reduceMotion.matches || !slot.clientWidth) return;
  const effect = new AbortController();
  tossEffect = effect;
  const ratio = card.naturalWidth / card.naturalHeight;
  const height = Math.min(slot.clientHeight * .395, slot.clientWidth * .35 / ratio);
  const reach = Math.min(slot.clientWidth * .32, slot.clientHeight * .445);
  const perspective = 1.9 * slot.clientWidth;
  // Keep the original 750 : 550 : 200 phase split. Waves run on their own clock.
  const duration = 1;
  const apexAt = duration / 2;
  const impactAt = duration * 13 / 15;
  const immersion = duration - impactAt;
  const ascent = reach * apexAt / impactAt;
  const peak = height / 2 + ascent;
  const landingHeight = height * .46;
  const fallDistance = peak - landingHeight / 2;
  const entrySpeed = 2.35 * fallDistance / (impactAt - apexAt);

  function poseAt(elapsed, time) {
    const rise = Math.min(1, elapsed / apexAt);
    const fall = Math.min(1, Math.max(0, (elapsed - apexAt) / (impactAt - apexAt)));
    const descent = fall * fall * (3 - 2 * fall);
    const size = landingHeight + (height - landingHeight) * (1 - descent);
    // Match angular velocity at the apex independently of the flight duration.
    const upTurn = rise * (1.5 - .25 * rise - .25 * rise * rise);
    const downTurn = descent + (impactAt - apexAt) / (4 * apexAt) * fall * (1 - fall) ** 2;
    // Start the immersion at the incoming speed, then slow down in the liquid.
    const depth = Math.min(1, Math.max(0, time) / immersion);
    const speed = entrySpeed * immersion / landingHeight;
    const sink = depth * speed / (1 + depth * (speed - 1));
    return {
      x: -reach * (1 - Math.min(elapsed / impactAt, 1)) ** 2,
      // Equal launch velocities give a 45° trajectory. The fall gathers speed after the apex.
      y: landingHeight * (.5 - sink) + fallDistance * (1 - fall ** 2.35)
        - ascent * (1 - rise) ** 2,
      angle: Math.PI * (upTurn + downTurn),
      width: size * ratio,
      height: size,
      sink
    };
  }
  let surface;
  try {
    surface = createPhotoWater(slot, card);
  } catch {
    // The photograph can complete its flight without WebGL.
  }
  slot.append(card);
  slot.classList.add('tossing');
  return new Promise(resolve => {
    let frame, start;
    let touched = false;
    function finish() {
      cancelAnimationFrame(frame);
      surface?.dispose();
      card.remove();
      slot.classList.remove('tossing', 'settling');
      slot.style.removeProperty('--photo-reveal');
      if (tossEffect === effect) tossEffect = null;
      resolve();
    }
    function tick() {
      // A frame timestamp may predate texture upload on the first draw.
      const now = performance.now();
      start ??= now;
      const elapsed = (now - start) / 1000;
      let time = elapsed - impactAt;
      if (time >= (surface?.duration ?? immersion + .36)) return effect.abort();
      if (!touched && time >= 0) {
        touched = true;
        time = 0;
      }
      const pose = poseAt(elapsed, time);
      const progress = Math.min(1, Math.max(0, (time - immersion) / .36));
      const reveal = progress * progress * (3 - 2 * progress);
      // The card tumbles in 3D above a separate, face-on water surface.
      if (time < immersion) {
        card.style.width = pose.width + 'px';
        card.style.transform = `translate(-50%,-50%) translate(${pose.x}px,${-pose.y}px) perspective(${perspective}px) rotateX(${-pose.angle}rad)`;
        if (pose.sink > 0) card.style.clipPath = `inset(0 0 ${pose.sink * 100}% 0)`;
      } else if (card.isConnected) {
        card.remove();
      }
      if (surface) {
        try {
          surface.draw(time, pose, reveal);
        } catch {
          // A renderer failure must still let the decoded photo reach the form.
          return effect.abort();
        }
      }
      // Enable matching while the trailing wave is still travelling outward.
      if (time >= immersion) {
        slot.style.setProperty('--photo-reveal', reveal);
        if (slot.classList.replace('tossing','settling')) resolve();
      }
      frame = requestAnimationFrame(tick);
    }
    effect.signal.addEventListener('abort', finish, {once:true});
    reduceMotion.addEventListener('change', clearToss, {signal:effect.signal});
    surface?.canvas.addEventListener('webglcontextlost', clearToss, {signal:effect.signal});
    frame = requestAnimationFrame(tick);
  });
}

// Rank in short batches during the phone's photo animation. Each film has all
// its editions in one batch, so the scoring and final sort stay identical.
async function phoneRanking(input, movies, valid) {
  const ranked=[];
  for (let i=0;i<movies.length;i+=8) {
    await new Promise(resolve=>setTimeout(resolve,0));
    if (!valid()) return null;
    ranked.push(...rankFilms(input.palette,movies.slice(i,i+8),input.profile));
  }
  return ranked.sort((a,b)=>compareMatches(a,b) || a.movie.id-b.movie.id);
}
const draftPreviews=new WeakMap();
function preparePhoneMatch(input,task) {
  const movies=catalog.movies;
  const valid=()=>generation===task && movies===catalog.movies;
  const ready=phoneRanking(input,movies,valid).then(async ranked=>{
    if (!ranked?.length || !valid()) return null;
    const winner=ranked[0].movie;
    const related=phoneRanking(winner,movies.filter(item=>item.id!==winner.id),valid);
    const image=await phoneImages.match(winner);
    if (!valid()) return null;
    if (valid()) warmPhoneArtwork(image);
    const matches=await related;
    return matches && {ranked,poster:winner,image,recommendations:matches.slice(0,5).map(item=>item.movie)};
  }).catch(()=>null);
  draftPreviews.set(input,{movies,ready});
}

function warmPhoneParticles() {
  if (phoneView.matches && !reduceMotion.matches) warmPhoneStage().catch(()=>{});
}

// Keep only one speculative poster in memory. Start while the preceding
// animation is playing, before the recommendation images compete for bandwidth.
let nextPhoneImage;
function primePhonePoster(movie) {
  if (!movie || !phoneView.matches || reduceMotion.matches || navigator.connection?.saveData) {
    nextPhoneImage=null;
    return;
  }
  if (nextPhoneImage?.movie!==movie) {
    nextPhoneImage={movie,ready:phoneImages.match(movie).then(image=>{
      if (nextPhoneImage?.movie===movie && !cancelPremiere) warmPhoneArtwork(image);
      return image;
    }).catch(()=>null)};
  }
  return nextPhoneImage.ready;
}

async function importPhoto(file) {
  if (!file || busy) return;
  warmPhoneParticles();
  clearToss();
  const task = ++generation;
  importing = true;
  updateForm();
  let error = '';
  try {
    const photo = await readImage(file, image => {
      const samples = samplePixels(image);
      const palette = dominantColors(samples);
      if (!palette.length) throw new Error('blank');
      return {photo: thumbnail(image, 600), palette, profile:colorProfile(samples)};
    });
    if (task === generation && phoneView.matches && !reduceMotion.matches) preparePhoneMatch(photo,task);
    if (task === generation) await tossPhoto(photo.photo,task);
    if (task === generation) draft = photo;
  } catch { error = draft ? '新照片无法读取，仍可用上一张匹配。' : '无法读取图片，请选择有效的 JPG、PNG 或 WebP。'; }
  if (task === generation) {
    importing = false;
    updateForm(error);
  }
}

function matchSummary(record, browsing = false) {
  if (record.demo) return '<p class="result-label">演示匹配结果</p>';
  if (!record.limited) return '<p class="result-label">'+(browsing ? '按照片配色相似度排序' : '与你的照片配色最接近的电影')+'</p>';
  let detail = '以下海报仅供配色参考。';
  const hex = record.missingColor;
  if (/^#[0-9a-f]{6}$/i.test(hex)) {
    detail = '海报中接近 <i style="background:'+hex+'"></i> '+hex+' 的颜色较少。';
  } else if (record.profile?.lightness && record.winner.profile?.lightness) {
    const mean = bins => bins.reduce((sum,area,i)=>sum+i*area,0)/(bins.length-1);
    const gap = mean(record.winner.profile.lightness)-mean(record.profile.lightness);
    if (Math.abs(gap) > .15) detail = '这张海报整体比照片更'+(gap>0?'亮':'暗')+'，仅供配色参考。';
  }
  const heading = browsing ? '这张海报与照片的配色相似度较低' : '当前片库中暂无高度相似的海报';
  return '<div class="match-notice"><p>'+heading+'</p><p>'+detail+'</p></div>';
}

// Keep the original match snapshot intact. Each visit has one fixed photo ranking,
// independent of the recommendations calculated from the currently shown poster.
const matchOrders = new WeakMap();
function matchOrder(record, ranked) {
  if (!matchOrders.has(record)) {
    const candidates = ranked || rankFilms(record.palette,catalog.movies,record.profile);
    const first = {movie:record.winner,limited:record.limited,missingColor:record.missingColor};
    matchOrders.set(record,[first,...candidates.filter(item=>String(item.movie.id)!==String(record.winner.id))]);
  }
  return matchOrders.get(record);
}

function similarPosters(movie) {
  return closestFilms(movie.palette,catalog.movies.filter(item=>item.id!==movie.id),movie.profile).slice(0,5);
}

function revealPhonePoster() {
  if (!phoneView.matches) return;
  const hero=$('.hero-poster');
  if (!hero || $('#result-view').hidden) return;
  const box=hero.getBoundingClientRect();
  const height=window.visualViewport?.height || innerHeight;
  if (box.top>=10 && box.bottom<=height-10) return;
  const controls=$('.result-actions').getBoundingClientRect();
  const inset=Math.max(12,Math.min(32,height-12-(controls.bottom-box.top)));
  window.scrollBy({top:box.top-inset,behavior:'instant'});
}

function drawResult(record, winnerImage, preparedRecommendations) {
  const order = matchOrder(record);
  const index = Math.max(0,order.findIndex(entry=>entry.movie.id===history.state?.matchFilm));
  const {movie,limited,missingColor} = order[index];
  const recommendations = index ? preparedRecommendations || similarPosters(movie) : record.recommendations;
  const summary = index ? {...record,winner:movie,limited,missingColor,demo:false} : record;
  $('#save-status').textContent = record.sessionOnly ? '浏览器存储不可用，本次记录仅在当前页面保留。'
    : record.archivePending ? '原海报暂未保存，回看时需要联网。' : '';
  const posterClass = movie.wide ? 'hero-poster' : 'hero-poster portrait';
  $('#result-summary').innerHTML = '<div class="'+posterClass+'">'+posterLink(movie, 'poster',false,record.id)+'</div>'
    + '<div class="result-body"><div class="result-intro">'+matchSummary(summary,index>0)+'</div><h1 tabindex="-1" id="result-name">'+escapeText(movie.title)+'</h1>'
    + '<p class="result-meta">'+movie.year+' <span>·</span> <a target="_blank" rel="noreferrer" href="'+escapeText(movie.awardUrl || 'https://www.oscars.org/oscars/ceremonies/'+movie.ceremony)+'">'+escapeText(movie.award)+' ↗</a></p>'
    + '<div class="comparison"><h3><img class="result-photo" src="'+escapeText(record.photo)+'" alt="匹配照片缩略图">照片五色</h3>'+swatches(record.palette,true)
    + '<h3>海报五色</h3>'+swatches(movie.palette,true)
    + '<p class="feedback" role="status">点击色块复制 HEX 色值</p></div>'
    + '<div class="result-actions"><button id="rematch" class="secondary">再次匹配</button>'
    + '<button id="download-poster" class="primary">下载海报</button>'
    + '<button id="next-match" type="button" class="secondary" aria-label="查看下一部匹配电影" title="查看下一部匹配电影">'
    + '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M3 12a9 9 0 0 1 15-6.7L21 8m0-5v5h-5M21 12a9 9 0 0 1-15 6.7L3 16m0 5v-5h5"/></svg></button>'
    + '<span class="match-position">'+(index+1)+' / '+order.length+'</span></div><p class="match-status" role="status"></p>'
    + '<p class="download-status" role="status"></p></div>';
  const next = $('#next-match');
  const status = $('.match-status');
  const upcoming = order[index+1];
  if (phoneView.matches && !upcoming) nextPhoneImage=null;
  let preloaded, related;
  if (upcoming && phoneView.matches && !reduceMotion.matches) {
    preloaded=primePhonePoster(upcoming.movie);
    const candidates=catalog.movies.filter(item=>item.id!==upcoming.movie.id);
    phoneRanking(upcoming.movie,candidates,()=>next.isConnected && !$('#result-view').hidden)
      .then(matches=>{if(matches) related=matches.slice(0,5).map(entry=>entry.movie);})
      .catch(()=>{});
  }
  if (!upcoming) {
    next.disabled = true;
    next.title = '已看完全部匹配电影';
    next.setAttribute('aria-label',next.title);
    status.textContent = next.title;
  }
  next.onclick = async () => {
    if (!upcoming || next.disabled || busy || importing || cancelPremiere) return;
    next.disabled = true;
    next.setAttribute('aria-busy','true');
    status.textContent = '';
    const task = generation;
    const restoreFocus = document.activeElement === next;
    const stillHere = () => next.isConnected && task === generation && activeRecord === record
      && !$('#result-view').hidden && !$('#history').open && !busy && !importing;
    try {
      // The premiere and the result share the exact same decoded poster.
      warmPhoneParticles();
      const image = (preloaded && await preloaded) || await (phoneView.matches
        ? phoneImages.match(upcoming.movie) : preparedImage(upcoming.movie));
      if (!stillHere()) return;
      if (!reduceMotion.matches) {
        if (phoneView.matches) primePhonePoster(order[index+2]?.movie);
        await playPosterPremiere(image, upcoming.movie.title);
        if (!stillHere()) return;
      }
      history.replaceState({...history.state,matchFilm:upcoming.movie.id,resume:null},'');
      resetCopy();
      drawResult(record,image,related);
      revealPhonePoster();
      if (!reduceMotion.matches) {
        $('#result-view').animate([{opacity:0},{opacity:1}],{duration:200,easing:easeOut});
      }
      document.title = upcoming.movie.title+' · 匹配结果 · 电影色卡实验室';
      $('#match-announcement').textContent = '第 '+(index+2)+' 部，共 '+order.length+' 部，'+upcoming.movie.title;
      if (restoreFocus) ($('#next-match').disabled ? $('#result-name') : $('#next-match')).focus({preventScroll:true});
    } catch {
      if (stillHere()) status.textContent = '下一部海报加载失败，请重试。';
    } finally {
      next.disabled = false;
      next.removeAttribute('aria-busy');
    }
  };
  const download = $('#download-poster');
  download.disabled = movie.unavailable || !movie.poster;
  download.onclick = async () => {
    download.disabled = true;
    const status = $('.download-status');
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
  $('#recommendations').innerHTML = recommendations.length
    ? '<div class="film-grid">'+recommendations.map(item => filmCard(item,record.id)).join('')+'</div>'
    : '<p class="empty">当前片库暂无其他可推荐的海报。</p>';
  if (!index && record.unavailableTitles?.length) {
    const note = document.createElement('p');
    note.textContent = '无法恢复原海报或色卡：'+record.unavailableTitles.join('、');
    $('#recommendations').append(note);
  }
  enableTilt($('.hero-poster a'));
  if (winnerImage) {
    loadCard($('.hero-poster img'), null, winnerImage);
    if (phoneView.matches && movie.poster.startsWith('./posters/')) {
      sharpenResult(movie,winnerImage);
    }
  }
  else prepareCards($('#result-summary'));
  // Each recommendation can be displayed, archived and retried independently.
  const covers=$('#recommendations').querySelectorAll('img[data-src]');
  if (phoneView.matches) loadPhoneRecommendations(covers,index ? null : record);
  else covers.forEach(img => loadCard(img, index ? null : record));
  $('#rematch').onclick = () => {
    history.pushState({}, '', '#home');
    drawRoute();
    $('#pick').focus({preventScroll:true});
  };
}

async function sharpenResult(movie,preview) {
  // Keep the same decoded image through the particle hold and route change.
  while (cancelPremiere && preview.isConnected) await new Promise(resolve=>setTimeout(resolve,60));
  if (!preview.isConnected || $('#result-view').hidden) return;
  try {
    const image = await preparedImage(movie);
    if (!preview.isConnected || $('#result-view').hidden) return;
    image.className = preview.className;
    image.alt = preview.alt;
    preview.replaceWith(image);
  } catch { /* The version-matched preview is already on screen. */ }
}

async function loadPhoneRecommendations(covers,record) {
  // Never decode five full-size images or archive them all on the same frame.
  for (const img of covers) {
    if (!img.isConnected && !record) return;
    while (cancelPremiere) await new Promise(resolve=>setTimeout(resolve,120));
    if (img.isConnected) await loadCard(img,record);
    else if (record) await archiveRecommendation(record,img.dataset.version);
  }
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
  content.innerHTML = '<header class="film-info"><p>'+escapeText(movie.originalTitle)+'</p>'+heading
    + '<p>'+escapeText(release)+(data.releaseRegion?'（'+escapeText(data.releaseRegion)+'）':'')+' · '+escapeText(movie.award || '获奖电影')+'</p></header>'
    + '<section class="poster-gallery" aria-label="海报展映"><div class="film-frame">'
    + '<button class="poster-edge" data-step="-1" aria-label="上一张海报" hidden></button>'
    + '<button class="poster-edge" data-step="1" aria-label="下一张海报" hidden></button></div>'
    + '<div class="poster-dock"><button data-step="-1" aria-label="上一张海报" hidden><img alt="" hidden></button>'
    + '<div class="poster-status" role="status"></div>'
    + '<button data-step="1" aria-label="下一张海报" hidden><img alt="" hidden></button></div></section>'
    + '<details class="color-details"><summary><span>海报五色</span><span class="analysis-action">查看色彩分析</span>'
    + '<span class="color-ribbon" aria-hidden="true"></span></summary>'
    + '<div class="film-colors" aria-label="海报五色色卡"></div><p class="feedback" role="status"></p>'
    + '<figure class="poster-plot"><figcaption>海报配色分布</figcaption>'
    + '<div class="plot-switch" hidden><button data-step="-1" aria-label="对比上一版海报">上一版</button>'
    + '<span></span><button data-step="1" aria-label="对比下一版海报">下一版</button></div>'
    + '<div class="plot-axis"><span>彩度 C*<sub>ab</sub> ↑</span><span>明度 L* →</span></div>'
    + '<svg role="group" aria-label="横轴为明度，纵轴为彩度，气泡面积与颜色占比成正比"></svg>'
    + '<output></output><div class="plot-status" role="status" hidden></div></figure></details>'
    + '<div class="film-analysis"><section class="film-copy"><h2>平台评分</h2><ul class="rating-list">'+scores+'</ul></section>'
    + '<section class="film-copy synopsis"><h2>剧情简介</h2><p>'+escapeText(data.synopsis || '暂无剧情简介')+'</p></section></div>';

  const editions = [...versions.values()].sort((a,b) => Number(!!b.wide) - Number(!!a.wide));
  const first = version ? editions.findIndex(asset => asset.version === version) : 0;
  if (!editions[first] || (recordId && !record)) {
    content.querySelector('.poster-status').textContent = '无法恢复原海报或色卡';
    content.querySelector('.color-details').hidden = true;
    return;
  }

  const plot = content.querySelector('.poster-plot');
  const details = content.querySelector('.color-details');
  details.ontoggle = () => {
    details.querySelector('.analysis-action').textContent = details.open ? '收起色彩分析' : '查看色彩分析';
  };
  const updatePlot = createPosterPlot(plot, editions);
  const band = content.querySelector('.film-colors');
  let activeHash = location.hash;
  content.dataset.movie = movie.id;
  mountPosterGallery(content, editions, first, title,
    () => !$('#film-view').hidden && location.hash === activeHash,
    (asset, index) => {
      resetCopy();
      band.innerHTML = swatches(asset.palette, true);
      const ribbon = content.querySelector('.color-ribbon');
      ribbon.replaceChildren(...asset.palette.map(({hex, weight}) => {
        const color = document.createElement('i');
        color.style.backgroundColor = hex;
        color.style.flex = String(weight);
        return color;
      }));
      content.querySelector('.feedback').textContent = '点击色块复制 HEX 色值';
      updatePlot(asset.version);
      plot.querySelector('.plot-switch').hidden = editions.length < 2;
      plot.querySelector('.plot-switch span').textContent = (index+1)+' / '+editions.length;
      activeHash = filmHash({id:movie.id,version:asset.version},recordId);
      history.replaceState(history.state,'',activeHash);
      const source = sources.querySelector('.poster-source') || document.createElement('a');
      if (/^https:\/\//.test(asset.source)) {
        source.className = 'poster-source';
        source.href = asset.source;
        source.textContent = '当前海报来源 ↗';
        source.target = '_blank';
        source.rel = 'noreferrer';
        sources.append(source);
      } else source.remove();
    });
}

function restoreOrigin(saved) {
  if (!saved) return;
  if (galleryYear !== saved.year || $('#library-search').value !== (saved.libraryQuery || '')) {
    galleryYear = saved.year;
    $('#decade').value = galleryYear;
    $('#library-search').value = saved.libraryQuery || '';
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

function drawRoute(focus = true, winnerImage) {
  clearToss();
  cancelPremiere?.();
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
  const source = wasDetail ? $('.film-image') : origin && $(origin);
  // Library thumbnails are portraits, while their detail links open wide artwork.
  const snapshot = detail !== wasDetail && !source?.closest('#library') && capturePoster(source);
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
  if (!reuseView) resetLab();
  if (activeRecord) {
    const alreadyDrawn = winnerImage && $('#result-summary').contains(winnerImage);
    if (!reuseView && !alreadyDrawn) drawResult(activeRecord, winnerImage);
    if (focus) $('#result-name').focus({preventScroll:true});
  }
  document.title = (activeRecord ? $('#result-name').textContent+' · 匹配结果' : '同色银幕') + ' · 电影色卡实验室';
  window.scrollTo(0,0);
  restoreOrigin(history.state?.resume);
  if (location.hash === '#library' && !history.state?.resume) {
    $('#home-view .section-head').scrollIntoView({block:'start'});
  }
  if (wasDetail && origin) flyPoster(snapshot,$(origin),false);
}

let cancelPremiere;
function playPosterPremiere(image, title, onHold) {
  const dialog = document.createElement('dialog');
  dialog.className = 'poster-premiere';
  dialog.setAttribute('aria-label',title+' · 海报聚合');
  document.body.append(dialog);
  dialog.showModal();
  return new Promise(resolve => {
    const lifecycle = new AbortController();
    function finish() {
      if (lifecycle.signal.aborted) return;
      lifecycle.abort();
      dialog.close();
      dialog.remove();
      cancelPremiere = null;
      resolve();
      const upcoming=nextPhoneImage;
      if (phoneView.matches && upcoming && !reduceMotion.matches) {
        setTimeout(async()=>{
          const prepared=await upcoming.ready;
          if (prepared && nextPhoneImage===upcoming && !cancelPremiere) warmPhoneArtwork(prepared);
        },100);
      }
    }
    cancelPremiere = finish;
    dialog.oncancel = event => { event.preventDefault(); finish(); };
    reduceMotion.addEventListener('change', finish, {signal:lifecycle.signal});
    renderPosterParticles(dialog, image, lifecycle.signal, phoneView.matches, onHold).then(finish, finish);
  });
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
  if (cancelPremiere) return;
  const drawer = $('#history').open;
  const section = link.closest('#library, #result-summary, #recommendations, #history-list').id;
  const labels = {library:'电影库','result-summary':'匹配结果',recommendations:'同色推荐','history-list':'匹配记录'};
  const row = link.closest('[data-row]');
  const selector = (row ? '[data-row="'+CSS.escape(row.dataset.row)+'"]' : '#'+section)
    +' a[href="'+CSS.escape(link.hash)+'"]'+(link.dataset.copy ? '[data-copy="'+link.dataset.copy+'"]' : '');
  const resume = {selector, year:galleryYear, libraryQuery:$('#library-search').value, scroll:window.scrollY, drawer,
    query:$('#search').value, drawerScroll:$('#history-list').scrollTop};
  history.replaceState({...history.state, resume}, '');
  history.pushState({fromLabel:labels[section], fromHash:location.hash || '#home',origin:selector}, '', link.hash);
  drawRoute();
});

function openRecord(id, winnerImage) {
  if ($('#history').open) dismissDrawer();
  const hash = '#match/'+id;
  if (activeRecord) history.replaceState({},'',hash);
  else history.pushState({},'',hash);
  drawRoute(true, winnerImage);
}

async function archiveWinner(record) {
  try {
    const saved = await snapshot(record.winner);
    record.winner = saved;
    if (!record.sessionOnly) await recordStore.savePoster(record.id,'winner',saved);
  } catch {
    record.archivePending = true;
    if (activeRecord === record) $('#save-status').textContent = '原海报暂未保存，回看时需要联网。';
  }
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
  const preview=phoneView.matches && draftPreviews.get(input);
  const ready=preview && preview.movies===catalog.movies && await preview.ready;
  if (generation!==task) return;
  const prepared=ready && preview.movies===catalog.movies ? ready : null;
  const ranked = prepared?.ranked || rankFilms(input.palette,catalog.movies,input.profile);
  const {movie:winner,distance,limited,missingColor} = ranked[0];
  const recommendations = prepared?.recommendations || similarPosters(winner);
  let mainPoster, winnerImage;
  try {
    mainPoster = prepared?.poster || await snapshot(winner);
    winnerImage = prepared?.image || await preparedImage(mainPoster);
  } catch {
    if (generation !== task) return;
    busy = '';
    updateForm('匹配海报加载失败，请重试。');
    return;
  }
  if (generation !== task) return;
  const record = {
    id: crypto.randomUUID ? crypto.randomUUID() : Date.now()+'-'+Math.random().toString(36).slice(2),
    created: Date.now(), ...input, distance, limited, missingColor,
    winner: mainPoster, recommendations, posterSchema: 2, demo: false
  };
  matchOrder(record,ranked);
  busy = '正在保存…';
  updateForm();
  const startEarly=phoneView.matches && !reduceMotion.matches;
  let premiere;
  if (startEarly) {
    clearToss();
    // Lay out the first result behind the fully opaque poster during its hold.
    // Navigation and focus still switch only after the animation has finished.
    premiere=playPosterPremiere(winnerImage,record.winner.title,()=>{
      if (generation!==task || activeRecord || !records.includes(record)) return;
      $('#home-view').hidden=true;
      $('#result-view').hidden=false;
      drawResult(record,winnerImage);
    });
    primePhonePoster(ranked[1]?.movie);
  }
  try { await recordStore.put(record); } catch { record.sessionOnly = true; }
  records.unshift(record);
  if (prepared && record.winner.poster.startsWith('./posters/')) archiveWinner(record);
  if (generation !== task) return;
  if (startEarly) await premiere;
  else if (!reduceMotion.matches) await playPosterPremiere(winnerImage, record.winner.title);
  if (generation === task) {
    openRecord(record.id, winnerImage);
    revealPhonePoster();
  }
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

$('#pick').onclick = () => {
  $('#file').click();
  warmPhoneParticles();
};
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
$('#library-search').oninput = event => { if (!event.isComposing) drawLibrary(); };
$('#library-search').addEventListener('compositionend', () => drawLibrary());
$('.library-filters').onsubmit = event => {
  event.preventDefault();
  drawLibrary();
  if (matchMedia('(pointer:coarse)').matches && document.activeElement === $('#library-search')) {
    $('#library-search').blur();
  }
  event.currentTarget.closest('.section-head').scrollIntoView({block:'start'});
};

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
