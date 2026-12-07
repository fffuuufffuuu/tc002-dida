'use strict';

const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {createContext, runInContext} = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');

const sources = ['../core.js', 'runtime.js', '../display.js'].map(file =>
  readFileSync(join(__dirname, file), 'utf8'));

function simulator(savedGallery = 'null') {
  let snapshot = '';
  let battery = null, batteryReads = 0;
  let persisted = savedGallery, reported, canSave = true, writes = 0;
  const context = createContext({
    savedRecords: '[]', savedGallery, tomatoPixels: [], readSnapshot: () => snapshot,
    readBattery() { batteryReads++; return battery; },
    storeRecords() {}, playClip() {}, stopClip() {},
    storeGallery(json) {
      if (!canSave) return false;
      persisted = json;
      writes++;
      return true;
    },
    reportGallery(json) { reported = JSON.parse(json); },
  });
  for (const source of sources) runInContext(source, context);
  runInContext('let displayLabel; matrix.setAttribute = (_, value) => { displayLabel = value; };', context);
  return {
    frame(now, packet) {
      if (packet) snapshot = JSON.stringify(packet);
      return Buffer.from(new Uint8Array(runInContext(`deviceFrame(${now})`, context)));
    },
    input(code, status, now) {
      runInContext(`deviceInput(${code}, ${status}, ${now})`, context);
    },
    read(expression) { return runInContext(expression, context); },
    get savedGallery() { return persisted; },
    get reportedGallery() { return reported; },
    get galleryWrites() { return writes; },
    get batteryReads() { return batteryReads; },
    set battery(value) { battery = value; },
    set canSaveGallery(value) { canSave = value; },
  };
}

const twoHours = 2 * 60 * 60 * 1000;
const black = pixels => pixels.every(channel => channel === 0);
const pixel = (frame, x, y) => Array.from(frame.subarray((52*y+x)*3, (52*y+x)*3+3));

test('settings highlights either option in yellow while keeping the battery green', () => {
  const d = simulator();
  d.battery = 75;
  d.input(0x6c,1,0);
  const volume = d.frame(0);
  assert.deepEqual(pixel(volume,22,3),[255,203,98]);
  assert.deepEqual(pixel(volume,19,13),[255,203,98]);
  assert.deepEqual(pixel(volume,37,3),[142,117,65]);
  assert.deepEqual(pixel(volume,49,13),[133,236,143]);
  d.input(0,1,100);
  const brightness = d.frame(100);
  assert.deepEqual(pixel(brightness,37,3),[255,203,98]);
  assert.deepEqual(pixel(brightness,34,13),[255,203,98]);
  assert.deepEqual(pixel(brightness,22,3),[142,117,65]);
});

test('settings replaces the Codex light with a vertical battery that fills from the bottom', () => {
  const d = simulator();
  const epoch = 1796540400;
  d.battery = 60;
  d.frame(0, {time: epoch, lamp: 'red'});
  assert.deepEqual(pixel(d.frame(1200, {time: epoch+1, lamp: 'red'}),49,2),[255,89,83]);
  assert.equal(d.batteryReads,0);
  d.input(0x6c,1,1210);
  const frame = d.frame(1210);
  assert.match(d.read('displayLabel'), /电量 60%$/);
  assert.deepEqual(pixel(frame,49,1),[130,148,157]);
  assert.deepEqual(pixel(frame,49,7),[0,0,0]);
  assert.deepEqual(pixel(frame,49,8),[133,236,143]);
  assert.deepEqual(pixel(frame,49,13),[133,236,143]);
  assert.equal(d.batteryReads,1);
  d.input(0x67,1,1211); d.input(0x67,0,1215);
  assert.deepEqual(pixel(d.frame(1215),49,1),[130,148,157]);
  d.input(0x6a,1,1220);
  d.frame(1220);
  assert.match(d.read('displayLabel'), /Codex 红灯呼吸$/);
  assert.equal(d.batteryReads,2);
});

test('battery reports an unknown reading separately from empty and full', () => {
  const d = simulator();
  d.input(0x6c,1,0);
  assert.deepEqual(pixel(d.frame(0),49,8),[130,148,157]);
  assert.match(d.read('displayLabel'), /电量未知$/);
  d.battery = 0;
  assert.deepEqual(pixel(d.frame(100),49,8),[0,0,0]);
  assert.match(d.read('displayLabel'), /电量 0%$/);
  d.battery = 100;
  assert.deepEqual(pixel(d.frame(200),49,4),[133,236,143]);
  assert.match(d.read('displayLabel'), /电量 100%$/);
});

