'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {Device, Press, lamp, FOCUS, BREAK, CONFIRM, HOLD} = require('./core.js');

function setup(page = 0, options = {}) {
  let now = 0, serial = 0;
  const d = new Device({clock:()=>now, id:()=>String(++serial), ...options});
  d.navigate(page);
  return {d, advance(ms) { now += ms; d.tick(); }};
}
test('循环翻页，倒计时和秒表离页继续，旋转不翻页', () => {
  const {d,advance} = setup();
  d.navigate(-1); assert.equal(d.page,5);
  d.navigate(1); assert.equal(d.page,0);
  d.navigate(2); d.input('short'); d.input(2); d.input('long');
  d.navigate(1); d.input('short'); d.navigate(1); d.input(-1);
  advance(61000);
  assert.equal(d.page,4); assert.equal(d.remaining(),59000); assert.equal(d.elapsed(),61000);
});
test('短按在释放时触发，长按只触发一次，取消及异源释放无效', () => {
  const events = [], p = new Press(a=>events.push(a));
  p.down('k',0); p.up('mouse',20); assert.deepEqual(events,[]);
  p.up('k',HOLD-1); p.down('k',1000); p.tick(1000+HOLD); p.tick(2000); p.up('k',2050);
  p.down('k',3000); p.up('k',3000+HOLD);
  p.down('k',5000); p.cancel(); p.up('k',6000);
  assert.deepEqual(events,['short','long','long']);
});
test('设置页短按进入与退出，长按无动作，切页保留独立数值', () => {
  const {d} = setup(5), s = d.settings;
  const press = new Press(a => d.input(a));
  d.input(-1); assert.equal(s.selected,'brightness');
  d.input('short'); d.input(-20); assert.equal(s.brightness,1); assert.equal(s.volume,5);
  press.down('k',0); press.up('k',HOLD); assert.equal(s.editing,true);
  press.down('k',1000); press.up('k',1100); assert.equal(s.editing,false);
  d.input(1); assert.equal(s.selected,'volume');
  d.input('short'); d.input(-20); assert.equal(s.volume,0);
  d.input(30); assert.equal(s.volume,10);
  d.input('short'); assert.equal(s.editing,false);
  d.navigate(1); assert.equal(d.page,0); d.input(-1);
  d.navigate(-1); assert.equal(s.volume,10); assert.equal(s.editing,false);
});
test('退出需要独立短按，超时保持原截止时间，提前退出无完成记录', () => {
  const {d,advance} = setup(1);
  d.input('short'); d.input('short'); const end = d.pomo.end;
  d.input('long'); advance(CONFIRM); assert.equal(d.pomo.confirm,null);
  assert.equal(d.pomo.end,end); d.input('long'); d.input('short');
  advance(FOCUS); assert.equal(d.pomo.state,'ready'); assert.equal(d.records.length,0);
});
test('专注跨页完成，离线排队，回执幂等，休息手动开始且不记完成', () => {
  const {d,advance} = setup(1);
  d.input('short'); d.navigate(1); advance(FOCUS+8000);
  assert.equal(d.page,2); assert.equal(d.pomo.state,'awaitBreak');
  assert.deepEqual(d.records,[]);
  d.navigate(-1); d.input('short'); assert.equal(d.pomo.state,'break');
  assert.deepEqual(d.records,[{id:'1',completed:FOCUS+8000,duration:1508,synced:false}]);
  advance(BREAK); assert.equal(d.pomo.state,'ready');
  d.online = true; d.sync(); d.sync();
  assert.equal(d.records.length,1); assert.equal(d.records[0].synced,true);
  d.input('short'); assert.equal(d.pomo.id,'2');
});
test('退出确认期间到点先进入待休息，确认后才生成记录', () => {
  const {d,advance} = setup(1);
  d.input('short'); advance(FOCUS-1000); d.input('long');
  advance(1000); assert.equal(d.pomo.state,'awaitBreak'); assert.equal(d.pomo.confirm,null);
  assert.equal(d.records.length,0);
  d.input('short');
  assert.equal(d.records.length,1);
  assert.equal(d.records[0].duration,1500);
});
test('待休息与退出确认可以往返，直到确认结束才保存含超时的记录', () => {
  const saved = [];
  const {d,advance} = setup(1,{save: rows => saved.push(rows.map(row => ({...row})))});
  d.input('short'); advance(FOCUS+68000);
  d.input('long'); assert.notEqual(d.pomo.confirm,null);
  advance(1000); d.input('long'); assert.equal(d.pomo.confirm,null);
  assert.equal(d.pomo.state,'awaitBreak'); assert.deepEqual(saved,[]);
  d.input('long'); advance(CONFIRM); assert.equal(d.pomo.confirm,null);
  assert.deepEqual(saved,[]);
  d.input('long'); advance(1250); d.input('short');
  assert.equal(d.pomo.state,'ready');
  assert.deepEqual(saved,[[{id:'1',completed:FOCUS+75250,duration:1575,synced:false}]]);
});
test('专注与休息在其他页自然结束，各提醒一次', () => {
  const ended = [];
  const {d,advance} = setup(1,{onPhaseEnd: phase => ended.push(phase)});
  d.input('short'); d.navigate(1); advance(FOCUS); advance(1);
  d.navigate(-1); d.input('short'); d.navigate(-1); advance(BREAK); advance(1);
  assert.deepEqual(ended,['focus','break']);
});
test('等待休息和休息中长按后另短按退出，均保留记录且无额外提示音', () => {
  for (const startBreak of [false,true]) {
    const ended = [];
    const {d,advance} = setup(1,{onPhaseEnd: phase => ended.push(phase)});
    d.input('short'); advance(FOCUS);
    if (startBreak) d.input('short');
    const press = new Press(action => d.input(action));
    press.down('k',0); press.up('k',HOLD);
    assert.notEqual(d.pomo.confirm,null);
    assert.equal(d.pomo.state,startBreak ? 'break' : 'awaitBreak');
    press.down('k',800); press.up('k',900); advance(BREAK);
    assert.equal(d.pomo.state,'ready');
    assert.equal(d.records.length,1);
    assert.deepEqual(ended,['focus']);
  }
});
test('倒计时边界、暂停续走、到点提示及重跑保留预设', () => {
  const {d,advance} = setup(2);
  d.input('long'); assert.equal(d.timer.state,'set');
  d.input(100); assert.equal(d.timer.fields[0],99); d.input(-100);
  d.input('short'); d.input(60); assert.equal(d.timer.fields[1],59); d.input(-58);
  d.input('short'); d.input(1); d.input('long'); advance(1250);
  d.input('short'); advance(120000); assert.equal(d.remaining(),59750);
  d.input('short'); advance(59750); assert.equal(d.remaining(),0); assert.equal(d.timer.state,'done');
  d.input('long'); assert.equal(d.remaining(),61000);
  advance(10000); d.input('long'); assert.equal(d.timer.state,'set'); assert.equal(d.remaining(),61000);
});
test('倒计时跨页归零每轮只提醒一次，暂停与提前结束无提示', () => {
  const ended = [];
  const {d,advance} = setup(2,{onPhaseEnd: kind => ended.push(kind)});
  d.input('short'); d.input('short'); d.input(2); d.input('long');
  advance(1000); d.input('short'); advance(5000);
  assert.deepEqual(ended,[]);
  d.input('short'); d.navigate(1); advance(1000); advance(5000);
  assert.equal(d.page,3);
  assert.deepEqual(ended,['countdown']);
  d.navigate(-1); d.input('long'); d.input('long'); advance(5000);
  assert.deepEqual(ended,['countdown']);
  d.input('long'); advance(2000);
  assert.deepEqual(ended,['countdown','countdown']);
});
test('秒表运行中长按忽略，显示封顶，暂停后长按归零', () => {
  const {d,advance} = setup(3);
  d.input('short'); advance(1500); d.input('long'); assert.equal(d.elapsed(),1500);
  d.input('short'); advance(2000); assert.equal(d.elapsed(),1500);
  d.input('short'); advance(400000000); assert.equal(d.elapsed(),359999000);
  d.input('short'); d.input('long'); assert.equal(d.elapsed(),0);
});
test('黄优先于红，只有可信就绪快照亮绿', () => {
  const valid = {connected:true,snapshot:true,fresh:true,tasks:['ready']};
  assert.equal(lamp(valid),'green');
  assert.equal(lamp({...valid,tasks:['running','waiting']}),'yellow');
  assert.equal(lamp({...valid,tasks:['running','ready']}),'red');
  for (const change of [{connected:false},{snapshot:false},{fresh:false},{tasks:[]},{tasks:['unknown']}])
    assert.equal(lamp({...valid,...change}),'off');
});
test('画廊默认轮播，短按固定或恢复，换图和重新进页均重计八秒', () => {
  const {d,advance} = setup(4);
  advance(7999); assert.equal(d.gallery.index,0);
  advance(1); assert.equal(d.gallery.index,1);
  d.input('short'); advance(16000); assert.equal(d.gallery.index,1);
  d.input('short'); advance(7000); assert.equal(d.gallery.index,1);
  d.input(1); advance(7999); assert.equal(d.gallery.index,2);
  d.navigate(1); advance(9000); d.navigate(-1); advance(7999); assert.equal(d.gallery.index,2);
  advance(1); assert.equal(d.gallery.index,0);
  const empty = setup(4,{artCount:0}); empty.d.input(-1); empty.advance(9000);
  assert.equal(empty.d.gallery.index,0);
});
