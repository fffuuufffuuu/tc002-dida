'use strict';
(() => {
  const el = id => document.getElementById(id);
  for (const sample of Screen.weatherSamples) el('weather').add(new Option(sample.label));
  const key = 'tc002.v021.completed';
  function warn() { el('storage').textContent = '本地记录存储不可用，本次会话仍可计时。'; }
  let records = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(saved)) throw new Error();
    records = saved;
  } catch { warn(); }
  let advance = 0;
  let galleryLoaded = false;
  const simulatedBattery = 75;
  const origin = Date.now() - performance.now();
  const clock = () => origin + performance.now() + advance;
  const device = new TC002.Device({
    clock, id: () => crypto.randomUUID(), records,
    onPhaseEnd: phase => {
      const level = device.settings.volume;
      if (phase === 'countdown') startCountdownAlarm(level);
      else playNotes(level,phase === 'focus' ? [523,659,784,880,988,1047] : [1047,988,880,784,659,523],0.48,0.36);
    },
    save: list => { try { localStorage.setItem(key,JSON.stringify(list)); } catch { warn(); } }
  });
  const names = TC002.pages;
  let audio;
  function enableAudio() {
    if (!window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(()=>{});
  }
  function playNotes(level,frequencies,spacing = 0.22,duration = 0.16) {
    if (!level || !audio) return;
    const base = audio.currentTime;
    frequencies.forEach((frequency,i) => {
      const tone = audio.createOscillator(), gain = audio.createGain();
      const start = base + i * spacing;
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0,start);
      gain.gain.linearRampToValueAtTime(level * 0.012,start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001,start + duration);
      tone.connect(gain).connect(audio.destination);
      tone.start(start); tone.stop(start + duration + 0.01);
    });
  }
  let alarm = null, alarmDeadline = 0, alarmBuffer;
  function stopCountdownAlarm() {
    if (!alarm) return;
    alarm.stop();
    alarm.disconnect();
    alarm = null;
  }
  function startCountdownAlarm(level) {
    stopCountdownAlarm();
    if (!level || !audio) return;
    // Loop on the audio clock so the silence between groups survives UI timer throttling.
    if (!alarmBuffer) {
      const rate = audio.sampleRate;
      alarmBuffer = audio.createBuffer(1,rate*3,rate);
      const samples = alarmBuffer.getChannelData(0);
      for (const offset of [0,0.22,0.44]) {
        const first = Math.round(offset*rate);
        for (let i=0;i<Math.floor(0.16*rate);i++) {
          const t = i/rate;
          const envelope = Math.min(1,t/0.01,(0.16-t)/0.02);
          samples[first+i] = Math.sin(2*Math.PI*780*t)*envelope;
        }
      }
    }
    const source = audio.createBufferSource(), gain = audio.createGain();
    source.buffer = alarmBuffer;
    source.loop = true;
    gain.gain.value = level*0.012;
    source.connect(gain).connect(audio.destination);
    source.onended = () => {
      source.disconnect(); gain.disconnect();
      if (alarm === source) alarm = null;
    };
    alarm = source;
    alarmDeadline = clock()+300000;
    const start = audio.currentTime;
    source.start(start); source.stop(start+300);
  }
  // Acknowledge on press, including during the gap. Keep the button's usual action.
  window.addEventListener('keydown',e => { if (!e.repeat) stopCountdownAlarm(); },true);
  for (const type of ['pointerdown','click']) {
    window.addEventListener(type,e => { if (e.target.closest('button')) stopCountdownAlarm(); },true);
  }
  const samples = {
    mixed:['running','waiting'], busy:['running'], idle:['ready'], empty:[]
  };
  function render() {
    const now = clock();
    device.tick(now);
    if (alarm && now >= alarmDeadline) stopCountdownAlarm();
    const s = el('bridge').value;
    const light = TC002.lamp({connected:s!=='offline', snapshot:s!=='initial', fresh:s!=='stale', tasks:samples[s] ?? ['ready']});
    const date = new Date(Date.now() + advance);
    const displayTime = {
      month: date.getMonth() + 1, day: date.getDate(),
      hour: date.getHours(), minute: date.getMinutes()
    };
    Screen.render(el('display'),device,now,displayTime,el('weather').selectedIndex,light,s==='idle-dim',simulatedBattery);
    const p = device.pomo, t = device.timer, g = device.gallery;
    el('title').textContent = names[device.page];
    el('position').textContent = '0'+(device.page+1)+' / 0'+names.length;
    const settings = device.settings;
    el('display').style.filter = 'brightness('+(0.20 + 0.08*settings.brightness)+')';
    const selected = settings.selected === 'volume' ? '音量' : '亮度';
    const ph = {ready:'短按开始 25 分钟专注',focus:'专注中 · 长按请求退出',awaitBreak:'超时继续计入专注 · 短按开始休息，长按选择结束',break:'休息中 · 长按请求退出'};
    const pomoHint = p.confirm === null ? ph[p.state] : p.state === 'awaitBreak' ?
      '短按结束专注 · 长按或等待 5 秒返回 BREAK?' : '退出本轮？另短按一次确认，5 秒后取消';
    const th = {set:'设置'+['小时','分钟','秒'][t.selected]+' · 转动调整，短按换字段，长按开始',run:'倒计时中 · 短按暂停，长按结束',paused:'已暂停 · 短按继续，长按结束',done:'时间到 · 转动调整，长按按原时长重跑'};
    el('hint').textContent = ['本地日期与时间 · 天气使用模拟数据',pomoHint,
      th[t.state],device.watch.running ? '走时中 · 短按暂停' : '短按开始或继续 · 暂停后长按归零',
      (g.auto ? '自动轮播 · 每 8 秒换图，短按固定' : '单张播放 · 短按恢复轮播')+' · 转动换图',
      selected+' '+settings[settings.selected]+'/10 · '+(settings.editing ? '转动调节，短按退出' : '转动选择，短按进入调节')+
        ' · 模拟电量 '+simulatedBattery+'%'][device.page];
    const synced = records.filter(r=>r.synced).length;
    el('records').textContent = '专注完成 '+records.length+'　待传 '+(records.length-synced)+'　模拟已同步 '+synced;
  }
  function pressKnob(action) {
    if (device.page === 1 || device.page === 2) enableAudio();
    device.input(action); render();
  }
  const press = new TC002.Press(pressKnob);
  function navigate(delta) { press.cancel(); device.navigate(delta); render(); }
  function turn(delta) {
    const before = device.settings.volume;
    device.input(delta); render();
    if (before !== device.settings.volume) { enableAudio(); playNotes(device.settings.volume,[540]); }
  }
  el('prev').onclick = () => navigate(-1);
  el('middle').onclick = stopCountdownAlarm;
  el('next').onclick = () => navigate(1);
  el('minus').onclick = () => turn(-1);
  el('plus').onclick = () => turn(1);
  const knob = el('press');
  knob.onpointerdown = e => {
    if (e.button !== 0) return;
    knob.setPointerCapture(e.pointerId);
    press.down(e.pointerId,performance.now());
  };
  knob.onpointerup = e => {
    // Touch long presses may start the countdown before the release unlocks audio.
    if (device.page === 2 && device.timer.state === 'run') enableAudio();
    press.up(e.pointerId,performance.now());
  };
  knob.onlostpointercapture = e => { if (press.active?.source === e.pointerId) press.cancel(); };
  knob.oncontextmenu = e => e.preventDefault();
  knob.onclick = e => { if (e.detail === 0) pressKnob('short'); };
  const keys = {ArrowLeft:()=>navigate(-1),ArrowRight:()=>navigate(1),ArrowUp:()=>turn(1),ArrowDown:()=>turn(-1)};
  window.addEventListener('keydown',e => {
    if (e.target.closest('select,input,#gallery-controls') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'Space') {
      if (e.target.closest('button') && e.target !== knob) return;
      e.preventDefault();
      if (!e.repeat) press.down('keyboard',performance.now());
    } else if (keys[e.code]) { e.preventDefault(); keys[e.code](); }
  });
  window.addEventListener('keyup',e => {
    if (e.code === 'Space' && press.active?.source === 'keyboard') {
      e.preventDefault(); press.up('keyboard',performance.now());
    }
  });
  window.addEventListener('blur',()=>press.cancel());
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) press.cancel(); });
  document.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    advance += Number(b.dataset.jump)*1000; render();
  });
  el('queue').onchange = () => { device.online = el('queue').selectedIndex===1; device.sync(); render(); };
  el('bridge').onchange = el('weather').onchange = render;
  window.addEventListener('tc002:gallery', event => {
    const {ids, custom} = event.detail;
    device.setGallery(ids, custom);
    if (!galleryLoaded) device.gallery.index = 0;
    galleryLoaded = true;
    render();
  });
  setInterval(()=>{ press.tick(performance.now()); render(); },80);
  render();
})();
