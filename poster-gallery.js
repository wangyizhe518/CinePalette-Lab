// Positions run around a continuous ring so both neighboring posters remain in view.
function mountPosterGallery(content, editions, first, title, isActive, onSelect) {
  const frame = content.querySelector('.film-frame');
  const gallery = frame.parentElement;
  const status = gallery.querySelector('.poster-status');
  const plotStatus = content.querySelector('.plot-status');
  const plotSwitch = content.querySelector('.plot-switch');
  const dockButtons = [...gallery.querySelectorAll('.poster-dock [data-step]')];
  const count = editions.length;
  const wrap = (index, length) => ((index % length) + length) % length;
  // A two-edition film needs two physical copies to show the same neighbor on both sides.
  const panels = (count === 2 ? editions.concat(editions) : editions).map(asset => {
    const node = document.createElement('div');
    node.className = 'poster-panel';
    node.setAttribute('aria-hidden','true');
    if (asset.width && asset.height) node.dataset.ratio = asset.width / asset.height;
    frame.prepend(node);
    return {asset,node};
  });
  const at = index => panels[wrap(index, panels.length)];
  const active = () => frame.isConnected && isActive();
  const gap = 12;
  let shown, requested = first, revision = 0, dragStart, stride;
  let ready = false, horizontal = false;
  const slide = spring(paint, value => {
    const index = value / 1000;
    if (ready && index === requested && active()) commit(index);
  });
  const finePointer = matchMedia('(hover:hover) and (pointer:fine)');
  const tilt = spring(value => {
    if (shown !== undefined) turn(at(shown).node, value);
  });
  let lastClick, pendingTurn, targetTurn, returnDistance = 0;
  const canTilt = () => !horizontal && frame.getAttribute('aria-busy') === 'false';

  // Let the spring advance before retargeting it, even with many mouse events per frame.
  function followPointer(amount) {
    targetTurn = amount;
    if (pendingTurn) return;
    pendingTurn = requestAnimationFrame(() => {
      pendingTurn = 0;
      tilt.to(targetTurn);
    });
  }

  function turn(node, amount) {
    if (!amount) {
      node.style.removeProperty('--poster-turn');
      return;
    }
    // A 10% depth slope at the outside edge. Allow for the nearer corner
    // of a wide poster while keeping its center on the carousel axis.
    const angle = Math.atan(amount / 1000);
    const scale = Number(node.dataset.ratio) >= 1 ? 1 - .04 * Math.abs(amount / 100) : 1;
    node.style.setProperty('--poster-turn', 'perspective(1000px) rotateY('+angle+'rad) scale('+scale+')');
  }

  if (count > 1) {
    frame.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || event.buttons || !finePointer.matches || reduceMotion.matches) return;
      if (!canTilt()) return;
      if (lastClick && Math.hypot(event.clientX-lastClick.x, event.clientY-lastClick.y) < 2) return;
      lastClick = null;
      // The frame stays fixed as the centered artwork turns underneath the pointer.
      const bounds = frame.getBoundingClientRect();
      const halfWidth = bounds.width / 2;
      const offset = (event.clientX - bounds.left - halfWidth) / halfWidth;
      followPointer(100 * Math.max(-1, Math.min(1, offset)));
    });
    frame.addEventListener('pointerleave', () => {
      lastClick = null;
      if (canTilt()) followPointer(0);
    });
  }

  function paint(value) {
    const position = value / 1000;
    panels.forEach(({node}, index) => {
      const offset = index - position - Math.round((index-position)/panels.length)*panels.length;
      node.style.visibility = Math.abs(offset) < 1.48 ? 'visible' : 'hidden';
      // Keep the carousel position independent of the hover perspective.
      node.style.translate = 'calc('+offset*100+'% + '+offset*gap+'px)';
      const edge = Math.max(-1, Math.min(1,offset));
      // Carry the actual hover angle into the slide, even if clicked mid-turn.
      if (tilt.value) {
        const centered = 1 - Math.abs(edge);
        if (node === at(shown).node) {
          // A quick opposite click can bring the departing poster back to center.
          const remaining = returnDistance ? Math.min(1, Math.abs(edge) / returnDistance) : 1;
          turn(node, tilt.value * centered * remaining);
        } else {
          turn(node, -Math.abs(tilt.value) * 2 * edge * centered);
        }
      } else if (node.style.getPropertyValue('--poster-turn')) {
        turn(node, 0);
      }
      node.style.opacity = 1 - Math.abs(edge)*.25;
      // Align portrait artwork to its visible edge as it moves away from center.
      node.style.setProperty('--poster-align', (50-edge*50)+'%');
    });
  }

  const mobile = phoneView.matches;
  const previews = mobile ? phoneImages.gallery(content.dataset.movie) : null;
  let sharpenTimer;

  async function firstFrame(panel) {
    if (mobile) {
      const data = (await previews)?.[panel.asset.version];
      if (data) {
        const image = new Image();
        image.src = 'data:image/webp;base64,'+data;
        try {
          await image.decode();
          panel.preview = true;
          return image;
        } catch { /* A missing preview can still use the original artwork. */ }
      }
    }
    return preparedImage(panel.asset);
  }

  function sharpen(panel) {
    clearTimeout(sharpenTimer);
    if (!panel.preview) return;
    sharpenTimer = setTimeout(async ()=>{
      const current = () => active() && at(requested)===panel && at(shown)===panel && panel.preview;
      if (!current()) return;
      try {
        const image = await preparedImage(panel.asset);
        if (!current()) return;
        image.alt = panel.image.alt;
        image.draggable = false;
        panel.node.replaceChildren(image);
        panel.image = image;
        panel.preview = false;
      } catch { /* Keep the decoded preview usable on an interrupted network. */ }
    },phoneImages.constrained() ? 350 : 160);
  }

  function load(panel) {
    if (!panel.loading) {
      panel.loading = firstFrame(panel).then(image => {
        image.alt = title+' 海报';
        image.draggable = false;
        panel.node.replaceChildren(image);
        panel.image = image;
        panel.node.dataset.ratio = image.naturalWidth / image.naturalHeight;
        return image;
      }).catch(error => { panel.loading = null; throw error; });
    }
    return panel.loading;
  }

  function neighbors(index) {
    for (const button of dockButtons) {
      const neighbor = at(index + Number(button.dataset.step));
      const preview = button.querySelector('img');
      preview.hidden = true;
      load(neighbor).then(image => {
        if (!active() || shown !== index) return;
        neighbor.thumb ||= thumbnail(image, 180);
        preview.src = neighbor.thumb;
        preview.hidden = false;
      }).catch(() => {}); // The full-size navigation action offers a retry on failure.
    }
  }

  function commit(index) {
    const panel = at(index);
    tilt.hold(0);
    if (shown !== undefined) {
      at(shown).node.classList.remove('film-image');
      at(shown).node.setAttribute('aria-hidden','true');
    }
    shown = index;
    panel.node.classList.add('film-image');
    panel.node.setAttribute('aria-hidden','false');
    const slot = wrap(index, count);
    const format = panel.image.naturalWidth >= panel.image.naturalHeight ? '横版' : '竖版';
    status.textContent = format+' · '+(slot+1)+' / '+count;
    frame.style.setProperty('--poster-tint', panel.asset.palette[0]?.hex || '#ccc');
    frame.setAttribute('aria-busy','false');
    plotStatus.hidden = true;
    onSelect(panel.asset, slot);
    if (mobile) sharpen(panel);
    if (count > 1) {
      for (const button of gallery.querySelectorAll('[data-step]')) button.hidden = false;
      neighbors(index);
      if (mobile && count > 3) {
        // Decode the next pair from the same bundle without fetching full posters.
        for (const offset of [-2,2]) {
          const neighbor = at(index+offset);
          previews.then(bundle=>{
            if (active() && bundle?.[neighbor.asset.version]) load(neighbor).catch(()=>{});
          });
        }
      }
    }
  }

  async function show(index, instant = false, speed) {
    const request = ++revision;
    cancelAnimationFrame(pendingTurn);
    pendingTurn = 0;
    if (instant || reduceMotion.matches) tilt.hold(0);
    else if (canTilt()) tilt.hold();
    returnDistance = index === shown ? Math.abs(slide.value / 1000 - shown) : 0;
    requested = index;
    ready = false;
    const panel = at(index);
    frame.setAttribute('aria-busy','true');
    if (!panel.image) {
      if (shown !== undefined) slide.to(shown*1000);
      status.textContent = '正在加载海报…';
      try { await load(panel); }
      catch {
        if (!active() || request !== revision) return;
        requested = shown ?? index;
        tilt.to(0);
        frame.setAttribute('aria-busy','false');
        status.textContent = '海报加载失败。';
        const retry = document.createElement('button');
        retry.textContent = '重试';
        retry.onclick = () => show(index);
        status.append(retry);
        plotStatus.replaceChildren('海报加载失败。', retry.cloneNode(true));
        plotStatus.lastChild.onclick = retry.onclick;
        plotStatus.hidden = false;
        return;
      }
    }
    if (!active() || request !== revision) return;
    ready = true;
    if (shown === undefined || instant || reduceMotion.matches) {
      slide.hold(index*1000);
      commit(index);
    } else slide.to(index*1000, speed);
  }

  function navigate(event) {
    const button = event.target.closest('[data-step]');
    if (!button || shown === undefined) return;
    lastClick = {x:event.clientX, y:event.clientY};
    show(requested + Number(button.dataset.step), event.detail === 0);
  }
  function arrowKey(event) {
    if (count < 2 || shown === undefined || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(requested + (event.key === 'ArrowLeft' ? -1 : 1), true);
  }
  gallery.onclick = plotSwitch.onclick = navigate;
  gallery.onkeydown = plotSwitch.onkeydown = content.querySelector('h1').onkeydown = arrowKey;

  // A recognized poster swipe consumes the native pan. Otherwise its momentum
  // can swallow the next tap on a thumbnail. Leave scrolling and pinch zoom native.
  frame.addEventListener('touchmove', event => {
    if (horizontal && event.touches.length === 1 && event.cancelable) event.preventDefault();
  }, {passive:false});
  trackDrag(frame, event => {
    if (event.pointerType !== 'touch' || count < 2 || shown === undefined) return false;
    horizontal = false;
    return true;
  }, (dx, dy) => {
    if (!horizontal) {
      if (Math.abs(dx) < 7 || Math.abs(dx) <= Math.abs(dy)) return;
      revision++;
      ready = false;
      horizontal = true;
      stride = at(shown).node.offsetWidth + gap;
      dragStart = slide.value + dx/stride*1000;
    }
    slide.hold(dragStart - dx/stride*1000);
  }, (speed, cancelled) => {
    if (!horizontal) return;
    horizontal = false;
    const anchor = Math.round(dragStart / 1000);
    const distance = slide.value/1000 - anchor - speed*150/stride;
    const step = !cancelled && Math.abs(distance) >= .23 ? Math.sign(distance) : 0;
    show(anchor + step, false, -speed*1000000/stride);
  });

  frame.classList.toggle('single', count === 1);
  at(first).node.classList.add('film-image');
  slide.hold(first*1000);
  show(first, true);
}
