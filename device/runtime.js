'use strict';
// The device uses the same core.js, display.js and tomato pixels as the browser.
class Image {
  constructor() { this.complete = true; this.naturalWidth = 10; }
}
const rgb = new Uint8Array(52*16*3);
const blankFrame = new ArrayBuffer(rgb.byteLength);
const surface = {
  color: 0, limit: 52, dy: 0,
  set fillStyle(hex) { this.color = parseInt(hex.slice(1),16); },
  fillRect(x,y,w,h) {
    y += this.dy;
    const endX = Math.min(this.limit,x+w), endY = Math.min(16,y+h);
    const r=this.color>>16, g=(this.color>>8)&255, b=this.color&255;
    for (let row=Math.max(0,y); row<endY;row++) {
      for (let col=Math.max(0,x);col<endX;col++) {
        const i=(row*52+col)*3;
        rgb[i]=r; rgb[i+1]=g; rgb[i+2]=b;
      }
    }
  },
  save() {}, beginPath() {}, rect() {}, clip() { this.limit=46; },
  restore() { this.limit=52; this.dy=0; },
  translate(x,y) { this.dy+=y; },
  drawImage(image,x,y) {
    for (const [dx,dy,color] of tomatoPixels) {
      this.fillStyle=color; this.fillRect(x+dx,y+dy,1,1);
    }
  }
};
const matrix = {getContext:()=>surface,setAttribute() {}};
const singaporeOffsetMs = 8 * 60 * 60 * 1000;
const standbyDelayMs = 2 * 60 * 60 * 1000;
let records;
try { records=JSON.parse(savedRecords); } catch { records=[]; }
if (!Array.isArray(records)) records=[];
let currentTime = 0, sequence = records.length;
let lastActivity = null, lastHookTime = null;
let alarmUntil = 0, nextGroup = 0;
let nextRead=0, lastHeartbeat=null, seenAt=0, connected=false, packet={};
function validGallery(selection) {
  return selection && typeof selection.revision === 'string' && /^[a-f0-9]{32}$/.test(selection.revision) &&
    TC002.validArtwork(selection.ids, selection.custom);
}
let gallery = {revision: null, ids: TC002.artwork.map((_, id) => id)};
try {
  const saved = JSON.parse(savedGallery);
  if (validGallery(saved)) gallery = saved;
} catch { /* Retain the built-in playlist. */ }
function updateBridge(now) {
  if (now<nextRead) return;
  nextRead=now+1000;
  try {
    const data=JSON.parse(readSnapshot());
    if (!data || !Number.isFinite(data.time) || data.time===lastHeartbeat) return;
    // A second distinct heartbeat proves the sender is alive even after a clock reboot.
    connected=lastHeartbeat!==null;
    lastHeartbeat=data.time; seenAt=now; packet=data;
    if (connected && Number.isFinite(data.hookTime) && data.hookTime > 0 && data.hookTime !== lastHookTime) {
      lastHookTime = data.hookTime;
      const hookAge = Math.max(0, (data.time - data.hookTime) * 1000);
      lastActivity = Math.max(lastActivity, now - hookAge);
    }
    const selection = data.gallery;
    if (validGallery(selection) && selection.revision !== gallery.revision) {
      const next = {revision: selection.revision, ids: selection.ids};
      if (selection.custom?.length) next.custom = selection.custom;
      if (storeGallery(JSON.stringify(next))) {
        gallery = next;
        device.setGallery(gallery.ids, gallery.custom);
      }
    }
    reportGallery(JSON.stringify({...gallery, time: data.time}));
    const accepted=new Set(Array.isArray(data.acks) ? data.acks : []);
    let changed=false;
    for (const record of records) {
      if (!record.synced && accepted.has(record.id)) { record.synced=true; changed=true; }
    }
    if (changed) device.save(records);
  } catch { /* Keep the last weather sample; the lamp expires independently. */ }
}
function currentWeather(now) {
  const w=packet.weather;
  if (!w || !Number.isFinite(w.temp) || !Number.isFinite(w.code)) return {};
  const age=(packet.time-w.observed)*1000+(now-seenAt);
  return {temp:w.temp,code:w.code,old:!connected || age<0 || age>3600000};
}
const device = new TC002.Device({
  clock:()=>currentTime, id:()=>Date.now()+'-'+(++sequence), records,
  artworkIds: gallery.ids,
  customArtwork: gallery.custom,
  save: rows=>storeRecords(JSON.stringify(rows)),
  onPhaseEnd(phase) {
    if (phase==='countdown') {
      alarmUntil=currentTime+300000;
      nextGroup=currentTime;
    } else playClip(phase,device.settings.volume);
  }
});
const press = new TC002.Press(action=>device.input(action));
function deviceInput(code,status,now) {
  currentTime=now;
  lastActivity=now;
  device.tick(now);
  const turn=code===0 || code===1;
  if (alarmUntil && (turn || status===1)) {
    alarmUntil=0; stopClip();
  }
  if (turn) {
    const volume=device.settings.volume;
    device.input(code===0 ? 1 : -1);
    if (volume!==device.settings.volume) playClip('preview',device.settings.volume);
  } else if (code===0x67) {
    if (status===1) press.down('knob',now); else press.up('knob',now);
  } else if (status===1 && (code===0x6c || code===0x6a)) {
    press.cancel(); device.navigate(code===0x6c ? -1 : 1);
  }
}
function deviceFrame(now) {
  currentTime=now;
  lastActivity ??= now;
  press.tick(now); device.tick(now);
  if (alarmUntil && now>=alarmUntil) {
    alarmUntil=0; stopClip();
  } else if (alarmUntil && now>=nextGroup) {
    playClip('countdown',device.settings.volume); nextGroup=now+3000;
  }
  updateBridge(now);
  if (now - lastActivity >= standbyDelayMs) return blankFrame;
  const light=connected && now-seenAt<16000 && ['red','yellow','green'].includes(packet.lamp) ? packet.lamp : 'off';
  const date = new Date(Date.now() + singaporeOffsetMs);
  const displayTime = {
    month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes()
  };
  const battery = device.page === 5 ? readBattery() : null;
  Screen.render(matrix,device,now,displayTime,currentWeather(now),light,packet.lampDim === true,battery);
  if (device.settings.brightness!==10) {
    const scale=0.2+0.08*device.settings.brightness;
    for (let i=0;i<rgb.length;i++) rgb[i]=Math.round(rgb[i]*scale);
  }
  return rgb.buffer;
}
