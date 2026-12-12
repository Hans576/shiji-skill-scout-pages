(() => {
  const art = document.getElementById('discovery-backdrop');
  const canvas = art?.querySelector('canvas');
  const context = canvas?.getContext('2d');
  if (!context) return;

  const main = art.parentElement;
  const nav = document.getElementById('discovery-nav');
  const titles = [document.getElementById('view-title'), document.querySelector('.discovery-hero-title')];
  const textRange = document.createRange();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const interactive = 'button, a, input, select, textarea, label, summary, [role="button"], [contenteditable], .search-input-box';
  const tau = Math.PI * 2;
  const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
  const mix = (from, to, amount) => from + (to - from) * amount;
  const smooth = value => value * value * (3 - 2 * value);
  const between = (min, max) => mix(min, max, Math.random());

  const skies = {
    dark: {
      base: ['#050816', '#0A1024', '#0B0E14'],
      clouds: ['49,46,129', '14,116,144', '88,28,135'],
      cloudAlpha: [.16, .11, .12],
      far: ['#CBD5E1', '#94A3B8'],
      stars: ['#F8FAFC', '#BAE6FD', '#FEF3C7'],
      halos: ['214,228,255', '151,217,255', '249,222,178'],
      tail: ['rgba(125,211,252,0)', 'rgba(125,211,252,0.38)', 'rgba(224,242,254,0.88)', '#FFFFFF'],
      core: '#FFFFFF',
      meteorHalo: '132,219,255',
      trace: .15
    },
    light: {
      base: ['#EEF3FF', '#FAF9FF', '#F7F8FA'],
      far: ['#fcfdff', '#85aad9'],
      stars: ['#FFFFFF', '#5184BF', '#FDF2BB'],
      halos: ['255,254,250', '211,246,255', '255,242,200'],
      tail: ['rgba(228,243,255,0)', 'rgba(225,248,255,.7)', '#FAFEFF', '#FFFFFF'],
      core: '#FFFFFF',
      meteorHalo: '227,247,255',
      trace: .23
    }
  };

  const nebulae = [
    {x:.85, y:.21, radius:410, period:29, phase:.2},
    {x:.60, y:.44, radius:310, period:23, phase:1.8},
    {x:.28, y:.69, radius:340, period:34, phase:3.4}
  ];

  const depths = [
    {radius:[.45,.85], alpha:[.18,.42], period:[12,20], parallax:2},
    {radius:[.9,1.55], alpha:[.35,.82], period:[3.5,7.5], parallax:5},
    {radius:[1.6,2.2], alpha:[.62,.9], period:[4.5,8], parallax:9}
  ];

  let sky, base, dust, compact, sunriseGlow, cloudSprites, starHalos, starRays, meteorGlow;
  let width = 0, height = 0, bounds, titleBounds = [], stars = [];
  let searchBounds, skyLimit = 0;
  let visible = false, entered = false, staticDirty = true;
  let frame = 0, prevFrame = 0, time = 0, nextMeteor = .84, companionAt = Infinity;
  let firstMeteor = true, lastClick = -Infinity;
  let meteors = [], embers = [];
  let offsetX = 0, offsetY = 0, scrollOffset = 0;
  const pointer = {x:null, y:null};

  const rgba = (color, alpha) => 'rgba(' + color + ',' + alpha + ')';
  const bell = (distance, spread) => Math.exp(-((distance/spread)**2));

  function grainAt(x,y) {
    const hash = Math.imul(x,374761393) + Math.imul(y,668265263);
    return ((Math.imul(hash^(hash>>>13),1274126177)>>>0)/4294967295);
  }

  function cloudNoise(x,y) {
    const left = Math.floor(x), top = Math.floor(y);
    const dx = smooth(x-left), dy = smooth(y-top);
    const upper = mix(grainAt(left,top),grainAt(left+1,top),dx);
    const lower = mix(grainAt(left,top+1),grainAt(left+1,top+1),dx);
    return mix(upper,lower,dy);
  }

  // One shared path for the mist, its dark lanes and the finer stellar dust.
  // On a phone, lift the arc above the search field.
  const ridge = (x, compact) => compact
    ? .63-.59*x+.025*Math.sin(x*7)
    : .98-1.02*x+.046*Math.sin(7*x-2);
  const fields = new Map();

  function skyTexture(day, compact) {
    const key = 2*Number(day)+Number(compact);
    if (fields.has(key)) return fields.get(key);
    const image = document.createElement('canvas');
    const w = image.width = compact ? 220 : 480;
    const h = image.height = 144;
    const brush = image.getContext('2d');
    const pixels = brush.createImageData(w,h);
    const data = pixels.data;
    // Warp the dust lane before adding finer detail. Keep the most luminous
    // part in the open sky, fading to quieter blue over the navigation.
    for (let col=0;col<w;col++) {
      const x = col/(w-1);
      const center = ridge(x,compact);
      const east = smooth(clamp((x-.08)/.82));
      const bulge = bell(x-.75,.135);
      const tide = .23+.77*east;
      const plum = bell(x-.54,.115)+.6*bell(x-.97,.085);
      for (let row=0;row<h;row++) {
        const y = row/(h-1);
        const offset = 4*(row*w+col);
        const veil = 1-smooth(clamp((y-.46)/.36));
        if (!veil) continue;
        const u = x*(compact ? 4 : 9);
        const v = y*3+x*1.8;
        const shape = cloudNoise(u+7,v+13)-.5;
        const warp = cloudNoise(u*2.4+shape,v*2.4+7)-.5;
        const curl = cloudNoise(u*5+warp,v*5+shape)-.5;
        const fine = cloudNoise(u*12+curl,v*12+warp)-.5;
        const grain = grainAt(col,row)-.5;
        const f = shape*.54+warp*.5+curl*.38+fine*.28+grain*.16;
        const d = y-center+shape*.17+warp*.071+curl*.038+fine*.014;
        const mist = bell(d,.28+shape*.1);
        const wisp = bell(y-.44+x*.66+warp*.06,.135)*bell(x-.46,.22)*(.56+f);
        const gas = bell(d,.115+warp*.07);
        const core = bell(d+.018,.061+curl*.05);
        const rift = bell(d-.014+curl*.08+fine*.041,.03+warp*.038)*clamp(.53+1.7*fine+warp)
          +.24*bell(d+.057-shape*.052+fine*.018,.016);
        const stream = clamp((.45*gas+.55*core)*(.71+f+.25*warp)*(1-.75*rift));
        if (day) {
          // Cool sky above a sunlit bank of warm, broken cirrus.
          const arc = y-(compact ? .53-.41*x : .17+1.28*(1.02-x)**2);
          const wind = arc+.068*shape+.04*warp+.014*curl;
          const blue = (.26+.74*east)*clamp(.84-y*.98+.32*mist+.2*f+.24*wisp);
          const warmth = clamp(.32*bell(wind-.10,.21)+.65*bell(wind-.041,.084)*(.82+f)+.28*stream);
          const white = clamp(.18*gas+.59*bell(wind,.024+warp*.022)*(.86+f)+.21*stream+.16*bulge*mist);
          const a = clamp(blue+.45*warmth+.2*white);
          const brushLight = (a,b)=>mix(mix(a,b,warmth),255,white);
          data[offset] = brushLight(84+50*plum+24*f,255);
          data[offset+1] = brushLight(147+24*f,195);
          data[offset+2] = brushLight(245+5*f,175);
          data[offset+3] = 255*a*veil;
        } else {
          // Indigo scattered light, ice blue knots and a hint of rose dust.
          const knot = stream*(.62+.61*bulge);
          const haze = mist*(.61+.81*f);
          const warm = (plum+.34*bulge)*(.42+stream);
          data[offset] = 35+56*warm+92*knot+25*haze;
          data[offset+1] = 68+65*knot+35*haze+20*east-25*warm;
          data[offset+2] = 168+59*haze+65*knot;
          data[offset+3] = 255*veil*tide*clamp(.16*wisp+.26*haze+.14*gas*(1-rift)+.51*knot+.052*grain);
        }
      }
    }
    brush.putImageData(pixels,0,0);
    fields.set(key,image);
    return image;
  }

  function seeded(seed) {
    return () => {
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  // Cache sub-pixel dust at display resolution. Its small islands leave
  // real gaps between the groups without hundreds of per-frame paths.
  function makeDust(scale) {
    const image = document.createElement('canvas');
    image.width = Math.ceil(width*scale);
    image.height = Math.ceil(height*scale);
    const brush = image.getContext('2d');
    brush.scale(scale,scale);
    const random = seeded(3713);
    const day = sky === skies.light;
    const colors = day ? ['#fff','#fffefa','#deefff'] : ['#f9ffff','#bbdeff','#ffd8b1'];
    const clusters = Math.round(clamp(width/30,11,51));
    for(let group=0;group<clusters;group++){
      const cx = .035+.96*random()**.71;
      const cy = group%4===0 ? random()*.46 : ridge(cx,compact)+(random()-.5)*.37;
      const span = mix(11,59,random());
      const count = Math.round(mix(11,44,random()));
      for(let i=0;i<count;i++){
        const x = cx*width+(random()+random()-1)*span*2;
        const y = cy*height+(random()+random()-1)*span*.81-(x-cx*width)*.23;
        const size = mix(.48,1.42,random()**2);
        const fade = clearSky(x,y);
        brush.globalAlpha = fade*mix(.17,.71,random())*(day ? 1 : .91);
        brush.fillStyle = colors[Math.floor(3*random())];
        brush.fillRect(x,y,size,size);
      }
    }
    return image;
  }

  function makeGlow(color, alpha) {
    const image = document.createElement('canvas');
    image.width = image.height = 96;
    const paint = image.getContext('2d');
    const glow = paint.createRadialGradient(48, 48, 0, 48, 48, 48);
    glow.addColorStop(0, rgba(color, alpha));
    glow.addColorStop(.35, rgba(color, alpha * .49));
    glow.addColorStop(.7, rgba(color, alpha * .11));
    glow.addColorStop(1, rgba(color, 0));
    paint.fillStyle = glow;
    paint.fillRect(0, 0, 96, 96);
    return image;
  }

  function makeRays(color) {
    const image = document.createElement('canvas');
    image.width = image.height = 128;
    const brush = image.getContext('2d');
    brush.translate(64,64);
    // A pearl-white core with diffraction spikes that taper in both axes.
    for(const [x,y,a] of [[63,4,1],[49,3.6,.9],[63,11,.19],[49,10,.14]]){
      const light = brush.createLinearGradient(-x,0,x,0);
      light.addColorStop(0,rgba(color,0));
      light.addColorStop(.36,rgba(color,a*.72));
      light.addColorStop(.5,'white');
      light.addColorStop(.64,rgba(color,a*.72));
      light.addColorStop(1,rgba(color,0));
      brush.fillStyle=light;
      brush.beginPath();
      brush.moveTo(-x,0); brush.lineTo(0,-y); brush.lineTo(x,0); brush.lineTo(0,y);
      brush.fill();
      brush.rotate(Math.PI/2);
    }
    return image;
  }

  function refreshPalette() {
    const palette = document.documentElement.dataset.theme === 'dark' ? skies.dark : skies.light;
    if (palette === sky) return false;
    sky = palette;
    if (sky === skies.dark) {
      cloudSprites = sky.clouds.map((color,index) => makeGlow(color,sky.cloudAlpha[index]));
    } else {
      sunriseGlow = makeGlow('255,248,235',.48);
    }
    starHalos = sky.halos.map(color => makeGlow(color,sky === skies.dark ? .38 : .54));
    starRays = sky.halos.map(makeRays);
    meteorGlow = makeGlow(sky.meteorHalo,.44);
    return true;
  }

  function seedStars() {
    const random = seeded(73814);
    const count = Math.round(mix(140,190,clamp((width-360)/1100)));
    const close = Math.min(14,Math.round(count*.08));
    const far = count-close-Math.round(count*.32);
    // Break up the arc with a handful of well-separated bright stars.
    const anchors = compact
      ? [[.85,.177,1,1],[.68,.093,.64,0],[.937,.283,.46,2],[.43,.065,.45,1]]
      : [[.766,.302,1,1],[.907,.127,.71,0],[.641,.233,.58,2],[.88,.496,.53,1],
         [.397,.20,.56,0],[.536,.298,.4,1],[.974,.272,.32,2],[.14,.064,.35,1]];
    stars = Array.from({length:count}, (_,index) => {
      const depth = index < far ? 0 : index < count-close ? 1 : 2;
      const layer = depths[depth];
      const anchor = anchors[index-count+close];
      let x = random(), y = random()*.66;
      if(random()<.36) y = ridge(x,compact)+(random()+random()-1)*.4;
      if(y<0 || y>.68) y=random()*.64;
      if(anchor) [x,y]=anchor;
      const color = random();
      const size = anchor ? anchor[2] : random()**1.7;
      return {
        depth,x,y,
        hue:anchor ? anchor[3] : depth===0 ? Number(color>=.5) : color<.7 ? 0 : color<.9 ? 1 : 2,
        radius:mix(...layer.radius,size),
        prominence:anchor ? 1 : mix(depth===2 ? .48 : .76,1,random()),
        phase:random()*tau,period:mix(...layer.period,random()),
        glow:anchor ? 9+anchor[2]*7 : mix(6,10,random()),
        rays:anchor ? 4+anchor[2]*10 : depth===2 ? 4 : 0
      };
    });
  }

  function measure() {
    if (art.hidden) return;
    const artBox = art.getBoundingClientRect();
    // Hidden controls report a zero rectangle even when the hero is far
    // above the viewport. Never treat the viewport origin as the hero edge.
    const rows = [main.querySelector('#discovery-search-shell'), nav.querySelector('.discovery-nav-row'),
      nav.querySelector('#radar-crawl-clock'), nav.querySelector('.discovery-feedback')];
    const bottom = Math.max(...rows.filter(el=>el?.getClientRects().length).map(el=>el.getBoundingClientRect().bottom));
    const nextHeight = Math.ceil(bottom - artBox.top + 44);
    if (nextHeight <= 44 || artBox.width <= 0) return;
    if (height !== nextHeight) art.style.setProperty('--discovery-sky-height',nextHeight+'px');
    bounds = art.getBoundingClientRect();
    const nextWidth = bounds.width;
    const scale = Math.min(window.devicePixelRatio || 1,2);
    const pixelWidth = Math.round(nextWidth*scale);
    const pixelHeight = Math.round(nextHeight*scale);
    const paletteChanged = refreshPalette();
    compact = nextWidth < 570;
    if (nextWidth !== width || nextHeight !== height || pixelWidth !== canvas.width || pixelHeight !== canvas.height || !base) {
      const widthChanged = nextWidth !== width;
      width = nextWidth;
      height = nextHeight;
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      context.setTransform(pixelWidth/width,0,0,pixelHeight/height,0,0);
      if (widthChanged) seedStars();
      base = null;
    }
    const resized = !base || paletteChanged;
    if (resized) {
      base = context.createLinearGradient(0,0,0,height);
      sky.base.forEach((color,index) => base.addColorStop([0,.53,1][index],color));
    }

    const bar = rows[0].querySelector('.search-bar-wrap').getBoundingClientRect();
    const nextLimit = rows[1]?.getClientRects().length ? rows[1].getBoundingClientRect().top-bounds.top : bar.bottom-bounds.top+12;
    const previous = titleBounds;
    const nextBar = {left:bar.left-bounds.left,right:bar.right-bounds.left,top:bar.top-bounds.top,bottom:bar.bottom-bounds.top};
    const moved = (a,b) => !b || Object.keys(a).some(key=>Math.abs(a[key]-b[key])>.25);
    const controlsChanged = Math.abs(skyLimit-nextLimit)>.25 || moved(nextBar,searchBounds);
    skyLimit = nextLimit;
    searchBounds = nextBar;
    titleBounds = titles.flatMap(title => {
      textRange.selectNodeContents(title);
      return Array.from(textRange.getClientRects(), rect => ({
        left:rect.left-bounds.left, right:rect.right-bounds.left,
        top:rect.top-bounds.top, bottom:rect.bottom-bounds.top
      }));
    });
    if (resized || controlsChanged || titleBounds.length !== previous.length ||
        titleBounds.some((box,index)=>moved(box,previous[index]))) {
      staticDirty = true;
      dust = null;
    }
  }

  function titleShade(x,y) {
    let alpha = 1;
    for (const box of titleBounds) {
      const distance = Math.hypot(Math.max(box.left-x,0,x-box.right),Math.max(box.top-y,0,y-box.bottom));
      if (distance < 38) alpha = Math.min(alpha,.25 + .75*smooth(distance/38));
    }
    return alpha;
  }

  function clearSky(x,y) {
    if(y>=skyLimit) return 0;
    const b = searchBounds;
    const dist = Math.max(b.left-x,x-b.right,b.top-y,y-b.bottom);
    if (dist<=0) return 0;
    return titleShade(x,y)*smooth(clamp((skyLimit-y)/36))*smooth(clamp(dist/16));
  }

  function dot(x,y,radius,color) {
    context.fillStyle = color;
    context.beginPath();
    context.arc(x,y,radius,0,tau);
    context.fill();
  }

  function glow(image,x,y,radiusX,radiusY = radiusX) {
    context.drawImage(image,x-radiusX,y-radiusY,radiusX*2,radiusY*2);
  }

  function paintSky() {
    context.globalAlpha = 1;
    context.fillStyle = base;
    context.fillRect(0,0,width,height);
    const day = sky === skies.light;
    const atmosphere = skyTexture(day,compact);
    if (day) {
      const x = .74+Math.sin(time*.21)*.072;
      const y = compact ? .53-.41*x : .17+1.28*(1.02-x)**2;
      context.globalAlpha = .62;
      glow(sunriseGlow,width*x,height*y+scrollOffset,clamp(width*.14,56,180),height*.31);
    } else {
      nebulae.forEach((cloud,index) => {
        const phase = time*tau/cloud.period + cloud.phase;
        const radius = clamp(cloud.radius*(.68+width*.00029),280,520);
        context.globalAlpha = .91 + Math.sin(phase)*.09;
        glow(cloudSprites[index],
          width*cloud.x + Math.cos(phase*.91)*20,
          height*cloud.y + Math.sin(phase)*12 + scrollOffset,
          radius,radius*.76);
      });
    }
    context.globalAlpha = .958+.042*Math.sin(time*tau/31);
    context.drawImage(atmosphere,-6+4*Math.sin(time*tau/33)+offsetX,-3+scrollOffset+offsetY,width+12,height+6);
    context.globalAlpha = 1;
    dust ??= makeDust(canvas.width/width);
    context.drawImage(dust,offsetX*1.3,offsetY*1.3+scrollOffset,width,height);

    for (const star of stars) {
      const layer = depths[star.depth];
      const x = width*star.x + offsetX*layer.parallax + Math.sin(time*.21+star.phase)*star.depth*.52;
      const y = height*star.y + offsetY*layer.parallax + scrollOffset;
      const fade = clearSky(x,y);
      if(fade<=.01) continue;
      const phase = .5 + Math.sin(time*tau/star.period + star.phase + .18*Math.sin(time*.73+star.phase))*.5;
      const breath = star.depth === 0 ? .36+.3*phase+.34*(star.period-12)/8 : phase;
      const alpha = mix(...layer.alpha,breath) * star.prominence * fade;
      context.globalAlpha = alpha;
      let color = star.depth === 0 ? sky.far[star.hue] : sky.stars[star.hue];
      if (star.depth === 2) {
        const pulse = phase**4;
        const size = star.glow*(.8+.46*pulse);
        context.globalAlpha = alpha*(day ? .45 : .74);
        glow(starHalos[star.hue],x,y,size*1.8);
        context.globalAlpha = alpha;
        glow(starHalos[star.hue],x,y,size*.63);
        const spike = star.rays*(.74+.82*pulse);
        glow(starRays[star.hue],x,y,spike,spike*1.25);
        context.globalAlpha = Math.min(1,alpha*1.25);
        color = '#FFFEFA';
      }
      dot(x,y,star.radius*(star.depth===2 ? .83 : 1),color);
    }
  }

  function addMeteor(near, demo = false) {
    if (meteors.length >= 2) return false;
    const angle = (demo ? 27 : between(22,34))*Math.PI/180;
    const dx = -Math.cos(angle), dy = Math.sin(angle);
    const distance = demo ? clamp(width*.38,190,312) : between(180,width < 520 ? 252 : 360);
    const x = near ? near.x-dx*distance*.36 : width*(demo ? .955 : between(.61,.98));
    const y = near ? near.y-dy*distance*.36-scrollOffset : height*(demo ? .062 : between(.018,.212));
    meteors.push({
      x,y,dx,dy,distance,
      born:time, life:demo ? .94 : between(.65,1.15),
      headWidth:between(1.8,2.4), core:between(1.6,2.1), halo:between(9,14),
      dust:Array.from({length:Math.floor(between(3,7))},(_,index) => .34+index*.068+between(0,.043))
    });
    return true;
  }

  function meteorPoint(meteor,progress) {
    const travel = meteor.distance * (1 - (1-progress)**2.15);
    return {x:meteor.x+meteor.dx*travel, y:meteor.y+meteor.dy*travel};
  }

  function advanceMeteors() {
    meteors = meteors.filter(meteor => {
      const progress = clamp((time-meteor.born)/meteor.life);
      while (meteor.dust.length && progress >= meteor.dust[0]) {
        const point = meteorPoint(meteor,meteor.dust.shift());
        embers.push({
          x:point.x+between(-2.3,2.3), y:point.y+between(-2.3,2.3),
          vx:between(-5,5), vy:between(-3,7), born:time,
          life:between(.35,.55), radius:between(.5,.9)
        });
      }
      return progress < 1;
    });
    embers = embers.filter(ember => time-ember.born < ember.life);

    if (time >= nextMeteor) {
      if (addMeteor(null,firstMeteor) && Math.random() < .15) companionAt = time+between(.35,.6);
      firstMeteor = false;
      nextMeteor = time+between(2.2,4.6);
    }
    if (time >= companionAt) {
      addMeteor();
      companionAt = Infinity;
    }
  }

  function drawStreak(meteor,x,y,length,alpha) {
    const shade = alpha*titleShade(x,y)*smooth(clamp((skyLimit-y)/36));
    const half = meteor.headWidth*.5;
    context.save();
    context.translate(x,y);
    context.rotate(Math.atan2(meteor.dy,meteor.dx));
    const ink = context.createLinearGradient(-length,0,0,0);
    sky.tail.forEach((color,index) => ink.addColorStop([0,.52,.88,1][index],color));
    context.fillStyle = ink;
    // A soft outer ion trail and a sharply tapered filament share one path.
    for (const [spread,opacity] of [[5,.055],[2.45,.14],[1,.96]]) {
      context.globalAlpha = opacity*shade;
      context.beginPath();
      context.moveTo(-length,0);
      context.lineTo(0,-half*spread);
      context.lineTo(0,half*spread);
      context.closePath();
      context.fill();
    }
    context.globalAlpha = shade;
    glow(meteorGlow,0,0,meteor.halo*1.6,meteor.halo*.84);
    glow(meteorGlow,0,0,meteor.halo*.56);
    context.restore();
    context.globalAlpha = shade;
    glow(starRays[1],x,y,meteor.halo*.66);
    dot(x,y,meteor.core,sky.core);
  }

  function paint(frozen = false) {
    paintSky();
    if (frozen) {
      drawStreak({dx:-.89,dy:.455,headWidth:1.8,core:1.6,halo:9},width*.76,height*.28,
        clamp(width*.19,48,110),sky.trace);
    } else {
      for (const ember of embers) {
        const age = time-ember.born;
        const x = ember.x+ember.vx*age, y = ember.y+ember.vy*age+scrollOffset;
        context.globalAlpha = .68*(1-age/ember.life)**1.6*titleShade(x,y);
        dot(x,y,ember.radius,sky.stars[1]);
      }
      for (const meteor of meteors) {
        const progress = clamp((time-meteor.born)/meteor.life);
        const point = meteorPoint(meteor,progress);
        const speed = (1-progress)**1.15;
        const length = Math.max(2, meteor.distance*.83*smooth(clamp(progress/.33))*(.11+.89*speed));
        const alpha = (.82+.18*smooth(clamp(progress/.16)))*smooth(clamp((1-progress)/.35));
        drawStreak(meteor,point.x,point.y+scrollOffset,length,alpha);
      }
    }
    context.globalAlpha = 1;
  }

  function updateOffsets(dt) {
    const x = pointer.x === null ? -1 : pointer.x-bounds.left;
    const y = pointer.y === null ? -1 : pointer.y-bounds.top;
    const active = x >= 0 && x <= width && y >= 0 && y <= height;
    const easing = 1-Math.exp(-7*dt);
    offsetX = mix(offsetX,active ? 1-2*x/width : 0,easing);
    offsetY = mix(offsetY,active ? 1-2*y/height : 0,easing);
    scrollOffset = mix(scrollOffset,clamp(-bounds.top,0,height)*.11,easing);
    const opacity = (1-.55*(scrollOffset/(height*.11))).toFixed(3);
    if (Number(art.style.opacity || 1) !== Number(opacity)) art.style.opacity = opacity;
  }

  const canPaint = () => entered && visible && !document.hidden && width > 0 && height > 0;

  function animate(now) {
    frame = 0;
    if (!canPaint() || reduced.matches) return;
    const dt = prevFrame ? clamp((now-prevFrame)/1000,.001,.085) : 1/60;
    prevFrame = now;
    time += dt;
    updateOffsets(dt);
    advanceMeteors();
    paint();
    frame = requestAnimationFrame(animate);
  }

  function resetScene() {
    time = 0;
    nextMeteor = .84;
    companionAt = Infinity;
    firstMeteor = true;
    lastClick = -Infinity;
    meteors = [];
    embers = [];
    pointer.x = pointer.y = null;
    offsetX = offsetY = scrollOffset = 0;
    art.style.opacity = '';
    staticDirty = true;
  }

  function synchronize() {
    const activeView = !art.hidden;
    if (entered !== activeView) {
      entered = activeView;
      resetScene();
      visible = entered && bounds?.bottom > 0 && bounds.top < window.innerHeight;
    }
    if (!canPaint() || reduced.matches) {
      if (frame) cancelAnimationFrame(frame);
      frame = prevFrame = 0;
      if (canPaint() && staticDirty) {
        paint(true);
        staticDirty = false;
      }
      return;
    }
    staticDirty = false;
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function updateLayout() {
    measure();
    synchronize();
  }

  const layoutObserver = new ResizeObserver(updateLayout);
  for (const element of [main.querySelector('.page-header'),main.querySelector('#discovery-search-shell'),nav,main.querySelector('#banner-host')]) {
    layoutObserver.observe(element);
  }
  new MutationObserver(updateLayout).observe(nav,{childList:true,subtree:true});
  const settings = new MutationObserver(updateLayout);
  settings.observe(art,{attributes:true,attributeFilter:['hidden']});
  settings.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRect.height > 0;
    if (visible) bounds = entry.boundingClientRect;
    synchronize();
  }).observe(art);
  window.addEventListener('resize',updateLayout);
  window.addEventListener('scroll',() => {
    if (entered && visible && !reduced.matches) bounds = art.getBoundingClientRect();
  },{passive:true});
  document.addEventListener('visibilitychange',synchronize);
  reduced.addEventListener('change',() => {
    resetScene();
    synchronize();
  });
  main.addEventListener('pointermove',event => {
    if (!frame || event.pointerType === 'touch') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  },{passive:true});
  main.addEventListener('pointerleave',() => { pointer.x = pointer.y = null; });
  main.addEventListener('click',event => {
    if (!frame || !event.detail || event.button !== 0 || event.target.closest(interactive) ||
        event.target.closest('p,[role="status"]')) return;
    const x = event.clientX-bounds.left, y = event.clientY-bounds.top;
    const now = performance.now();
    if (x < 0 || x > width || y < 0 || y > height || now-lastClick < 600) return;
    if (titleBounds.some(r=>x>=r.left && x<=r.right && y>=r.top && y<=r.bottom)) return;
    if (addMeteor({x,y})) lastClick = now;
  });

  updateLayout();
})();
