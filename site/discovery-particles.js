(() => {
  const art = document.getElementById('discovery-backdrop');
  const canvas = art?.querySelector('canvas');
  const context = canvas?.getContext('2d');
  if (!context) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const titles = [document.getElementById('view-title'), document.querySelector('.discovery-hero-title')].filter(Boolean);
  const clamp = (value,min = 0,max = 1) => Math.min(max,Math.max(min,value));
  const ease = value => value*value*(3-2*value);
  const damp = (rate,dt) => 1-Math.exp(-rate*dt);
  const circle = Math.PI*2;
  const responsiveCount = width => Math.round(clamp(85+(width-360)*.042,85,130));
  const skies = {
    dark:{
      clouds:['#4F46E5','#06B6D4','#7C3AED','#C084FC'],
      reading:['#7C3AED','#5976CF','#6856CE','#A78BFA'],
      alpha:[.16,.13,.15,.11], dust:['#A6BCFF','#A0E3EB','#C1A5EE'], spot:'#7CBDFF', spotAlpha:.115,
      blend:'screen'
    },
    light:{
      clouds:['#818CF8','#38BDF8','#818CF8','#E879F9'],
      reading:['#9B8FEA','#7DADEB','#AA94EB','#D3A2E8'],
      alpha:[.105,.08,.095,.07], dust:['#7885C4','#628DA5','#A47CAC'], spot:'#94B5EC', spotAlpha:.065,
      blend:'multiply'
    }
  };
  const layers = [
    {ratio:.45, radius:[.7,1.1], alpha:[.18,.30], parallax:.12, wind:.18},
    {ratio:.40, radius:[1.3,2.1], alpha:[.32,.55], parallax:.32, wind:.72},
    {ratio:.15, radius:[2.8,4.8], alpha:[.10,.22], parallax:.62, wind:1}
  ];
  const hubs = [
    {x:.20,y:.20,r:455, phase:0.5, pace:.14},
    {x:.75,y:.31,r:490, phase:2.5, pace:.12},
    {x:.47,y:.58,r:565, phase:4.2, pace:.09},
    {x:.92,y:.08,r:340, phase:5.5, pace:.15}
  ];
  const range = document.createRange();
  const pointer = {clientX:null,clientY:null};
  const light = {x:0,y:0,vx:0,vy:0,strength:0};
  let width=0,height=0,frame=0,last=0,time=0,scrollT=0,scrollTarget=0;
  let theme, sky, sprites=[], dust=[], textBoxes=[], viewportBox, inView=false;

  function rgb(hex) {
    return [1,3,5].map(index=>parseInt(hex.slice(index,index+2),16));
  }

  function tint(a,b,factor) {
    return a.map((value,index)=>Math.round(value+(b[index]-value)*factor));
  }

  const rgba = (channels,opacity)=>'rgba('+channels.join(',')+','+opacity+')';

  function sprite(channels,layer) {
    const image = document.createElement('canvas');
    image.width = image.height = 32;
    const paint = image.getContext('2d');
    const gradient = paint.createRadialGradient(16,16,0,16,16,16);
    gradient.addColorStop(0,rgba(channels,1));
    gradient.addColorStop(layer===1 ? .32 : .24,rgba(channels,.68));
    gradient.addColorStop(.65,rgba(channels,layer===1 ? .25 : .17));
    gradient.addColorStop(1,rgba(channels,0));
    paint.fillStyle = gradient;
    paint.fillRect(0,0,32,32);
    return image;
  }

  function refreshTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    if (theme===next) return;
    theme = next;
    const palette = skies[theme];
    sky = {...palette,clouds:palette.clouds.map(rgb),reading:palette.reading.map(rgb),colors:palette.dust.map(rgb),spot:rgb(palette.spot)};
    sprites = sky.colors.map(channels=>[null,sprite(channels,1),sprite(channels,2)]);
  }

  function seedDust() {
    let seed=1927;
    const random = () => {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
    const between = ([min,max])=>min+(max-min)*random();
    const count = responsiveCount(width);
    const far = Math.round(count*layers[0].ratio);
    const mid = Math.round(count*layers[1].ratio);
    dust = Array.from({length:count},(_,index)=>{
      const depth = index<far ? 0 : index<far+mid ? 1 : 2;
      const layer = layers[depth];
      return {depth,layer,x:random()*width,y:random()*height,r:between(layer.radius),
        alpha:between(layer.alpha),phase:random()*circle,pace:between([.18,.48]),
        color:Math.floor(random()*sky.colors.length),ox:0,oy:0,vx:0,vy:0,glow:0};
    });
  }

  function readScroll() {
    if (art.hidden) return;
    viewportBox = art.getBoundingClientRect();
    scrollTarget = clamp(-viewportBox.top/(height*.82 || 1));
  }

  function measure() {
    if (art.hidden) return;
    refreshTheme();
    readScroll();
    const w = viewportBox.width, h = viewportBox.height;
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio || 1,1.5);
    const backingWidth = Math.round(w*scale), backingHeight = Math.round(h*scale);
    if (canvas.width!==backingWidth || canvas.height!==backingHeight || w!==width || h!==height) {
      width=w;
      height=h;
      canvas.width=backingWidth;
      canvas.height=backingHeight;
      context.setTransform(backingWidth/width,0,0,backingHeight/height,0,0);
      seedDust();
    }
    textBoxes = titles.flatMap(title=>{
      if (!title.getClientRects().length) return [];
      range.selectNodeContents(title);
      const box = range.getBoundingClientRect();
      return [{left:box.left-viewportBox.left,right:box.right-viewportBox.left,
        top:box.top-viewportBox.top,bottom:box.bottom-viewportBox.top}];
    });
    readScroll();
  }

  function titleShade(x,y) {
    let alpha=1;
    for (const box of textBoxes) {
      const distance = Math.hypot(Math.max(box.left-x,0,x-box.right),Math.max(box.top-y,0,y-box.bottom));
      alpha = Math.min(alpha,.3+.7*ease(clamp(distance/40)));
    }
    return alpha;
  }

  function softGlow(x,y,radius,channels,opacity,stretchX=1,stretchY=1) {
    context.save();
    context.translate(x,y);
    context.scale(stretchX,stretchY);
    const glow = context.createRadialGradient(0,0,0,0,0,radius);
    glow.addColorStop(0,rgba(channels,opacity));
    glow.addColorStop(.30,rgba(channels,opacity*.65));
    glow.addColorStop(.63,rgba(channels,opacity*.19));
    glow.addColorStop(.86,rgba(channels,opacity*.025));
    glow.addColorStop(1,rgba(channels,0));
    context.fillStyle = glow;
    context.fillRect(-radius,-radius,radius*2,radius*2);
    context.restore();
  }

  function aurora() {
    context.globalCompositeOperation = sky.blend;
    const morph = ease(scrollT);
    hubs.forEach((hub,index)=>{
      const {x,y,r,phase,pace} = hub;
      const driftX = Math.sin(time*pace+phase)*.065+Math.sin(time*pace*.61+phase*2)*.028;
      const driftY = Math.cos(time*pace*1.29+phase)*.072;
      const direction = index%2 ? -1 : 1;
      const breathe = .91+.09*Math.sin(time*.22+phase);
      softGlow(width*(x+driftX+direction*morph*.084),height*(y+driftY-morph*.11),
        clamp(r*(.76+width*.00029),320,580),tint(sky.clouds[index],sky.reading[index],morph),
        sky.alpha[index]*breathe*(1-.51*morph),1.35,.76+index*.04);
    });
    context.globalCompositeOperation = 'source-over';
  }

  function moveLight(dt) {
    const x = pointer.clientX-viewportBox.left;
    const y = pointer.clientY-viewportBox.top;
    const active = pointer.clientX!==null && x>=0 && x<=width && y>=0 && y<=height;
    const move = damp(10,dt);
    const fade = damp(active?6:4,dt);
    if (active && light.strength<.008) {
      light.x=x;
      light.y=y;
    }
    const previousX=light.x, previousY=light.y;
    if (active) {
      light.x+=(x-light.x)*move;
      light.y+=(y-light.y)*move;
    }
    light.vx += ((light.x-previousX)/dt-light.vx)*damp(12,dt);
    light.vy += ((light.y-previousY)/dt-light.vy)*damp(12,dt);
    light.strength += (Number(active)-light.strength)*fade;
  }

  function displace(point,x,y,dt) {
    const dx=x+point.ox-light.x, dy=y+point.oy-light.y;
    const distance=Math.hypot(dx,dy);
    const speed=Math.hypot(light.vx,light.vy);
    const strength=light.strength*ease(clamp(1-distance/150))*clamp(speed/500);
    const radial = distance>0 ? strength/distance : 0;
    const flow = speed>0 ? strength/speed : 0;
    const shear = (dx*light.vy-dy*light.vx)<0 ? -1 : 1;
    const driftX = (light.vx*.86-light.vy*.23*shear)*flow+dx*radial*.79;
    const driftY = (light.vy*.86+light.vx*.23*shear)*flow+dy*radial*.79;
    const friction=Math.exp(-4.1*dt);
    point.vx=(point.vx+(driftX*850*point.layer.wind-point.ox*15)*dt)*friction;
    point.vy=(point.vy+(driftY*850*point.layer.wind-point.oy*15)*dt)*friction;
    point.ox+=point.vx*dt;
    point.oy+=point.vy*dt;
    point.glow+=(strength*.46-point.glow)*damp(4,dt);
  }

  function drawDust(dt) {
    for (const point of dust) {
      const phase=point.phase, sway=time*point.pace;
      const baseX=point.x+Math.sin(sway*.71+phase)*(5+point.depth*3);
      const baseY=point.y+Math.cos(sway*.64+phase)*(4+point.depth*2)-scrollT*height*.64*point.layer.parallax;
      if (dt) displace(point,baseX,baseY,dt);
      const x=baseX+point.ox, y=baseY+point.oy;
      const breath=.86+.14*Math.sin(sway+phase);
      context.globalAlpha=point.alpha*breath*(1+point.glow)*titleShade(x,y)*(1-.50*scrollT);
      if (point.depth===0) {
        context.fillStyle=sky.dust[point.color];
        context.beginPath();
        context.arc(x,y,point.r,0,circle);
        context.fill();
      } else {
        const extent=point.r*(point.depth===1 ? 1.85 : 1.42);
        context.drawImage(sprites[point.color][point.depth],x-extent,y-extent,extent*2,extent*2);
      }
    }
    context.globalAlpha=1;
  }

  function paint(dt) {
    context.clearRect(0,0,width,height);
    aurora();
    drawDust(dt);
    if (light.strength>.012 && !reduce.matches) {
      softGlow(light.x,light.y,220,sky.spot,
        sky.spotAlpha*light.strength*titleShade(light.x,light.y)*(1-.58*scrollT));
    }
  }

  const running = () => width>0 && !art.hidden && !document.hidden && inView && !reduce.matches;

  function animate(now) {
    frame=0;
    if (!running()) return;
    const dt=last ? clamp((now-last)/1000,.001,.034) : 1/60;
    last=now;
    time+=dt;
    scrollT+=(scrollTarget-scrollT)*damp(6,dt);
    moveLight(dt);
    paint(dt);
    frame=requestAnimationFrame(animate);
  }

  function synchronize() {
    if (running()) {
      if (!frame) {
        last=0;
        frame=requestAnimationFrame(animate);
      }
      return;
    }
    if (frame) cancelAnimationFrame(frame);
    frame=0;
    last=0;
    if (reduce.matches && inView && !art.hidden && !document.hidden && width>0) {
      scrollT=0;
      paint(0);
    }
  }

  const resize = new ResizeObserver(()=>{
    measure();
    synchronize();
  });
  resize.observe(art);
  for (const title of titles) resize.observe(title);
  new IntersectionObserver(([entry])=>{
    inView=entry.isIntersecting;
    if (inView) measure();
    synchronize();
  }).observe(art);
  const settings = new MutationObserver(()=>{
    measure();
    synchronize();
  });
  settings.observe(art,{attributes:true,attributeFilter:['hidden']});
  settings.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  window.addEventListener('pointermove',event=>{
    if (event.pointerType==='touch' || art.hidden || reduce.matches) return;
    pointer.clientX=event.clientX;
    pointer.clientY=event.clientY;
  },{passive:true});
  document.documentElement.addEventListener('pointerleave',()=>{ pointer.clientX=null; });
  window.addEventListener('scroll',readScroll,{passive:true});
  document.addEventListener('visibilitychange',synchronize);
  reduce.addEventListener('change',()=>{
    if (reduce.matches) {
      time=0;
      light.strength=0;
      for (const point of dust) Object.assign(point,{ox:0,oy:0,vx:0,vy:0,glow:0});
    }
    synchronize();
  });
  measure();
})();
