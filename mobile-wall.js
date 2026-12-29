// Native touch scrolling controls inertia. Between gestures a translated track
// supplies fractional pixels; the native offset only needs occasional rebasing.
function mountPhoneWall(library, searching, pause, project) {
  const abort = new AbortController();
  const options = {signal:abort.signal, passive:true};
  const rows = new Map();
  const visible = new Set();
  const loading = new WeakSet();
  const canLoop = !searching && !reduceMotion.matches;
  let frame = 0, previous = 0;

  let running = 0, queued = false, retry;

  // Rebuild the next requests from current visibility so a fast vertical fling
  // cannot leave old rows queued ahead of the new viewport.
  function schedule() {
    if (queued || abort.signal.aborted) return;
    queued = true;
    requestAnimationFrame(drain);
  }
  function drain() {
    queued = false;
    if (abort.signal.aborted || !visible.size || document.hidden) return;
    if (importing || busy || cancelPremiere) {
      clearTimeout(retry);
      retry = setTimeout(schedule,180);
      return;
    }
    const slow = phoneImages.constrained();
    const limit = slow ? 4 : 6;
    const candidates = [];
    for (const row of visible) {
      if (!row.mounted) continue;
      for (let i=row.first; i<row.last; i++) candidates.push([row,i,true]);
    }
    for (const row of visible) {
      if (!row.mounted) continue;
      const ahead = row.forward ? row.last : row.first-1;
      candidates.push([row,ahead,false]);
      if (!slow) candidates.push([row,row.forward ? row.first-1 : row.last,false]);
    }
    for (const [row,index,high] of candidates) {
      if (running >= limit || (!high && running >= (slow ? 1 : 2))) break;
      const card = row.cards[index];
      const placeholder = card?.querySelector('img[data-src]');
      if (!placeholder || loading.has(placeholder)) continue;
      loading.add(placeholder);
      running++;
      load(card,placeholder,high,row.step).finally(()=>{
        running--;
        schedule();
      });
    }
  }

  async function load(card,placeholder,high,width) {
    try {
      const img = await phoneImages.cover(card.dataset.id,placeholder.dataset.version,high,width);
      if (!placeholder.isConnected || abort.signal.aborted) return;
      img.className = 'poster-image';
      img.alt = placeholder.alt;
      const link = placeholder.parentElement;
      placeholder.replaceWith(img);
      link.dataset.ready = 'true';
    } catch {
      if (placeholder.isConnected && !abort.signal.aborted) await loadCard(placeholder,null);
    }
  }

  function paint(row, left, direction) {
    const first = Math.floor(left/row.step);
    const last = Math.ceil((left+row.width)/row.step);
    if (row.first!==first || row.last!==last || row.forward!==(direction>0)) {
      row.first=first;
      row.last=last;
      row.forward=direction>0;
      schedule();
    }
    // Translation is subpixel. At 32 px/s, recalculating 3D corners for every
    // fractional pixel on high refresh displays adds work without visible gain.
    if (row.lastLeft!==null && Math.abs(row.lastLeft-left)<.75) return;
    project(row,left);

    // Smoothly hand the color from one poster to the next, in either direction.
    const center = left + row.width/2;
    for (let i=Math.max(0,first); i<Math.min(last,row.faces.length); i++) {
      const distance = Math.abs(i*row.step + row.cardWidth/2 - center);
      const t = Math.min(1,Math.max(0,(distance/row.step - .08)/.84));
      const fade = t*t*(3-2*t);
      row.faces[i].style.setProperty('--poster-fade',fade.toFixed(3));
    }
  }

  function place(row, position, force=false) {
    if (force || Math.abs(position-row.native)>=row.step) {
      row.node.scrollLeft = position;
      row.native = row.node.scrollLeft;
    }
    row.left = position;
    row.shift = row.native-position;
    row.track.style.transform = row.shift ? 'translate3d('+row.shift+'px,0,0)' : '';
    paint(row,position,row.direction);
  }

  function removeCopies(row) {
    row.track.querySelectorAll('[aria-hidden="true"].film').forEach(card=>card.remove());
    row.track.style.transform='';
    row.mounted=false;
    row.faces=row.cards=null;
  }

  function loadPlaceholders(row) {
    const year = Number(row.items[0].querySelector('time').textContent);
    if (year>=2000) return;
    const name = 'previews-'+Math.floor(year/10)*10;
    if (document.getElementById(name)) return;
    const link = document.createElement('link');
    link.id = name;
    link.media = phoneView.media;
    link.rel = 'stylesheet';
    link.fetchPriority = 'low';
    link.href = './posters/mobile/'+name+'.css?rev=phone-images';
    link.onerror = () => link.remove();
    document.head.append(link);
  }

  function mount(row) {
    const {node,track,items} = row;
    const width = node.clientWidth;
    if (!width || !row.near) return;
    loadPlaceholders(row);
    const cardWidth = items[0].getBoundingClientRect().width;
    const step = cardWidth+parseFloat(getComputedStyle(track).columnGap);
    if (!step || (row.mounted && row.width===width && row.step===step)) return;
    if (row.mounted) removeCopies(row);
    const pad = row.loop ? Math.ceil(width/step)+1 : 0;
    const count = items.length;
    function copy(index) {
      const card = items[(index%count+count)%count].cloneNode(true);
      card.setAttribute('aria-hidden','true');
      const link=card.querySelector('a');
      if (link) { link.tabIndex=-1; link.dataset.copy=String(index); }
      return card;
    }
    if (pad) {
      track.prepend(...Array.from({length:pad},(_,i)=>copy(i-pad)));
      track.append(...Array.from({length:pad},(_,i)=>copy(count+i)));
    }
    Object.assign(row,{mounted:true,step,pad,width,cardWidth,first:null,lastLeft:null,
      cards:Array.from(track.children),faces:track.querySelectorAll('.wall-face'),
      overflow:!!pad || count*step-(step-cardWidth)>width});
    row.phase = row.loop ? (row.phase%count+count)%count : Math.min(row.phase,(node.scrollWidth-width)/step);
    place(row,(pad+row.phase)*step,true);
  }

  function wake() {
    if (!frame && !document.hidden && !wallPaused && canLoop && visible.size) frame=requestAnimationFrame(tick);
  }
  function tick(now) {
    frame=0;
    if (previous && now-previous<7.8) { wake(); return; }
    const dt=previous ? Math.min((now-previous)/1000,.05) : 0;
    previous=now;
    if (wallPaused || document.hidden) return;
    if (!cancelPremiere && !$('#history').open) {
      for (const row of visible) {
        if (!row.mounted || !row.loop || row.held || row.focused || now<row.resume) continue;
        const speed = Math.min(1,(now-row.resume)/260);
        const count = row.items.length;
        row.phase = ((row.phase + row.direction*32*speed*dt/row.step)%count+count)%count;
        place(row,(row.pad+row.phase)*row.step);
      }
    }
    wake();
  }
  pause.onclick=()=>{
    wallPaused=!wallPaused;
    pause.setAttribute('aria-pressed',String(wallPaused));
    pause.textContent=wallPaused ? '继续滚动' : '暂停滚动';
    previous=0;
    wake();
  };
  const nearby=new IntersectionObserver(entries=>{
    for (const e of entries) {
      const row=rows.get(e.target);
      row.near=e.isIntersecting;
      if (row.near) mount(row);
      else if (row.mounted && !row.focused && !row.held) removeCopies(row);
    }
  },{rootMargin:'260px 0px'});
  const inView=new IntersectionObserver(entries=>{
    for (const e of entries) {
      const row=rows.get(e.target);
      row.track.classList.toggle('in-view',e.isIntersecting);
      if (e.isIntersecting) {
        row.near=true;
        visible.add(row);
        mount(row);
      } else visible.delete(row);
      schedule();
    }
    wake();
  });
  const resize=new ResizeObserver(entries=>{
    for(const entry of entries) mount(rows.get(entry.target));
  });
  library.querySelectorAll('.wall-row').forEach((node,i)=>{
    const items=Array.from(node.children);
    const track=document.createElement('div');
    track.className='wall-track';
    track.append(...items);
    node.append(track);
    const row={node,items,track,phase:0,direction:i%2 ? -1:1,loop:canLoop && items.length>1,resume:-Infinity};
    rows.set(node,row);
    nearby.observe(node);
    inView.observe(node);
    resize.observe(node);
    node.addEventListener('focusin',()=>{row.focused=node.matches(':has(:focus-visible)')},options);
    node.addEventListener('focusout',()=>{row.focused=false},options);
    node.addEventListener('touchstart',()=>{
      row.held=true;
      row.dragged=false;
      if (row.mounted && row.shift) place(row,row.left,true);
    },options);
    function release() {
      row.held=false;
      if (row.dragged) row.resume=performance.now()+800;
    }
    node.addEventListener('touchend',release,options);
    node.addEventListener('touchcancel',release,options);
    node.addEventListener('scrollend',()=>{
      if (!row.mounted || !row.loop || row.held || !row.dragged) return;
      const count=items.length;
      if (row.phase>=0 && row.phase<count) return;
      row.phase=(row.phase%count+count)%count;
      place(row,(row.pad+row.phase)*row.step,true);
    },options);
    node.addEventListener('scroll',()=>{
      if (!row.mounted) return;
      const native=node.scrollLeft;
      if (native===row.native) return;
      const direction=Math.sign(native-row.native);
      row.dragged=true;
      row.native=native;
      row.left=native-row.shift;
      row.phase=row.left/row.step-row.pad;
      row.resume=performance.now()+800;
      paint(row,row.left,direction);
    },options);
  });
  document.addEventListener('visibilitychange',()=>{ wake(); schedule(); },options);
  return ()=>{
    abort.abort();
    clearTimeout(retry);
    cancelAnimationFrame(frame);
    nearby.disconnect();
    inView.disconnect();
    resize.disconnect();
  };
}
