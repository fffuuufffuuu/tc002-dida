'use strict';
const Screen = (() => {
  // Each octal digit encodes one row of a 3 × 5 glyph.
  const glyphs = {
    0:'75557',1:'26227',2:'71747',3:'71717',4:'55711',5:'74717',6:'74757',7:'71111',8:'75757',9:'75717',
    A:'25755',B:'65656',C:'74447',D:'65556',E:'74647',F:'74644',G:'74557',H:'55755',I:'72227',
    K:'55655',L:'44447',M:'57555',N:'57555',O:'75557',P:'75744',R:'75655',S:'74717',T:'72222',
    U:'55557',W:'55575',Y:'55222','?':'71202','/':'11244',':':'02020','-':'00700','+':'02720',' ':'00000'
  };
  const ink = '#c6f4a3', amber = '#ffcb62', blue = '#8bcfe6';
  // Seven pixels leave a blank row above the temperature, even beside OLD.
  // # is the body of the symbol, + is its contrasting detail.
  const weatherSymbols = [
    {name:'晴', codes:[0,1], color:amber, rows:['...#...','.#...#.','..###..','#.###.#','..###..','.#...#.','...#...']},
    {name:'局部多云', codes:[2], color:blue, accent:amber, rows:['.+++...','+++++..','+++++..','++++##.','.++####','..#####','.......']},
    {name:'阴', codes:[3], color:'#a7b9ce', rows:['.......','...##..','..####.','.######','#######','.#####.','.......']},
    {name:'雾', codes:[45,48], color:'#abc4c9', rows:['.......','#####..','.......','.######','.......','#####..','.......']},
    {name:'毛毛雨', codes:[51,53,55], color:'#69baff', rows:['...##..','..####.','.######','.......','....#..','...#...','.......']},
    {name:'雨', codes:[61,63,80,81], color:'#69baff', rows:['...##..','..####.','.######','.......','..#..#.','.#..#..','.......']},
    {name:'大雨', codes:[65,82], color:'#69baff', rows:['...##..','..####.','.######','.......','.#.#.#.','#.#.#..','.......']},
    {name:'冻雨／冻毛毛雨', codes:[56,57,66,67], color:'#89dcff', accent:'#e7faff', rows:['...#...','..###..','..###..','.#####.','.##+##.','..+++..','...+...']},
    {name:'雪', codes:[71,73,75,77,85,86], color:'#d6f4ff', rows:['...#...','#.###.#','.#.#.#.','..###..','.#.#.#.','#.###.#','...#...']},
    {name:'雷暴', codes:[95,97], color:'#ffd354', rows:['...###.','..###..','.###...','..####.','...##..','..##...','.#.....']},
    {name:'雷暴伴冰雹', codes:[96,99], color:'#ffd354', accent:'#cef1ff', rows:['..###..','.###...','####...','..##.++','.##..++','.#.++..','#..++..']}
  ];
  const unknownWeather = {color:blue, rows:['..###..','.#...#.','.....#.','....#..','...#...','.......','...#...']};
  const weatherByCode = new Map();
  for (const symbol of weatherSymbols) {
    for (const code of symbol.codes) weatherByCode.set(code,symbol);
  }
  const weatherSamples = [
    {label:'晴 · 24°C（示例）',temp:24,code:0},
    {label:'阴 · 18°C（缓存已过期）',temp:18,code:3,old:true},
    {label:'无数据'},
    ...weatherSymbols.slice(1).map(symbol => ({
      label:symbol.name+'（示例）',temp:symbol.codes.includes(71) ? -3 : symbol.codes.includes(66) ? 0 : 18,
      code:symbol.codes[0]
    }))
  ];
  // Two five-pixel rows in a 16-pixel display leave three equal two-pixel gaps.
  const upperY = 2, lowerY = 9;
  const tomato = new Image();
  tomato.src = 'tomato-10x11.svg';
  const pad = n => String(n).padStart(2,'0');
  const painter = c => (x,y,w,h,col) => { c.fillStyle = col; c.fillRect(x,y,w,h); };
  function drawSprite(rect,x,y,rows,color) {
    rows.forEach((row,dy) => [...row].forEach((bit,dx) => {
      if (bit === '#') rect(x+dx,y+dy,1,1,color);
    }));
  }
  function drawArtwork(rect, id, frame, custom) {
    if (custom) {
      const colors = custom.palette.map(color => '#' + color);
      const {artworkWidth: width, artworkHeight: height} = TC002;
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width;) {
          const pixel = custom.pixels[row+x];
          let end = x+1;
          while (end < width && custom.pixels[row+end] === pixel) end++;
          rect(x,y,end-x,1,colors[parseInt(pixel,16)]);
          x = end;
        }
      }
      return;
    }
    if (id === 1) {
      const x = 45-frame%58;
      drawSprite(rect,x,4,['....#........','...###....#..','..#####..##..','.###########.','###########..','.###########.','..#####..##..','...###....#..'],blue);
      rect(x+2,8,1,1,'#000000');
      rect(x-3,5,1,1,blue);
      return;
    }
    const night = id === 2;
    drawSprite(rect,33,1,['.###.','#####','#####','.###.'],night ? '#d9dff3' : amber);
    if (night) { rect(1,2,1,1,blue); rect(13,1,1,1,blue); rect(23,4,1,1,blue); }
    for (let x=0;x<46;x++) {
      const ridge = Math.min(6+Math.abs(x-11),3+Math.abs(x-26),8+Math.abs(x-41));
      rect(x,ridge,1,16-ridge,night ? '#6974a0' : '#dc9373');
      const front = Math.min(13,9+Math.abs(x-8),8+Math.abs(x-35));
      rect(x,front,1,16-front,night ? '#3d5265' : '#835b59');
    }
  }
  function preview(canvas, id, custom) {
    const rect = painter(canvas.getContext('2d'));
    rect(0,0,46,16,'#000000');
    drawArtwork(rect,id,28,custom);
  }
  function duration(seconds, hours) {
    const mins = Math.floor(seconds / 60);
    return (hours ? pad(Math.floor(mins / 60)) + ':' + pad(mins % 60) : pad(mins)) + ':' + pad(seconds % 60);
  }
  function render(canvas, d, now, date, weather, lamp, lampDim = false, battery = null) {
    const c = canvas.getContext('2d');
    const rect = painter(c);
    const sprite = (x,y,rows,color) => drawSprite(rect,x,y,rows,color);
    function text(s,x,y,color = ink) {
      for (const ch of s) {
        [...glyphs[ch]].forEach((row,dy) => {
          for (let dx=0; dx<3; dx++) if (Number(row) & (4 >> dx)) rect(x+dx,y+dy,1,1,color);
        });
        x += 4;
      }
    }
    rect(0,0,52,16,'#000000');
    c.save(); c.beginPath(); c.rect(0,0,46,16); c.clip();
    const frame = Math.floor(now / 350);
    let readout;
    if (d.page === 0) {
      const day = pad(date.month)+'/'+pad(date.day);
      const time = pad(date.hour)+':'+pad(date.minute);
      const sample = typeof weather === 'number';
      const wx = sample ? weatherSamples[weather] : weather;
      const available = Number.isFinite(wx?.temp);
      const temp = available ? Math.round(wx.temp)+'C' : '--';
      const weatherWidth = Math.max(temp.length*4-1,wx?.old ? 20 : 7);
      const dateX = Math.floor((46 - 19 - 6 - weatherWidth)/2);
      const weatherX = dateX + 25;
      text(day,dateX,upperY,blue); text(time,dateX,lowerY);
      const icon = (available && weatherByCode.get(wx.code)) || unknownWeather;
      const iconX = weatherX + (wx?.old ? 13 : Math.floor((weatherWidth-7)/2));
      icon.rows.forEach((row,y) => [...row].forEach((pixel,x) => {
        if (pixel !== '.') rect(iconX+x,upperY-1+y,1,1,pixel === '+' ? icon.accent : icon.color);
      }));
      text(temp,weatherX+Math.floor((weatherWidth-(temp.length*4-1))/2),lowerY,available ? amber : blue);
      if (wx?.old) text('OLD',weatherX,upperY,blue);
      readout = day+' '+time+' · '+(available ? (sample ? '模拟 ' : '')+temp+(wx.old ? ' 过期缓存' : '') : '无天气数据');
    } else if (d.page === 1) {
      if (tomato.complete && tomato.naturalWidth) c.drawImage(tomato,4,3,10,11);
      const p = d.pomo;
      const stage = p.confirm !== null ? 'END?' : {ready:'READY',focus:'FOCUS',awaitBreak:'BREAK?',break:'BREAK'}[p.state];
      let value;
      if (p.state === 'awaitBreak') {
        // Up to four minute digits fit alongside the tomato.
        const overtime = Math.min(10000*60-1, Math.floor((now-p.end)/1000));
        value = p.confirm === null ? '+'+duration(overtime,false) : '--:--';
      } else {
        const ms = p.state === 'ready' ? TC002.FOCUS : p.end-now;
        value = duration(Math.ceil(ms/1000),false);
      }
      text(stage,20+(5-stage.length)*2,upperY,amber);
      text(value,20+(5-value.length)*2,lowerY);
      readout = stage+' '+value;
    } else if (d.page === 2 || d.page === 3) {
      const timer = d.page === 2, t = d.timer;
      const value = duration(timer ? Math.ceil(d.remaining(now)/1000) : Math.floor(d.elapsed(now)/1000),true);
      if (timer) {
        const elapsed = d.preset() - d.remaining(now);
        const step = t.state === 'done' ? 36 : Math.floor(elapsed/120)%44;
        // Nine grains fall in four frames each. Hold the full lower bulb, then turn it over.
        const angle = Math.max(0,step-38)*Math.PI/6;
        const sandPixel = (x,y,color) => rect(6+Math.round(x*Math.cos(angle)-y*Math.sin(angle)),
          8+Math.round(x*Math.sin(angle)+y*Math.cos(angle)),1,1,color);
        const glass = ['#######','#.....#','#.....#','.#...#.','..#.#..','...#...','..#.#..','.#...#.','#.....#','#.....#','#######'];
        glass.forEach((row,y) => [...row].forEach((bit,x) => {
          if (bit === '#') sandPixel(x-3,y-5,'#98a6a0');
        }));
        const grains = [[-2,-3],[2,-3],[-1,-3],[1,-3],[0,-3],[-1,-2],[1,-2],[0,-2],[0,-1]];
        const pile = [[0,4],[-1,4],[1,4],[-2,4],[2,4],[0,3],[-1,3],[1,3],[0,2]];
        const settled = Math.min(9,Math.floor(step/4));
        grains.forEach(([x,y],i) => {
          if (i < settled) sandPixel(...pile[i],amber);
          else if (i > settled || step%4 === 0) sandPixel(x,y,amber);
          else sandPixel(0,step%4-1,amber);
        });
        if (t.state === 'set') rect(14 + t.selected*12,11,7,1,amber);
        if (t.state === 'done' && now < t.noticeUntil) rect(14,11,31,1,amber);
      } else {
        sprite(2,3,['...###...','....#....','...###...','.##...##.','.#.....#.','#.......#','#.......#','#.......#','.#.....#.','.##...##.','...###...'],blue);
        const directions = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
        const [dx,dy] = directions[Math.floor(d.elapsed(now)/250)%8];
        for (let r=0;r<=2;r++) rect(6+r*dx,9+r*dy,1,1,ink);
      }
      const underlined = timer && (t.state === 'set' || (t.state === 'done' && now < t.noticeUntil));
      text(value,14,underlined ? 4 : 6); readout = value;
    } else if (d.page === 4) {
      const g = d.gallery;
      const id = g.ids[g.index];
      const custom = g.custom.get(id);
      if (id === undefined) text('NO ART',10,6);
      else drawArtwork(rect,id,frame,custom);
      if (now < g.noticeUntil) {
        const loop = ['.....#.','.######','#....#.','#.....#','.#....#','######.','.#.....'];
        const single = ['#######','#.....#','#...#.#','#.#...#','#.##..#','#####.#','#######'];
        rect(37,0,9,9,'#000000');
        sprite(38,1,g.auto ? loop : single,g.auto ? ink : amber);
      }
      readout = custom?.name ?? TC002.artwork[id] ?? 'NO ART';
      readout += g.auto ? ' · 自动轮播' : ' · 单张播放';
    } else {
      const s = d.settings, volume = s.selected === 'volume';
      const unselected = '#8e7541';
      if (s.editing) c.translate(0,-1);
      sprite(2,3,['....###....','.##.###.##.','.#########.','..##...##..','###.....###','###.....###','###.....###','..##...##..','.#########.','.##.###.##.','....###....'],blue);
      sprite(18,3,['....#....','...##..#.','.####...#','#####.#.#','#####.#.#','.####...#','...##..#.','....#....'],volume ? amber : unselected);
      sprite(33,3,['....#....','.#.....#.','...###...','..#####..','#.#####.#','..#####..','...###...','.#.....#.','....#....'],volume ? unselected : amber);
      rect(volume ? 19 : 34,13,7,1,amber);
      if (s.editing) {
        rect(17,15,25,1,'#455248');
        rect(17,15,Math.round(s[s.selected]*2.5),1,amber);
      }
      readout = (volume ? '音量' : '亮度')+' '+s[s.selected]+'/10 '+(s.editing ? '调节中' : '已聚焦');
    }
    c.restore();
    if (d.page === 5) {
      const outline = '#82949d';
      rect(48,1,3,2,outline);
      rect(47,3,5,1,outline);
      rect(47,4,1,10,outline);
      rect(51,4,1,10,outline);
      rect(47,14,5,1,outline);
      const available = Number.isInteger(battery) && battery >= 0 && battery <= 100;
      if (available) {
        const rows = Math.ceil(battery/10);
        const color = battery < 20 ? '#ff5953' : battery < 50 ? '#ffd65d' : '#85ec8f';
        if (rows) rect(48,14-rows,3,rows,color);
      } else {
        rect(48,8,3,1,outline);
      }
      canvas.setAttribute('aria-label', readout + (available ? ` · 电量 ${battery}%` : ' · 电量未知'));
      return;
    }
    const lampColors = ['#ff5953', '#ffd65d', lampDim ? '#5da564' : '#85ec8f'];
    if (lamp === 'red') {
      const phase = (now % 2400) / 2400;
      const strength = 0.625 - 0.375 * Math.cos(2 * Math.PI * phase);
      const channels = [255, 89, 83].map(level => Math.round(level * strength).toString(16).padStart(2, '0'));
      lampColors[0] = '#' + channels.join('');
    }
    const visibleLamp = lamp === 'yellow' && now % 800 >= 400 ? 'off' : lamp;
    rect(47,1,5,13,'#27343b');
    rect(48,0,3,1,'#465760');
    rect(48,14,3,1,'#465760');
    rect(48,4,3,1,'#35434a');
    rect(48,9,3,1,'#35434a');
    ['red','yellow','green'].forEach((key,i) => {
      const y=i*5+1;
      rect(48,y,3,3,visibleLamp===key ? lampColors[i] : '#000000');
    });
    canvas.setAttribute('aria-label',readout+' · Codex '+({
      off:'熄灯',red:'红灯呼吸',yellow:'黄灯闪烁',green:lampDim ? '暗绿灯（空闲）' : '亮绿灯'
    }[lamp]));
  }
  return {render,preview,weatherSamples};
})();
