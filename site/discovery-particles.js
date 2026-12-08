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
  const field = {x:0, y:0, strength:0};
  const baseColors = ['#8580c8','#a39be1','#70aebf'];
  const litColors = ['#939bfe','#70d3dd','#c1f1e9'];
  const sample = value => ((value * 181 + 83) % 577) / 577;
  const trail = [];
  const trailDuration = .29;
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
      if (!last || step > 6) trail.push({x:field.x, y:field.y, time, distance:(last?.distance ?? 0) + step});
    }
    while (trail.length && (time - trail[0].time >= trailDuration ||
      trail.at(-1).distance - trail[0].distance > 105 || trail.length > 18)) trail.shift();
  }

  function drawTrail() {
    for (const point of trail) {
      const age = (time - point.time) / trailDuration;
      const flecks = new Path2D();
      for (let index = 0; index < 5; index++) {
        const phase = sample(index * 9 + Math.floor(point.x + point.y));
        const angle = (index + phase) * 2.4;
        const spread = 3 + phase * (9 + age * 24);
        highlight(flecks, point.x + Math.cos(angle) * spread, point.y + Math.sin(angle) * spread, .8 + phase * .8);
      }
      ctx.globalAlpha = (1 - age) ** 1.8 * .78;
      ctx.fillStyle = '#a5e9ea';
      ctx.fill(flecks);
    }
    ctx.globalAlpha = 1;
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
    drawTrail();
  }

  function loop(now) {
    frame = 0;
    const elapsed = lastFrame ? Math.min(32, now - lastFrame) : 16;
    lastFrame = now;
    time += elapsed * .001;
    const follow = 1 - Math.exp(-elapsed / 50);
    const fade = 1 - Math.exp(-elapsed / (pointer.active ? 64 : 225));
    field.x += (pointer.x - field.x) * follow;
    field.y += (pointer.y - field.y) * follow;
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
    }
    Object.assign(pointer, {x,y,active:true});
  });
  stage.addEventListener('pointerleave', () => { pointer.active = false; });
  window.addEventListener('scroll', () => { pointer.active = false; }, {passive:true});
  measureStage();
})();
