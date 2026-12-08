(() => {
  const art = document.querySelector('.discovery-hero-art');
  const canvas = art?.querySelector('canvas');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = {x:0, y:0, active:false};
  const field = {x:0, y:0, strength:0};
  const colors = ['#8e9aff','#aab5ff','#9cc8ff','#83ddd9','#aaf6e6','#e0efff'];
  let width = 0, height = 0, frame = 0, visible = false, time = 0;
  const points = [];
  for (let row = -15; row <= 15; row++) {
    for (let col = -29; col <= 29; col++) {
      const x = col / 29, y = row / 15;
      if (Math.abs(x) ** 0.59 + Math.abs(y) ** 0.62 > 1.04) continue;
      const phase = ((row + 15) * 31 + (col + 29) * 17) % 83 / 83;
      points.push({x, y, phase, color:Math.min(3,Math.floor((x - y + 2) * 1.25))});
    }
  }

  function draw() {
    const compact = width < 620;
    const cx = width * (compact ? .83 : .79), cy = height * .49;
    const rx = Math.min(width * .36, height * 1.62), ry = height * .63;
    const pulse = Math.sin(time * .62);
    const dx = field.strength * (field.x - cx) * .13;
    const dy = field.strength * (field.y - cy) * .17;
    ctx.clearRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(cx + dx, cy + dy, 0, cx + dx, cy + dy, rx * .75);
    glow.addColorStop(0, '#55e7d337');
    glow.addColorStop(.34, '#5764f545');
    glow.addColorStop(1, '#292a7900');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    for (let orbit = 0; orbit < 3; orbit++) {
      const angle = -.26 + orbit * .19;
      const a = rx * (.68 + orbit * .18), b = ry * (.34 + orbit * .13);
      const x = cx + dx * (.58 + orbit * .1), y = cy + dy * .8;
      ctx.beginPath();
      ctx.ellipse(x,y,a,b,angle,0,Math.PI*2);
      ctx.strokeStyle = ['#a9beff3c','#7eced644','#818fee35'][orbit];
      ctx.setLineDash(orbit === 1 ? [1,5] : []);
      ctx.stroke();
      const t = time * (.32 + orbit * .07) + orbit * 2 + .65;
      const ox = Math.cos(t)*a, oy = Math.sin(t)*b;
      ctx.beginPath();
      ctx.arc(x + ox*Math.cos(angle) - oy*Math.sin(angle),y + ox*Math.sin(angle) + oy*Math.cos(angle),1.7,0,Math.PI*2);
      ctx.fillStyle = colors[4 + orbit % 2];
      ctx.fill();
    }
    ctx.setLineDash([]);

    const layers = colors.map(() => new Path2D());
    for (const point of points) {
      const ripple = Math.sin(time * 2 + point.x * 8 + point.y * 9 + point.phase);
      const x = cx + point.x * rx + dx + ripple * (1.8 + 3 * field.strength);
      const y = cy + point.y * ry + dy + Math.cos(time * 1.51 + point.x * 7) * 2.8;
      const spread = field.strength ? Math.max(0,1 - Math.hypot(x - field.x,y - field.y) / 125) ** 2 * field.strength : 0;
      const highlighted = point.phase > .84 || spread > .28;
      const tone = highlighted ? 4 + Number(point.phase > .93) : point.color;
      const shift = spread * 24;
      const px = x + shift * Math.cos(point.phase * 6.28), py = y + shift * Math.sin(point.phase * 6.28);
      const radius = .72 + point.phase * .72 + spread * 1.1 + pulse * .11;
      layers[tone].moveTo(px + radius,py);
      layers[tone].arc(px,py,radius,0,Math.PI*2);
    }
    layers.forEach((layer,color) => {
      ctx.fillStyle = colors[color];
      ctx.globalAlpha = color < 4 ? .78 : .96;
      ctx.fill(layer);
    });
    ctx.globalAlpha = 1;
  }

  function loop(now) {
    frame = 0;
    time = now * .001;
    field.strength += ((pointer.active ? 1 : 0) - field.strength) * .085;
    field.x += (pointer.x - field.x) * .095;
    field.y += (pointer.y - field.y) * .095;
    draw();
    schedule();
  }

  function schedule() {
    const moving = visible && !document.hidden && !reducedMotion.matches && width && height;
    if (moving && !frame) frame = requestAnimationFrame(loop);
    if (!moving && frame) { cancelAnimationFrame(frame); frame = 0; }
    if (reducedMotion.matches && width && height) {
      time = 0;
      field.strength = 0;
      draw();
    }
  }

  new ResizeObserver(([entry]) => {
    ({width,height} = entry.contentRect);
    if (width && height) {
      const scale = Math.min(devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale,0,0,scale,0,0);
      field.x = pointer.x = width * .78;
      field.y = pointer.y = height * .5;
      draw();
      art.classList.add('is-rendered');
    }
    schedule();
  }).observe(art);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); }).observe(art);
  document.addEventListener('visibilitychange', schedule);
  reducedMotion.addEventListener('change', schedule);
  art.parentElement.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || reducedMotion.matches) return;
    const rect = art.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    pointer.active = true;
  });
  art.parentElement.addEventListener('pointerleave', () => { pointer.active = false; });
})();
