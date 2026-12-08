(() => {
  const art = document.querySelector('.discovery-hero-art');
  const title = art?.parentElement.querySelector('.discovery-hero-title');
  const canvas = art?.querySelector('canvas');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(any-pointer: fine)');
  const pointer = {x:0, y:0, active:false};
  const field = {x:0, y:0, strength:0};
  const baseColors = ['#777cc8','#9c98e3','#73bad1'];
  const litColors = ['#8fa8ff','#71e5e9','#d0fff4'];
  const sample = value => ((value * 181 + 83) % 577) / 577;
  let width = 0, height = 0, time = 0, lastFrame = 0, frame = 0, visible = false;
  let points = [], titleBounds;

  function seedPoints() {
    const columns = Math.min(88, Math.ceil(width / 22));
    const rows = Math.ceil(height / 15);
    points = Array.from({length:columns * rows}, (_, index) => {
      const phase = sample(index);
      return {
        x: (index % columns + .16 + phase * .65) * width / columns,
        y: (Math.floor(index / columns) + .16 + sample(index * 13) * .65) * height / rows,
        phase,
        lane: Math.floor(sample(index * 7) * baseColors.length)
      };
    });
  }

  function paintLayers(layers, colors, alpha) {
    ctx.globalAlpha = alpha;
    layers.forEach((path, index) => {
      ctx.fillStyle = colors[index];
      ctx.fill(path);
    });
    ctx.globalAlpha = 1;
  }

  function dot(path, x, y, radius) {
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, Math.PI * 2);
  }

  function highlight(path, x, y, radius) {
    if (titleBounds && x > titleBounds.left && x < titleBounds.right &&
      y > titleBounds.top && y < titleBounds.bottom) return;
    dot(path, x, y, radius);
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    const radius = Math.min(190, height * .98, width * .44);
    const strength = field.strength;
    if (strength > .012) {
      const light = ctx.createRadialGradient(field.x, field.y, 0, field.x, field.y, radius * 1.38);
      light.addColorStop(0, '#487a9385');
      light.addColorStop(.3, '#4966bb67');
      light.addColorStop(.7, '#5149a033');
      light.addColorStop(1, '#5149a000');
      ctx.globalAlpha = strength;
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }

    // Quiet currents join the edges of the backdrop, including under the heading.
    for (let lane = 0; lane < 3; lane++) {
      const level = height * (.24 + lane * .24);
      const drift = Math.sin(time * .33 + lane * 1.8) * 9;
      ctx.strokeStyle = ['#837dd529','#71c5d72a','#8f96ff25'][lane];
      ctx.beginPath();
      ctx.moveTo(0, level + 17 + drift);
      ctx.bezierCurveTo(width * .3, level - 32, width * .64, level + 44 + drift, width, level - 19);
      ctx.stroke();
    }

    const backdrop = baseColors.map(() => new Path2D());
    const sparks = litColors.map(() => new Path2D());
    for (const point of points) {
      const x = point.x + Math.sin(time * .78 + point.phase * 6) * 3.2;
      const y = point.y + Math.sin(time * .81 + point.x * .018 + point.phase) * 4.1;
      const dx = field.x - x, dy = field.y - y;
      const nearby = strength > .012 ? Math.max(0, 1 - Math.hypot(dx, dy) / radius) : 0;
      const pull = nearby * strength * .52;
      const drift = Math.sin(time * 2.6 + point.phase * 6) * pull * 12;
      const px = x + dx * pull + drift;
      const py = y + dy * pull - drift * .42;
      const size = .54 + point.phase * .54;
      dot(backdrop[point.lane], px, py, size);
      if (nearby > .15) highlight(sparks[point.lane], px, py, size + nearby * 1.35);
    }
    paintLayers(backdrop, baseColors, .58);

    if (strength > .012) {
      // A local, moving cluster keeps the response visible even between grid points.
      for (let index = 0; index < 51; index++) {
        const energy = sample(index * 11);
        const distance = radius * (.09 + energy * .69);
        const angle = index * 2.39996 + time * (.6 + energy * .38);
        const x = field.x + Math.cos(angle) * distance;
        const y = field.y + Math.sin(angle) * distance * .54;
        highlight(sparks[index % litColors.length], x, y, .85 + energy * .65);
      }
      paintLayers(sparks, litColors, strength * .93);
    }
  }

  function loop(now) {
    frame = 0;
    const elapsed = lastFrame ? Math.min(32, now - lastFrame) : 16;
    lastFrame = now;
    time += elapsed * .001;
    const follow = 1 - Math.exp(-elapsed / 37);
    field.strength += ((pointer.active ? 1 : 0) - field.strength) * follow * .65;
    field.x += (pointer.x - field.x) * follow;
    field.y += (pointer.y - field.y) * follow;
    draw();
    schedule();
  }

  function schedule() {
    const moving = visible && !document.hidden && !reducedMotion.matches && finePointer.matches && width && height;
    if (moving && !frame) frame = requestAnimationFrame(loop);
    if (!moving) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
    }
    if ((reducedMotion.matches || !finePointer.matches) && width && height) {
      time = 0;
      field.strength = 0;
      pointer.active = false;
      draw();
    }
  }

  new ResizeObserver(([entry]) => {
    ({width, height} = entry.contentRect);
    if (width && height) {
      const scale = Math.min(devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (title) {
        const text = document.createRange();
        text.selectNodeContents(title);
        const bounds = text.getBoundingClientRect();
        const area = art.getBoundingClientRect();
        titleBounds = {left:bounds.left - area.left - 6, right:bounds.right - area.left + 6,
          top:bounds.top - area.top - 3, bottom:bounds.bottom - area.top + 3};
      }
      seedPoints();
      draw();
      art.classList.add('is-rendered');
    }
    schedule();
  }).observe(art);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); }).observe(art);
  document.addEventListener('visibilitychange', schedule);
  reducedMotion.addEventListener('change', schedule);
  finePointer.addEventListener('change', schedule);
  art.parentElement.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !finePointer.matches || reducedMotion.matches) return;
    const rect = art.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    if (field.strength < .02) {
      field.x = pointer.x;
      field.y = pointer.y;
    }
    pointer.active = true;
  });
  art.parentElement.addEventListener('pointerleave', () => { pointer.active = false; });
})();
