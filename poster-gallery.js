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
  let ready = false;
  const slide = spring(paint, value => {
    const index = value / 1000;
    if (ready && index === requested && active()) commit(index);
  });

  function paint(value) {
    const position = value / 1000;
    panels.forEach(({node}, index) => {
      const offset = index - position - Math.round((index-position)/panels.length)*panels.length;
      node.style.visibility = Math.abs(offset) < 1.48 ? 'visible' : 'hidden';
      node.style.transform = 'translateX(calc('+offset*100+'% + '+offset*gap+'px))';
      const edge = Math.max(-1, Math.min(1,offset));
      node.style.opacity = 1 - Math.abs(edge)*.25;
      // Align portrait artwork to its visible edge as it moves away from center.
      node.style.setProperty('--poster-align', (50-edge*50)+'%');
    });
  }

  function load(panel) {
    if (!panel.loading) {
      panel.loading = preparedImage(panel.asset).then(image => {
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
    if (count > 1) {
      for (const button of gallery.querySelectorAll('[data-step]')) button.hidden = false;
      neighbors(index);
    }
  }

  async function show(index, instant = false, speed) {
    const request = ++revision;
    requested = index;
    ready = false;
    const panel = at(index);
    if (!panel.image) {
      if (shown !== undefined) slide.to(shown*1000);
      frame.setAttribute('aria-busy','true');
      status.textContent = '正在加载海报…';
      try { await load(panel); }
      catch {
        if (!active() || request !== revision) return;
        requested = shown ?? index;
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
    if (button && shown !== undefined) show(requested + Number(button.dataset.step), event.detail === 0);
  }
  function arrowKey(event) {
    if (count < 2 || shown === undefined || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(requested + (event.key === 'ArrowLeft' ? -1 : 1), true);
  }
  gallery.onclick = plotSwitch.onclick = navigate;
  gallery.onkeydown = plotSwitch.onkeydown = content.querySelector('h1').onkeydown = arrowKey;

  let horizontal = false;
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
