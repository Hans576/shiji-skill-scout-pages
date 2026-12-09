(() => {
  const art = document.getElementById('discovery-backdrop');
  const canvas = art.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const stage = art.parentElement;
  const header = stage.querySelector('.page-header');
  const search = stage.querySelector('#discovery-search-shell');
  const navigation = stage.querySelector('#discovery-nav');
  const titles = [header.querySelector('#view-title'), search.querySelector('.discovery-hero-title')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(any-pointer: fine)');
  const pointer = {x:0, y:0, active:false};
  const field = {x:0, y:0, strength:0, speed:0};
  const baseColors = ['#8580c8','#a39be1','#70aebf'];
  const litColors = ['#939bfe','#70d3dd','#c1f1e9'];
  const sample = value => ((value * 181 + 83) % 577) / 577;
  const trail = [];
  const trailDuration = .31;
  let width = 0, height = 0, time = 0, lastFrame = 0, frame = 0, visible = false;
  let points = [], titleBounds = [];

  function seedPoints() {
    const columns = Math.min(76, Math.ceil(width / 27));
    const rows = Math.min(24, Math.ceil(height / 21));
    points = Array.from({length:columns * rows}, (_, index) => {
      const phase = sample(index * 3);
      return {
        x: (index % columns + .08 + phase * .84) * width / columns,
        y: (Math.floor(index / columns) + .08 + sample(index * 13) * .84) * height / rows,
        phase,
        lane: Math.floor(sample(index * 7) * baseColors.length)
      };
    });
  }

  function dot(path, x, y, radius) {
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, Math.PI * 2);
  }

  function highlight(path, x, y, radius) {
    if (titleBounds.some(bounds => x > bounds.left && x < bounds.right &&
      y > bounds.top && y < bounds.bottom)) return;
    dot(path, x, y, radius);
  }

  function updateTrail() {
    if (pointer.active) {
      const last = trail.at(-1);
      const step = last ? Math.hypot(field.x - last.x, field.y - last.y) : 0;
      if (step > 105) {
        const ratio = 92 / step;
        trail.length = 0;
        trail.push({x:field.x + (last.x - field.x) * ratio, y:field.y + (last.y - field.y) * ratio,
          time:time - .09, distance:0});
        trail.push({x:field.x, y:field.y, time, distance:92});
      } else if (!last || step > 6) {
        trail.push({x:field.x, y:field.y, time, distance:(last?.distance ?? 0) + step});
      }
    }
    while (trail.length && (time - trail[0].time >= trailDuration ||
      trail.at(-1).distance - trail[0].distance > 105 || trail.length > 18)) trail.shift();
  }

  function drawMeteor() {
    if (trail.length < 2) return;

    const visibleArea = new Path2D();
    visibleArea.rect(0, 0, width, height);
    for (const {left, right, top, bottom} of titleBounds) visibleArea.rect(left, top, right - left, bottom - top);
    ctx.save();
    ctx.clip(visibleArea, 'evenodd');
    ctx.lineCap = 'round';

    const motion = Math.min(1, field.speed / .72);
    const origin = trail[0].distance;
    const head = trail.at(-1);
    const span = Math.max(48, head.distance - origin);
    const moved = (point, next) => ({x:(point.x + next.x) / 2, y:(point.y + next.y) / 2});
    let start = trail[0];
    for (let index = 1; index < trail.length; index++) {
      const previous = trail[index - 1], point = trail[index];
      const next = trail[index + 1];
      const end = next ? moved(point, next) : pointer.active ? field : point;
      const age = Math.max(0, 1 - (time - point.time) / trailDuration);
      const taper = (point.distance - origin) / span;
      const opacity = age ** 1.65 * (.13 + .87 * taper) * (.61 + .39 * motion);
      const tint = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
      tint.addColorStop(0, '#8a91fd');
      tint.addColorStop(1, '#aef7e9');
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(point.x, point.y, end.x, end.y);
      ctx.strokeStyle = tint;
      ctx.globalAlpha = opacity * .18;
      ctx.lineWidth = 3.2 + taper * 6;
      ctx.stroke();
      ctx.globalAlpha = opacity * .88;
      ctx.lineWidth = .45 + taper * 1.85;
      ctx.stroke();

      // A few sparks drift away from each bend as the light cools.
      const angle = Math.atan2(point.y - previous.y, point.x - previous.x) + Math.PI / 2;
      const flecks = new Path2D();
      for (const side of [-1, 1]) {
        const phase = sample(Math.floor(point.distance) + (side + 1) * 31);
        const spread = side * (2 + phase * (5 + (1 - age) * 19));
        dot(flecks, point.x + Math.cos(angle) * spread, point.y + Math.sin(angle) * spread, .55 + phase * .65);
      }
      ctx.fillStyle = '#a5e9ea';
      ctx.globalAlpha = opacity * .74;
      ctx.fill(flecks);
      start = end;
    }

    if (pointer.active && motion > .035) {
      const previous = trail.at(-2);
      const angle = Math.atan2(field.y - previous.y, field.x - previous.x);
      ctx.globalAlpha = field.strength * motion;
      ctx.fillStyle = '#e6fff5';
      ctx.shadowColor = '#9feeef';
      ctx.shadowBlur = 11;
      ctx.beginPath();
      ctx.ellipse(field.x, field.y, 1.8 + motion * 1.7, 1.35, angle, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    const radius = Math.min(144, width * .42);
    const strength = field.strength;
    if (strength > .01) {
      const light = ctx.createRadialGradient(field.x, field.y, 0, field.x, field.y, radius * 1.25);
      light.addColorStop(0, '#5194bc46');
      light.addColorStop(.42, '#636cbb35');
      light.addColorStop(1, '#5149a000');
      ctx.globalAlpha = strength;
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }

    const backdrop = baseColors.map(() => new Path2D());
    const sparks = litColors.map(() => new Path2D());
    for (const point of points) {
      const x = point.x + Math.sin(time * .66 + point.phase * 6) * 3.6;
      const y = point.y + Math.sin(time * .59 + point.x * .016 + point.phase) * 4.8;
      const dx = field.x - x, dy = field.y - y;
      const nearby = strength > .01 ? Math.max(0, 1 - Math.hypot(dx, dy) / radius) : 0;
      const pull = nearby * strength * .48;
      const drift = Math.sin(time * 1.8 + point.phase * 6) * pull * 12;
      const px = x + dx * pull + drift;
      const py = y + dy * pull - drift * .42;
      const size = .49 + point.phase * .61;
      dot(backdrop[point.lane], px, py, size);
      if (nearby > .18) highlight(sparks[point.lane], px, py, size + nearby * 1.6);
    }
    ctx.globalAlpha = .66;
    backdrop.forEach((path, index) => {
      ctx.fillStyle = baseColors[index];
      ctx.fill(path);
    });
    ctx.globalAlpha = strength * .87;
    sparks.forEach((path, index) => {
      ctx.fillStyle = litColors[index];
      ctx.fill(path);
    });
    ctx.globalAlpha = 1;
    drawMeteor();
  }

  function loop(now) {
    frame = 0;
    const elapsed = lastFrame ? Math.min(32, now - lastFrame) : 16;
    lastFrame = now;
    time += elapsed * .001;
    const follow = 1 - Math.exp(-elapsed / 50);
    const fade = 1 - Math.exp(-elapsed / (pointer.active ? 64 : 225));
    const dx = (pointer.x - field.x) * follow, dy = (pointer.y - field.y) * follow;
    field.x += dx;
    field.y += dy;
    const speed = pointer.active ? Math.hypot(dx, dy) / Math.max(1, elapsed) : 0;
    field.speed += (speed - field.speed) * follow;
    field.strength += ((pointer.active ? 1 : 0) - field.strength) * fade;
    updateTrail();
    draw();
    schedule();
  }

  function schedule() {
    const stationary = reducedMotion.matches || !finePointer.matches;
    const moving = visible && !document.hidden && !stationary && width && height;
    if (moving && !frame) frame = requestAnimationFrame(loop);
    if (!moving) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
    }
    if (stationary && width && height) {
      time = 0;
      field.strength = 0;
      field.speed = 0;
      pointer.active = false;
      trail.length = 0;
      draw();
    }
  }

  // Let the field fade beneath the status and stay above the browsable results.
  function measureStage() {
    if (art.hidden) return;
    const area = stage.getBoundingClientRect();
    const controls = navigation.querySelector('.discovery-nav-row') || navigation;
    const status = navigation.querySelector('#radar-crawl-clock');
    const end = Math.max(controls.getBoundingClientRect().bottom, status?.getBoundingClientRect().bottom ?? 0);
    art.style.setProperty('--discovery-height', `${Math.ceil(end - area.top + 38)}px`);
    titleBounds = titles.map(title => {
      const text = document.createRange();
      text.selectNodeContents(title);
      const bounds = text.getBoundingClientRect();
      return {left:bounds.left - area.left - 7, right:bounds.right - area.left + 7,
        top:bounds.top - area.top - 4, bottom:bounds.bottom - area.top + 4};
    });
  }

  const layoutObserver = new ResizeObserver(measureStage);
  [header, search, navigation].forEach(element => layoutObserver.observe(element));
  new ResizeObserver(([entry]) => {
    ({width, height} = entry.contentRect);
    if (width && height) {
      const scale = Math.min(devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      seedPoints();
      draw();
    }
    schedule();
  }).observe(art);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); }).observe(art);
  document.addEventListener('visibilitychange', schedule);
  reducedMotion.addEventListener('change', schedule);
  finePointer.addEventListener('change', schedule);
  stage.addEventListener('pointermove', event => {
    if (art.hidden || event.pointerType === 'touch' || !finePointer.matches || reducedMotion.matches) return;
    const rect = art.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
      pointer.active = false;
      return;
    }
    if (!pointer.active) {
      field.x = x;
      field.y = y;
      field.speed = 0;
      if (trail.length && Math.hypot(x - trail.at(-1).x, y - trail.at(-1).y) > 32) trail.length = 0;
    }
    Object.assign(pointer, {x,y,active:true});
  });
  stage.addEventListener('pointerleave', () => { pointer.active = false; });
  window.addEventListener('scroll', () => { pointer.active = false; }, {passive:true});
  measureStage();
})();
