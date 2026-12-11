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
      starAlpha: 1,
      tail: ['rgba(125,211,252,0)', 'rgba(125,211,252,0.38)', 'rgba(224,242,254,0.88)', '#FFFFFF'],
      core: '#FFFFFF',
      meteorHalo: '132,219,255',
      trace: .15
    },
    light: {
      base: ['#E3EBFA', '#EDF1FA', '#F4F3EF'],
      clouds: ['146,155,215', '128,192,215', '180,155,210'],
      cloudAlpha: [.19, .13, .12],
      far: ['#687DA8', '#889BBC'],
      stars: ['#526B9C', '#4784A9', '#A28366'],
      halos: ['106,133,189', '80,151,189', '167,137,99'],
      starAlpha: .69,
      tail: ['rgba(102,151,203,0)', 'rgba(102,151,203,0.32)', 'rgba(115,154,204,0.68)', '#EAF9FF'],
      core: '#FFFFFF',
      meteorHalo: '87,149,208',
      trace: .23
    }
  };

  const nebulae = [
    {x:.79, y:.24, radius:468, period:29, phase:.2},
    {x:.52, y:.47, radius:340, period:23, phase:1.8},
    {x:.25, y:.68, radius:415, period:34, phase:3.4}
  ];

  const depths = [
    {radius:[.45,.85], alpha:[.18,.42], period:[12,20], parallax:2},
    {radius:[.9,1.55], alpha:[.35,.82], period:[3.5,7.5], parallax:5},
    {radius:[1.6,2.2], alpha:[.62,.9], period:[4.5,8], parallax:9}
  ];

  let sky, base, cloudSprites, starHalos, starRays, meteorGlow;
  let width = 0, height = 0, bounds, titleBounds = [], stars = [];
  let visible = false, entered = false, staticDirty = true;
  let frame = 0, prevFrame = 0, time = 0, nextMeteor = .9, companionAt = Infinity;
  let firstMeteor = true, lastClick = -Infinity;
  let meteors = [], embers = [];
  let offsetX = 0, offsetY = 0, scrollOffset = 0;
  const pointer = {x:null, y:null};

  const rgba = (color, alpha) => 'rgba(' + color + ',' + alpha + ')';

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
    image.width = image.height = 64;
    const paint = image.getContext('2d');
    for (const [x,y] of [[32,0],[0,32]]) {
      const glow = paint.createLinearGradient(32-x,32-y,32+x,32+y);
      glow.addColorStop(0,rgba(color,0));
      glow.addColorStop(.5,rgba(color,.52));
      glow.addColorStop(1,rgba(color,0));
      paint.strokeStyle = glow;
      paint.lineWidth = 2.3;
      paint.beginPath();
      paint.moveTo(32-x,32-y);
      paint.lineTo(32+x,32+y);
      paint.stroke();
    }
    return image;
  }

  function refreshPalette() {
    const palette = document.documentElement.dataset.theme === 'dark' ? skies.dark : skies.light;
    if (palette === sky) return false;
    sky = palette;
    cloudSprites = sky.clouds.map((color,index) => makeGlow(color,sky.cloudAlpha[index]));
    starHalos = sky.halos.map(color => makeGlow(color,.28));
    starRays = sky.halos.map(makeRays);
    meteorGlow = makeGlow(sky.meteorHalo,.36);
    return true;
  }

  function seedStars() {
    let seed = 20261211;
    const random = () => {
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const count = Math.round(mix(140,190,clamp((width-360)/1100)));
    const close = Math.min(14,Math.round(count*.08));
    const middle = Math.round(count*.32);
    const far = count-close-middle;
    stars = Array.from({length:count}, (_,index) => {
      const depth = index < far ? 0 : index < far+middle ? 1 : 2;
      const layer = depths[depth];
      const x = random();
      const alongBand = random() < .42;
      const y = alongBand ? clamp(.81 - .64*x + (random()+random()-1)*.46,.018,.985) : random();
      const hue = random();
      return {
        depth, x, y,
        hue: depth === 0 ? Number(hue >= .5) : hue < .7 ? 0 : hue < .9 ? 1 : 2,
        radius:mix(...layer.radius,random()),
        phase:random()*tau,
        period:mix(...layer.period,random()),
        glow:mix(6,10,random()),
        rays:mix(5,9,random())
      };
    });
  }

  function measure() {
    if (art.hidden) return;
    const artBox = art.getBoundingClientRect();
    const lastStatus = nav.querySelector('.discovery-feedback') || nav.querySelector('#radar-crawl-clock') || nav;
    const bottom = lastStatus.getBoundingClientRect().bottom;
    const nextHeight = Math.ceil(bottom - artBox.top + 44);
    if (nextHeight <= 44 || artBox.width <= 0) return;
    if (height !== nextHeight) art.style.setProperty('--discovery-sky-height',nextHeight+'px');
    bounds = art.getBoundingClientRect();
    const nextWidth = bounds.width;
    const scale = Math.min(window.devicePixelRatio || 1,2);
    const pixelWidth = Math.round(nextWidth*scale);
    const pixelHeight = Math.round(nextHeight*scale);
    const paletteChanged = refreshPalette();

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
    if (!base || paletteChanged) {
      base = context.createLinearGradient(0,0,0,height);
      sky.base.forEach((color,index) => base.addColorStop([0,.53,1][index],color));
      staticDirty = true;
    }

    const previous = titleBounds;
    titleBounds = titles.flatMap(title => {
      textRange.selectNodeContents(title);
      return Array.from(textRange.getClientRects(), rect => ({
        left:rect.left-bounds.left, right:rect.right-bounds.left,
        top:rect.top-bounds.top, bottom:rect.bottom-bounds.top
      }));
    });
    staticDirty ||= titleBounds.length !== previous.length || titleBounds.some((box,index) =>
      Object.keys(box).some(key => Math.abs(box[key]-previous[index][key]) > .25));
  }

  function titleShade(x,y) {
    let alpha = 1;
    for (const box of titleBounds) {
      const distance = Math.hypot(Math.max(box.left-x,0,x-box.right),Math.max(box.top-y,0,y-box.bottom));
      if (distance < 38) alpha = Math.min(alpha,.25 + .75*smooth(distance/38));
    }
    return alpha;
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
    nebulae.forEach((cloud,index) => {
      const phase = time*tau/cloud.period + cloud.phase;
      const radius = clamp(cloud.radius*(.68+width*.00029),280,520);
      context.globalAlpha = .91 + Math.sin(phase)*.09;
      glow(cloudSprites[index],
        width*cloud.x + Math.cos(phase*.91)*20,
        height*cloud.y + Math.sin(phase)*12 + scrollOffset,
        radius,radius*.76);
    });

    for (const star of stars) {
      const layer = depths[star.depth];
      const x = width*star.x + offsetX*layer.parallax;
      const y = height*star.y + offsetY*layer.parallax + scrollOffset;
      const phase = .5 + Math.sin(time*tau/star.period + star.phase)*.5;
      const breath = star.depth === 0 ? .36+.3*phase+.34*(star.period-12)/8 : phase;
      const alpha = mix(...layer.alpha,breath) * sky.starAlpha * titleShade(x,y);
      context.globalAlpha = alpha;
      if (star.depth === 2) {
        glow(starHalos[star.hue],x,y,star.glow);
        glow(starRays[star.hue],x,y,star.rays);
      }
      dot(x,y,star.radius,star.depth === 0 ? sky.far[star.hue] : sky.stars[star.hue]);
    }
  }

  function addMeteor(near, demo = false) {
    if (meteors.length >= 2) return false;
    const angle = (demo ? 27 : between(22,34))*Math.PI/180;
    const dx = -Math.cos(angle), dy = Math.sin(angle);
    const distance = demo ? clamp(width*.38,190,312) : between(180,width < 520 ? 252 : 360);
    const x = near ? near.x-dx*distance*.36 : width*(demo ? .84 : between(.58,.93));
    const y = near ? near.y-dy*distance*.36-scrollOffset : height*(demo ? .21 : between(.08,.33));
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
    const tailX = x-meteor.dx*length, tailY = y-meteor.dy*length;
    const acrossX = meteor.dy, acrossY = -meteor.dx;
    const half = meteor.headWidth*.5;
    context.globalAlpha = alpha*titleShade(x,y);
    const gradient = context.createLinearGradient(tailX,tailY,x,y);
    sky.tail.forEach((color,index) => gradient.addColorStop([0,.52,.88,1][index],color));
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(tailX+acrossX*.05,tailY+acrossY*.05);
    context.lineTo(x+acrossX*half,y+acrossY*half);
    context.lineTo(x-acrossX*half,y-acrossY*half);
    context.lineTo(tailX-acrossX*.05,tailY-acrossY*.05);
    context.closePath();
    context.fill();
    glow(meteorGlow,x,y,meteor.halo);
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
        context.globalAlpha = .32*(1-age/ember.life)**2*titleShade(x,y);
        dot(x,y,ember.radius,sky.stars[1]);
      }
      for (const meteor of meteors) {
        const progress = clamp((time-meteor.born)/meteor.life);
        const point = meteorPoint(meteor,progress);
        const speed = (1-progress)**1.15;
        const length = Math.max(2, meteor.distance*.53*smooth(clamp(progress/.23))*(.13+.87*speed));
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
    art.style.opacity = 1-.55*(scrollOffset/(height*.11));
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
    nextMeteor = .9;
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
    if (!frame || event.detail < 1 || event.button !== 0 || event.target.closest(interactive) ||
        event.target.closest('h1,h2,h3,p,[role="status"]')) return;
    const x = event.clientX-bounds.left, y = event.clientY-bounds.top;
    const now = performance.now();
    if (x < 0 || x > width || y < 0 || y > height || now-lastClick < 600) return;
    if (addMeteor({x,y})) lastClick = now;
  });

  updateLayout();
})();
