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

  function load(card, high) {
    const placeholder = card.querySelector('img[data-src]');
    if (!placeholder || loading.has(placeholder)) return;
    loading.add(placeholder);
    const img = new Image();
    img.className = 'poster-image';
    img.alt = placeholder.alt;
    img.decoding = 'async';
    img.fetchPriority = high ? 'high' : 'low';
    img.src = './posters/mobile/'+card.dataset.id+'.jpg?v='+placeholder.dataset.version.slice(0,10);
    img.decode().then(()=>{
      if (!placeholder.isConnected || abort.signal.aborted) return;
      const link = placeholder.parentElement;
      placeholder.replaceWith(img);
      link.dataset.ready = 'true';
    }).catch(()=>{
      if (placeholder.isConnected && !abort.signal.aborted) loadCard(placeholder,null);
    });
  }

  function paint(row, left, direction) {
    const first = Math.floor(left/row.step);
    const last = Math.ceil((left+row.width)/row.step);
    const key = first+':'+last+':'+direction;
    if (row.range !== key) {
      row.range = key;
      // Give visible cards priority over the next two in the direction of travel.
      for (let i=first; i<last; i++) if (row.cards[i]) load(row.cards[i],visible.has(row));
      for (const i of [first-1,last,direction>0 ? last+1 : first-2]) {
        if (row.cards[i]) load(row.cards[i],false);
      }
    }
    // Translation is subpixel. At 32 px/s, recalculating 3D corners for every
    // fractional pixel on high refresh displays adds work without visible gain.
    if (row.lastLeft===null || Math.abs(row.lastLeft-left)>=.75) project(row,left);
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

  function mount(row) {
    const {node,track,items} = row;
    const width = node.clientWidth;
    if (!width || !row.near) return;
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
    Object.assign(row,{mounted:true,step,pad,width,cardWidth,range:null,lastLeft:null,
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
  },{rootMargin:'540px 0px'});
  const inView=new IntersectionObserver(entries=>{
    for (const e of entries) {
      const row=rows.get(e.target);
      row.track.classList.toggle('in-view',e.isIntersecting);
      if (e.isIntersecting) {
        row.near=true;
        visible.add(row);
        mount(row);
      } else visible.delete(row);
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
  document.addEventListener('visibilitychange',wake,options);
  return ()=>{
    abort.abort();
    cancelAnimationFrame(frame);
    nearby.disconnect();
    inView.disconnect();
    resize.disconnect();
  };
}