test('battery switches from red at 19% to yellow at 20% and green at 50%', () => {
  const d = simulator();
  d.input(0x6c,1,0);
  for (const [percent, color] of [[1,[255,89,83]],[19,[255,89,83]],[20,[255,214,93]],
    [49,[255,214,93]],[50,[133,236,143]]]) {
    d.battery = percent;
    assert.deepEqual(pixel(d.frame(percent*100),49,13),color,`battery at ${percent}%`);
  }
});

test('the display shows growing overtime and dashes when confirming an end', () => {
  const d = simulator();
  const deadline = 1500100;
  d.input(0x6a,1,0);
  d.input(0x67,1,10); d.input(0x67,0,100);
  d.frame(deadline);
  assert.match(d.read('displayLabel'), /^BREAK\? \+00:00 /);
  const overdue = d.frame(deadline+68000);
  assert.match(d.read('displayLabel'), /^BREAK\? \+01:08 /);
  assert.deepEqual(pixel(overdue,19,10),[198,244,163]);
  d.input(0x67,1,deadline+68000); d.input(0x67,0,deadline+68700);
  d.frame(deadline+68700);
  assert.match(d.read('displayLabel'), /^END\? --:-- /);
  d.input(0x67,1,deadline+69000); d.input(0x67,0,deadline+69700);
  d.frame(deadline+70000);
  assert.match(d.read('displayLabel'), /^BREAK\? \+01:10 /);
});

test('two hours of monotonic inactivity turn off all pixels, and physical input wakes the display', () => {
  const d = simulator();
  const start = 24 * twoHours;
  assert.equal(black(d.frame(start)), false);
  assert.equal(black(d.frame(start + twoHours - 1)), false);
  assert.equal(black(d.frame(start + twoHours)), true);

  const wake = start + twoHours + 1000;
  d.input(0x69, 1, wake); // The dedicated middle button has no ordinary action on the home page.
  assert.equal(black(d.frame(wake)), false);
  assert.equal(black(d.frame(wake + twoHours)), true);
  d.input(0x6a, 1, wake + twoHours);
  assert.equal(d.read('device.page'), 1);
  assert.equal(black(d.frame(wake + twoHours)), false);
});

test('only a new, recent hook wakes standby, even when the bridge keeps sending heartbeats', () => {
  const d = simulator();
  const epoch = 1796540400;
  d.frame(0, {time: epoch, hookTime: epoch});
  d.frame(1000, {time: epoch + 1, hookTime: epoch});
  assert.equal(black(d.frame(twoHours, {time: epoch + 7200, hookTime: epoch, lamp: 'red'})), true);
  assert.equal(black(d.frame(twoHours + 1000, {time: epoch + 7201, hookTime: epoch + 1})), true);
  const hookTime = epoch + 7202;
  assert.equal(black(d.frame(twoHours + 2000, {time: hookTime, hookTime})), false);
  assert.equal(black(d.frame(2 * twoHours + 2000, {time: hookTime + 7200, hookTime})), true);
});

test('a stale first snapshot cannot wake the display before the bridge reconnects', () => {
  const d = simulator();
  const epoch = 1796540400;
  d.frame(0);
  assert.equal(black(d.frame(twoHours, {time: epoch, hookTime: epoch})), true);
  assert.equal(black(d.frame(twoHours + 1000, {time: epoch + 7201, hookTime: epoch})), true);
  assert.equal(black(d.frame(twoHours + 2000, {time: epoch + 7202, hookTime: epoch + 7202})), false);
});

test('gallery selection is acknowledged after saving and restored without the bridge', () => {
  const d = simulator();
  const requested = {revision: '1'.repeat(32), ids: [2, 0]};
  d.canSaveGallery = false;
  d.frame(0, {time: 1000, gallery: requested});
  assert.deepEqual(d.reportedGallery, {time: 1000, revision: null, ids: [0, 1, 2]});

  d.canSaveGallery = true;
  d.frame(1000, {time: 1001, gallery: requested});
  d.frame(2000, {time: 1002, gallery: requested});
  assert.equal(d.galleryWrites, 1);
  assert.deepEqual(d.reportedGallery, {time: 1002, ...requested});

  const restarted = simulator(d.savedGallery);
  restarted.input(0x6c, 1, 0);
  restarted.input(0x6c, 1, 100);
  restarted.frame(100);
  assert.equal(restarted.read('device.gallery.ids.join(",")'), '2,0');
  assert.equal(restarted.read('device.gallery.ids[device.gallery.index]'), 2);

  restarted.frame(1200, {time: 1003, gallery: {revision: '2'.repeat(32), ids: [0, 0]}});
  assert.deepEqual(restarted.reportedGallery, {time: 1003, ...requested});
  const empty = {revision: '3'.repeat(32), ids: []};
  restarted.frame(2400, {time: 1004, gallery: empty});
  assert.equal(restarted.read('device.artCount'), 0);
  assert.deepEqual(restarted.reportedGallery, {time: 1004, ...empty});
});

