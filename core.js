'use strict';

const TC002 = (() => {
  const FOCUS = 25 * 60000, BREAK = 5 * 60000, CONFIRM = 5000, HOLD = 700;
  const wrap = (value, length) => (value % length + length) % length;
  const pages = ['日期时间与天气','番茄钟','倒计时','秒表','像素画廊','设置'];
  const artwork = ['日落山脊','游鱼动图','月下群山'];
  const artworkWidth = 46, artworkHeight = 16, maxCustomArtwork = 24;

  function validCustomArtwork(item) {
    return item && typeof item === 'object' && Object.keys(item).length === 4 &&
      typeof item.id === 'string' && item.id.length === 32 && /^[0-9a-f]{32}$/.test(item.id) &&
      typeof item.name === 'string' && item.name.length <= 48 && item.name.trim() && !/[\u0000-\u001f\u007f]/.test(item.name) &&
      Array.isArray(item.palette) && item.palette.length > 0 && item.palette.length <= 16 &&
      item.palette.every(color => typeof color === 'string' && color.length === 6 && /^[0-9a-f]{6}$/.test(color)) &&
      typeof item.pixels === 'string' && item.pixels.length === artworkWidth * artworkHeight &&
      /^[0-9a-f]+$/.test(item.pixels) && [...item.pixels].every(pixel => parseInt(pixel,16) < item.palette.length);
  }
  function validArtwork(ids, custom = []) {
    if (!Array.isArray(ids) || !Array.isArray(custom) || custom.length > maxCustomArtwork ||
        ids.length > artwork.length + custom.length || new Set(ids).size !== ids.length ||
        !custom.every(validCustomArtwork)) return false;
    const customIds = new Set(custom.map(item => item.id));
    return customIds.size === custom.length && custom.every(item => ids.includes(item.id)) &&
      ids.every(id => (Number.isInteger(id) && id >= 0 && id < artwork.length) || customIds.has(id));
  }

  function lamp({connected, snapshot, fresh, tasks}) {
    if (!connected || !snapshot || !fresh || !tasks.length) return 'off';
    if (tasks.includes('waiting')) return 'yellow';
    if (tasks.includes('running')) return 'red';
    return tasks.every(t => t === 'ready') ? 'green' : 'off';
  }

  // The press belongs to one source and one page until release or cancellation.
  class Press {
    constructor(dispatch) { this.dispatch = dispatch; }
    down(source, now) {
      if (!this.active) this.active = {source, at: now, held: false};
    }
    tick(now) {
      if (this.active && !this.active.held && now >= this.active.at + HOLD) {
        this.active.held = true;
        this.dispatch('long');
      }
    }
    up(source, now) {
      if (this.active?.source !== source) return;
      this.tick(now);
      const short = !this.active.held;
      this.cancel();
      if (short) this.dispatch('short');
    }
    cancel() { this.active = null; }
  }

  class Device {
    constructor({clock, id, records = [], save = () => {}, onPhaseEnd = () => {}, artCount = artwork.length,
      artworkIds = artwork.slice(0, artCount).map((_, index) => index), customArtwork = []}) {
      Object.assign(this, {clock, id, records, save, onPhaseEnd, page: 0, online: false});
      this.pomo = {state: 'ready', confirm: null};
      this.timer = {state: 'set', fields: [0, 0, 0], selected: 0};
      this.watch = {running: false, elapsed: 0};
      this.gallery = {ids: artworkIds.slice(), custom: new Map(customArtwork.map(item => [item.id, item])),
        index: 0, auto: false, since: clock(), noticeUntil: 0};
      this.settings = {selected: 'volume', editing: false, volume: 5, brightness: 10};
    }
    get artCount() { return this.gallery.ids.length; }
    setGallery(ids, customArtwork = []) {
      const g = this.gallery;
      const current = g.ids[g.index];
      g.ids = ids.slice();
      g.custom = new Map(customArtwork.map(item => [item.id, item]));
      g.index = Math.max(0, g.ids.indexOf(current));
      g.since = this.clock();
      g.noticeUntil = 0;
    }
    tick(now = this.clock()) {
      const p = this.pomo, t = this.timer, g = this.gallery;
      if (['focus','break'].includes(p.state) && now >= p.end) {
        const focus = p.state === 'focus';
        p.state = focus ? 'awaitBreak' : 'ready';
        p.confirm = null;
        this.onPhaseEnd(focus ? 'focus' : 'break');
      }
      if (p.confirm !== null && now >= p.confirm) p.confirm = null;
      if (t.state === 'run' && now >= t.end) {
        t.state = 'done';
        t.noticeUntil = t.end + 2000;
        this.onPhaseEnd('countdown');
      }
      if (this.page === 4 && g.auto && this.artCount) {
        const steps = Math.floor((now - g.since) / 8000);
        g.index = wrap(g.index + steps, this.artCount);
        g.since += steps * 8000;
      }
    }
    // In-process successful acknowledgement only. No external transport.
    sync() {
      if (this.online && this.records.some(r => !r.synced)) {
        this.records.forEach(r => { r.synced = true; });
        this.save(this.records);
      }
    }
    navigate(delta) {
      this.tick();
      this.page = wrap(this.page + delta, pages.length);
      this.settings.editing = false;
      if (this.page === 4) this.gallery.since = this.clock();
    }
    preset() {
      const [h,m,s] = this.timer.fields;
      return ((h * 60 + m) * 60 + s) * 1000;
    }
    remaining(now = this.clock()) {
      const t = this.timer;
      if (t.state === 'run') return Math.max(0, t.end - now);
      if (t.state === 'paused') return t.left;
      return t.state === 'done' ? 0 : this.preset();
    }
    elapsed(now = this.clock()) {
      const w = this.watch;
      return Math.min(359999000, w.elapsed + (w.running ? now - w.start : 0));
    }
    input(action) {
      const now = this.clock();
      this.tick(now);
      if (this.page === 1) this.pomodoro(action, now);
      if (this.page === 2) this.countdown(action, now);
      if (this.page === 5) {
        const s = this.settings;
        if (action === 'short') s.editing = !s.editing;
        else if (typeof action === 'number') {
          if (s.editing) {
            const min = s.selected === 'volume' ? 0 : 1;
            s[s.selected] = Math.max(min, Math.min(10, s[s.selected] + action));
          } else if (action % 2) s.selected = s.selected === 'volume' ? 'brightness' : 'volume';
        }
      }
      if (this.page === 3) {
        const w = this.watch;
        if (action === 'short') {
          w.elapsed = this.elapsed(now);
          w.start = now;
          w.running = !w.running;
        } else if (action === 'long' && !w.running) w.elapsed = 0;
      }
      if (this.page === 4) {
        const g = this.gallery;
        if (action === 'short') {
          g.auto = !g.auto;
          g.noticeUntil = now + 1500;
        }
        if (this.artCount && typeof action === 'number') g.index = wrap(g.index + action, this.artCount);
        if (action !== 'long') g.since = now;
      }
    }
    pomodoro(action, now) {
      const p = this.pomo;
      if (action === 'long' && p.state !== 'ready') {
        p.confirm = p.state === 'awaitBreak' && p.confirm !== null ? null : now + CONFIRM;
      }
      if (action !== 'short') return;
      const duration = p.state === 'awaitBreak' ? Math.floor((FOCUS + now - p.end) / 1000) : null;
      if (p.confirm !== null) {
        p.state = 'ready';
        p.confirm = null;
      } else if (p.state === 'ready' || p.state === 'awaitBreak') {
        p.state = p.state === 'ready' ? 'focus' : 'break';
        if (p.state === 'focus') p.id = this.id();
        p.end = now + (p.state === 'focus' ? FOCUS : BREAK);
      }
      if (duration !== null) {
        this.records.push({id: p.id, completed: now, duration, synced: false});
        this.save(this.records);
        this.sync();
      }
    }
    countdown(action, now) {
      const t = this.timer;
      if (t.state === 'run' || t.state === 'paused') {
        if (action === 'long') t.state = 'set';
        else if (action === 'short' && t.state === 'run') {
          t.left = this.remaining(now);
          t.state = 'paused';
        } else if (action === 'short') {
          t.end = now + t.left;
          t.state = 'run';
        }
        return;
      }
      if (action === 'long') {
        if (this.preset()) { t.end = now + this.preset(); t.state = 'run'; }
        return;
      }
      t.state = 'set';
      if (action === 'short') t.selected = (t.selected + 1) % 3;
      else if (typeof action === 'number') {
        const i = t.selected;
        t.fields[i] = Math.min(i === 0 ? 99 : 59, Math.max(0, t.fields[i] + action));
      }
    }
  }
  return {Device, Press, lamp, pages, artwork, artworkWidth, artworkHeight, maxCustomArtwork,
    validArtwork, validCustomArtwork, FOCUS, BREAK, CONFIRM, HOLD};
})();
if (typeof module !== 'undefined') module.exports = TC002;
