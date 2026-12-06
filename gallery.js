'use strict';
(() => {
  const options = document.getElementById('artwork-options');
  const artworkFeedback = document.getElementById('artwork-feedback');
  const nowOnDevice = document.getElementById('gallery-on-device');
  const message = document.getElementById('gallery-message');
  const upload = document.getElementById('gallery-upload');
  const connect = document.getElementById('gallery-connect');
  const imageFile = document.getElementById('gallery-image');
  const imageEditor = document.getElementById('image-editor');
  const imagePreview = document.getElementById('image-preview');
  const imageName = document.getElementById('artwork-name');
  const imageFeedback = document.getElementById('image-feedback');
  const contain = document.getElementById('image-contain');
  const crop = document.getElementById('image-crop');
  const cropControls = document.getElementById('crop-controls');
  const cropSource = document.getElementById('crop-source');
  const cropX = document.getElementById('crop-x');
  const cropY = document.getElementById('crop-y');
  const cropZoom = document.getElementById('crop-zoom');
  const throughBridge = location.origin === new URL(connect.href).origin;
  const api = '/api/gallery';
  const libraryKey = 'tc002.gallery.pictures.v1';
  const cards = new Map(), known = new Map();
  let library = new Map(), deleted = new Set(), draft, bitmap, importGeneration = 0;
  let order = [], deviceOrder = [], drag, dragFrame;
  let edited = false, submitting = false, syncing = false;
  let snapshot = null, lastUpload = null, error = '', uploadGeneration = 0;

  function addCard(id, name, artwork) {
    if (deleted.has(id) || cards.has(id)) return;
    const card = document.createElement('div');
    card.className = 'artwork-card';
    const label = document.createElement('label');
    label.className = 'artwork-choice';
    const canvas = document.createElement('canvas');
    canvas.width = 46;
    canvas.height = 16;
    canvas.setAttribute('aria-hidden', 'true');
    const description = document.createElement('span');
    description.className = 'artwork-label';
    const choice = document.createElement('input');
    choice.type = 'checkbox';
    description.append(choice, name);
    label.append(canvas, description);
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'artwork-drag';
    handle.title = '拖动排序，或使用方向键';
    handle.setAttribute('aria-label', `移动《${name}》`);
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      const {pointerId, clientX: x, clientY: y} = event;
      drag = {id, card, pointerId, x, y, startX: x, startY: y};
      handle.setPointerCapture(pointerId);
    });
    handle.addEventListener('keydown', event => {
      const step = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1}[event.key];
      if (!step) return;
      event.preventDefault();
      const ids = galleryIds();
      moveCard(id, ids[ids.indexOf(id) + step]);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'artwork-delete';
    remove.title = '删除';
    remove.setAttribute('aria-label', `删除《${name}》`);
    const icon = document.createElement('span');
    icon.className = 'artwork-delete-icon';
    icon.setAttribute('aria-hidden', 'true');
    remove.append(icon);
    remove.addEventListener('click', () => deleteCard(id, name, card));
    card.append(label, handle, remove);
    options.append(card);
    Screen.preview(canvas, id, artwork);
    cards.set(id, {element: card, choice, handle, name});
  }
  function galleryIds() {
    const preferred = order.length ? order : deviceOrder;
    return [...new Set([...preferred, ...cards.keys()])].filter(id => cards.has(id));
  }
  function updatePreview() {
    const ids = galleryIds();
    let next = null;
    for (let index = ids.length - 1; index >= 0; index--) {
      const card = cards.get(ids[index]).element;
      if (card.nextElementSibling !== next) options.insertBefore(card, next);
      next = card;
    }
    const detail = {ids, custom: [...known.values()]};
    window.dispatchEvent(new CustomEvent('tc002:gallery', {detail}));
  }
  function orderedSelection(ids) {
    const visible = ids.filter(id => cards.has(id));
    const selected = new Set(visible);
    let index = 0;
    return galleryIds().map(id => selected.has(id) ? visible[index++] : id);
  }
  function rememberOrder(ids) {
    // Keep the positions of works that the bridge has yet to report.
    let index = 0;
    return [...new Set([...order, ...ids])].map(id => cards.has(id) ? ids[index++] : id);
  }
  function addKnown(items) {
    let changed = false;
    for (const item of items) {
      if (!TC002.validCustomArtwork(item) || deleted.has(item.id) || known.has(item.id)) continue;
      known.set(item.id, item);
      addCard(item.id, item.name, item);
      changed = true;
    }
    if (changed) updatePreview();
    return changed;
  }
  function writeLibrary(items, deletedIds, nextOrder = order) {
    localStorage.setItem(libraryKey, JSON.stringify({items: [...items.values()], deleted: [...deletedIds], order: nextOrder}));
    library = items;
    deleted = deletedIds;
    order = nextOrder;
  }
  function saveToLibrary(items, nextOrder) {
    const next = new Map(library);
    for (const item of items) if (!deleted.has(item.id)) next.set(item.id, item);
    writeLibrary(next, deleted, nextOrder);
    addKnown(items);
  }
  function deleteCard(id, name, card) {
    if (!window.confirm(`从这个浏览器的画廊删除《${name}》？`)) return;
    const next = new Map(library);
    next.delete(id);
    try {
      writeLibrary(next, new Set([...deleted, id]), order.filter(entry => entry !== id));
    } catch {
      artworkFeedback.textContent = '浏览器存储不可用，作品未删除。';
      return;
    }
    const neighbor = card.nextElementSibling ?? card.previousElementSibling;
    cards.delete(id);
    known.delete(id);
    card.remove();
    (neighbor?.querySelector('.artwork-delete') ?? imageFile).focus();
    edited = true;
    error = '';
    artworkFeedback.textContent = `已删除《${name}》。`;
    updatePreview();
    if (throughBridge) showStatus();
  }
  function moveCard(id, targetId) {
    const ids = galleryIds();
    const from = ids.indexOf(id), to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    try {
      writeLibrary(library, deleted, rememberOrder(ids));
    } catch {
      artworkFeedback.textContent = '浏览器存储不可用，顺序未保存。';
      return;
    }
    const {handle, name} = cards.get(id);
    const restoreFocus = document.activeElement === handle;
    edited = true;
    error = '';
    updatePreview();
    if (restoreFocus) handle.focus({preventScroll: true});
    artworkFeedback.textContent = `已将《${name}》移到第 ${to + 1} 位。`;
    if (throughBridge) showStatus();
  }
  function highlightDrop() {
    const hit = document.elementFromPoint(drag.x, drag.y)?.closest('.artwork-card');
    const target = hit?.parentElement === options && hit !== drag.card ? hit : null;
    if (target === drag.target) return;
    drag.target?.classList.remove('is-drop-target');
    drag.target = target;
    target?.classList.add('is-drop-target');
  }
  function trackDrag() {
    const edge = 56;
    const offset = drag.y < edge ? drag.y - edge : Math.max(0, drag.y - (window.innerHeight - edge));
    if (offset) window.scrollBy(0, Math.sign(offset) * Math.min(14, Math.abs(offset) / 4));
    highlightDrop();
    dragFrame = requestAnimationFrame(trackDrag);
  }
  function clearDrag() {
    drag?.card.classList.remove('is-dragging');
    drag?.target?.classList.remove('is-drop-target');
    cancelAnimationFrame(dragFrame);
    drag = null;
  }
  options.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.active || Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
    drag.active = true;
    drag.card.classList.add('is-dragging');
    trackDrag();
  });
  options.addEventListener('pointerup', event => {
    if (drag?.pointerId !== event.pointerId) return;
    const {id, active} = drag;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (active) highlightDrop();
    const target = drag.target;
    clearDrag();
    if (target) moveCard(id, [...cards.keys()].find(key => cards.get(key).element === target));
  });
  options.addEventListener('lostpointercapture', event => {
    if (drag?.pointerId === event.pointerId) clearDrag();
  });

  try {
    const saved = JSON.parse(localStorage.getItem(libraryKey) ?? '[]');
    if (Array.isArray(saved?.deleted)) deleted = new Set(saved.deleted);
    if (Array.isArray(saved?.order)) order = saved.order.filter(id => !deleted.has(id));
    const items = Array.isArray(saved) ? saved : saved?.items;
    if (Array.isArray(items)) {
      library = new Map(items.filter(TC002.validCustomArtwork).map(item => [item.id, item]));
    }
  } catch { /* The built-in artwork is available without browser storage. */ }
  TC002.artwork.forEach((name, id) => addCard(id, name));
  if (!addKnown([...GALLERY_EXAMPLES, ...library.values()])) updatePreview();

  const pick = ids => cards.forEach(({choice}, id) => { choice.checked = ids.includes(id); });
  const selected = () => galleryIds().filter(id => cards.get(id).choice.checked);
  const selectionFor = ids => ({ids, custom: ids.filter(id => known.has(id)).map(id => known.get(id))});
  pick(TC002.artwork.map((_, id) => id));

  const currentCrop = () => PixelArtwork.cropRegion(bitmap, cropX.valueAsNumber/1000, cropY.valueAsNumber/1000, cropZoom.valueAsNumber/100);
  function updateImagePreview() {
    if (!bitmap) return;
    const region = crop.checked ? currentCrop() : null;
    cropControls.hidden = !region;
    if (region) {
      cropX.disabled = bitmap.width - region.width < 0.001;
      cropY.disabled = bitmap.height - region.height < 0.001;
      PixelArtwork.showCrop(cropSource, bitmap, region);
    }
    draft = PixelArtwork.convert(bitmap, region);
    Screen.preview(imagePreview, null, draft);
  }

  function moveCrop(event) {
    const bounds = cropSource.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const region = currentCrop();
    const centerX = (event.clientX - bounds.left) / bounds.width * bitmap.width;
    const centerY = (event.clientY - bounds.top) / bounds.height * bitmap.height;
    const position = (center, size, original) => Math.round(1000 * Math.max(0, Math.min(1, (center - size/2) / (original - size))));
    if (!cropX.disabled) cropX.value = position(centerX, region.width, bitmap.width);
    if (!cropY.disabled) cropY.value = position(centerY, region.height, bitmap.height);
    updateImagePreview();
  }

  for (const mode of [contain, crop]) mode.addEventListener('change', updateImagePreview);
  for (const range of [cropX, cropY, cropZoom]) range.addEventListener('input', updateImagePreview);
  cropSource.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !bitmap) return;
    cropSource.setPointerCapture(event.pointerId);
    moveCrop(event);
  });
  cropSource.addEventListener('pointermove', event => {
    if (bitmap && cropSource.hasPointerCapture(event.pointerId)) moveCrop(event);
  });

  imageFile.addEventListener('change', async () => {
    const generation = ++importGeneration;
    const file = imageFile.files[0];
    draft = undefined;
    bitmap?.close();
    bitmap = undefined;
    imageEditor.hidden = true;
    imageFeedback.textContent = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      imageFeedback.textContent = '请选择不超过 20 MB 的图片。';
      return;
    }
    imageFeedback.textContent = '正在转换图片…';
    try {
      const decoded = await createImageBitmap(file);
      if (generation !== importGeneration) { decoded.close(); return; }
      bitmap = decoded;
      contain.checked = true;
      cropX.value = cropY.value = 500;
      cropZoom.value = 100;
      const basename = file.name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      imageName.value = [...basename].slice(0, 24).join('') || '新像素画';
      imageEditor.hidden = false;
      updateImagePreview();
      imageFeedback.textContent = '46×16 像素预览';
    } catch {
      if (generation === importGeneration) imageFeedback.textContent = '无法读取这张图片。可以换用 PNG、JPEG 或 WebP。';
    }
  });
  document.getElementById('image-save').addEventListener('click', () => {
    if (!draft) return;
    const name = imageName.value.trim();
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    const item = {id, name, ...draft};
    if (!TC002.validCustomArtwork(item)) {
      imageFeedback.textContent = '请输入 1–48 个字符的作品名称。';
      imageName.focus();
      return;
    }
    try {
      saveToLibrary([item]);
    } catch {
      imageFeedback.textContent = '浏览器存储不可用，图片未保存。';
      return;
    }
    cards.get(id).choice.checked = true;
    edited = true;
    error = '';
    draft = undefined;
    bitmap.close();
    bitmap = undefined;
    imageFile.value = '';
    imageEditor.hidden = true;
    imageFeedback.textContent = '已保存到此浏览器的画廊。';
    if (throughBridge) showStatus();
  });

  if (!throughBridge) {
    message.textContent = '预览后可前往本机桥接页面上传。';
    let checking = false;
    connect.addEventListener('click', async event => {
      event.preventDefault();
      if (checking) return;
      const selection = selectionFor(selected());
      if (!TC002.validArtwork(selection.ids, selection.custom)) {
        message.textContent = '每次最多可向真机上传 24 幅自定义作品。';
        return;
      }
      const destination = new URL(connect.href);
      destination.hash = 'art=' + encodeURIComponent(JSON.stringify(selection));
      checking = true;
      message.textContent = '正在连接本机 TC002 桥接器…';
      const reachable = await new Promise(resolve => {
        const probe = new Image();
        const finish = available => {
          clearTimeout(timeout);
          probe.onload = probe.onerror = null;
          resolve(available);
        };
        const timeout = setTimeout(() => finish(false), 2500);
        probe.onload = () => finish(true);
        probe.onerror = () => finish(false);
        probe.src = new URL('/tomato-10x11.svg', destination).href;
      });
      checking = false;
      if (reachable) location.assign(destination);
      else message.textContent = '本机上传服务未响应。请启动支持画廊上传的 TC002 桥接器后重试。';
    });
    return;
  }

  connect.hidden = true;
  upload.hidden = false;
  if (location.hash.startsWith('#art=')) {
    const fragment = location.hash.slice(5);
    try {
      const selection = /^(?:[0-2](?:,[0-2])*)?$/.test(fragment)
        ? {ids: fragment ? fragment.split(',').map(Number) : [], custom: []}
        : JSON.parse(decodeURIComponent(fragment));
      if (TC002.validArtwork(selection.ids, selection.custom)) {
        const items = selection.custom ?? [];
        addKnown(items);
        const nextOrder = rememberOrder(orderedSelection(selection.ids));
        try { saveToLibrary(items, nextOrder); } catch { order = nextOrder; }
        updatePreview();
        pick(selection.ids);
        edited = true;
      }
    } catch { /* An invalid link does not change the selection. */ }
    history.replaceState(null, '', '#gallery-controls');
    document.getElementById('gallery-controls').scrollIntoView();
  }

  function showStatus() {
    const device = snapshot?.device;
    const pending = snapshot?.pending;
    const ids = selected();
    const baseline = pending?.ids ?? device?.ids;
    const differs = !baseline || ids.length !== baseline.length || ids.some((id, index) => id !== baseline[index]);
    const overLimit = ids.filter(id => known.has(id)).length > TC002.maxCustomArtwork;
    upload.disabled = submitting || !device || !differs || overLimit;
    upload.textContent = ids.length ? '上传所选' : '清空真机画廊';
    nowOnDevice.textContent = device ? '真机当前 · ' + (device.ids.map(id =>
      device.custom?.find(item => item.id === id)?.name ?? known.get(id)?.name ?? TC002.artwork[id]).join('、') || '空画廊') : '';
    if (submitting) message.textContent = '正在提交选图…';
    else if (error) message.textContent = error;
    else if (!device) message.textContent = '等待支持画廊上传的 TC002 连接。';
    else if (overLimit) message.textContent = '每次最多可向真机上传 24 幅自定义作品。';
    else if (pending) message.textContent = '正在上传，等待 TC002 确认保存。';
    else if (lastUpload && device.revision === lastUpload.revision) message.textContent = 'TC002 已确认保存。';
    else message.textContent = '上传后，所选作品会替换真机画廊的播放列表。';
  }

  async function refresh() {
    if (syncing || submitting) return;
    syncing = true;
    const generation = uploadGeneration;
    try {
      const response = await fetch(api, {signal: AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error();
      const incoming = await response.json();
      if (generation !== uploadGeneration) return;
      snapshot = incoming;
      addKnown(snapshot.device?.custom ?? []);
      addKnown(snapshot.pending?.custom ?? []);
      const ids = snapshot.pending?.ids ?? snapshot.device?.ids;
      if (!edited && ids) {
        pick(ids);
        if (!order.length) {
          const current = galleryIds();
          deviceOrder = orderedSelection(ids);
          if (deviceOrder.some((id, index) => id !== current[index])) updatePreview();
        }
      }
    } catch {
      if (generation === uploadGeneration) snapshot = null;
    } finally {
      syncing = false;
      showStatus();
    }
  }

  options.addEventListener('change', () => {
    edited = true;
    error = '';
    showStatus();
  });
  upload.addEventListener('click', async () => {
    const ids = selected();
    submitting = true;
    uploadGeneration++;
    error = '';
    showStatus();
    try {
      const response = await fetch(api, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(selectionFor(ids)), signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw new Error();
      lastUpload = await response.json();
      edited = JSON.stringify(selected()) !== JSON.stringify(ids);
      snapshot = {...snapshot, pending: lastUpload};
    } catch {
      error = '选图提交未获确认，请检查连接后重试。';
    } finally {
      submitting = false;
      showStatus();
      refresh();
    }
  });
  showStatus();
  refresh();
  setInterval(refresh, 2000);
})();