test('uploaded custom artwork renders after a restart and rejects invalid pixel indices', () => {
  const d = simulator();
  const artwork = {id: 'f'.repeat(32), name: '测试像素画', palette: ['000000', '5adaf0'], pixels: '1'.repeat(46 * 16)};
  const request = {revision: 'a'.repeat(32), ids: [artwork.id], custom: [artwork]};
  d.frame(0, {time: 1000, gallery: {...request, custom: [{...artwork, pixels: '2'.repeat(46 * 16)}]}});
  assert.equal(d.galleryWrites, 0);
  d.frame(1000, {time: 1001, gallery: request});
  assert.deepEqual(d.reportedGallery, {...request, time: 1001});

  const restarted = simulator(d.savedGallery);
  restarted.input(0x6c, 1, 0);
  restarted.input(0x6c, 1, 100);
  const frame = restarted.frame(100);
  assert.deepEqual(pixel(frame, 0, 0), [90, 218, 240]);
  assert.deepEqual(pixel(frame, 45, 15), [90, 218, 240]);
  assert.deepEqual(pixel(frame, 46, 15), [0, 0, 0]);
});

test('gallery briefly draws distinct loop and single-image icons on a short knob press', () => {
  const d = simulator();
  d.input(0x6c, 1, 0);
  d.input(0x6c, 1, 100);
  const original = d.frame(100);

  d.input(0x67, 1, 200);
  d.input(0x67, 0, 300);
  assert.equal(d.read('device.gallery.auto'), false);
  assert.deepEqual(pixel(d.frame(300), 38, 1), [255, 203, 98]);
  assert.deepEqual(d.frame(1800), original);

  d.input(0x67, 1, 1900);
  d.input(0x67, 0, 2000);
  assert.equal(d.read('device.gallery.auto'), true);
  assert.deepEqual(pixel(d.frame(2000), 43, 1), [198, 244, 163]);
  assert.deepEqual(d.frame(3500), original);
});

test('Codex light breathes red, blinks yellow and renders both levels of green', () => {
  const d = simulator();
  const epoch = 1796540400;
  const status = (frame, y) => pixel(frame, 49, y);
  const assertSquare = (frame, top, color) => {
    for (let y = top; y < top + 3; y++) {
      for (let x = 48; x <= 50; x++) assert.deepEqual(pixel(frame, x, y), color);
    }
  };
  d.frame(0, {time: epoch, lamp: 'red'});
  const red = d.frame(1200, {time: epoch + 1, lamp: 'red'});
  assertSquare(red, 1, [255, 89, 83]);
  for (const y of [0, 14]) {
    assert.deepEqual(pixel(red, 47, y), [0, 0, 0]);
    assert.deepEqual(pixel(red, 49, y), [70, 87, 96]);
    assert.deepEqual(pixel(red, 51, y), [0, 0, 0]);
  }
  for (let y = 1; y <= 13; y++) {
    assert.deepEqual(pixel(red, 46, y), [0, 0, 0]); // One-pixel gutter next to the page.
    assert.deepEqual(pixel(red, 47, y), [39, 52, 59]); // One continuous housing edge.
  }
  assert.deepEqual(status(d.frame(2400), 2), [64, 22, 21]);
  assert.deepEqual(status(d.frame(3600), 2), [255, 89, 83]);

  assertSquare(d.frame(4800, {time: epoch + 4, lamp: 'yellow'}), 6, [255, 214, 93]);
  assertSquare(d.frame(5200), 6, [0, 0, 0]);
  assert.deepEqual(status(d.frame(5600), 7), [255, 214, 93]);

  // An older bridge sending just "green" still displays the bright state.
  assertSquare(d.frame(6000, {time: epoch + 6, lamp: 'green'}), 11, [133, 236, 143]);
  assertSquare(d.frame(7000, {time: epoch + 7, lamp: 'green', lampDim: true}), 11, [93, 165, 100]);
  assert.deepEqual(status(d.frame(23000), 12), [0, 0, 0]);
});
