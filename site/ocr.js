// No engine or language downloads until the browser's native detector misses.
(() => {
  'use strict';
  const assets = new URL('ocr/', document.currentScript?.src || document.baseURI);
  const abortError = () => new DOMException('已取消截图识别', 'AbortError');
  const check = signal => { if (signal?.aborted) throw abortError(); };

  async function nativeText(canvas, signal) {
    if (typeof window.TextDetector !== 'function') return '';
    let timer, cancel;
    try {
      const lines = await Promise.race([
        new window.TextDetector().detect(canvas),
        new Promise((resolve,reject) => {
          timer = setTimeout(()=>resolve([]), 4000);
          cancel = () => reject(abortError());
          signal?.addEventListener('abort',cancel,{once:true});
        })
      ]);
      return lines.map(line=>line.rawValue).join('\n').trim();
    } catch {
      check(signal);
      return '';
    } finally {
      clearTimeout(timer);
      if (cancel) signal?.removeEventListener('abort',cancel);
    }
  }

  // Upscale small UI labels, but bound the canvas size on phones. Rendering
  // onto white also avoids turning transparent PNG backgrounds black.
  async function draw(file, signal) {
    const bitmap = await createImageBitmap(file);
    try {
      check(signal);
      const {width, height} = bitmap;
      const scale = Math.min(2.5, 4096 / Math.max(width,height), Math.sqrt(4600000 / (width * height)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext('2d', {alpha:false});
      ctx.fillStyle = 'white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  // Pinned Tesseract.js 5.1.1 worker protocol. Own the worker from its first
  // request so cancelling a screenshot also stops pending model downloads.
  function recognizeLocal(image, signal, progress) {
    check(signal);
    if (assets.origin !== location.origin) throw new Error('请从本站加载识别组件');
    const worker = new Worker(new URL('worker.min.js', assets));
    const langs = 'chi_sim+eng';
    const jobs = [
      ['load', {options:{lstmOnly:true, corePath:new URL('tesseract-core-lstm.wasm.js', assets).href}}, '正在加载本地识别引擎…'],
      ['loadLanguage', {langs, options:{langPath:assets.href, cacheMethod:'none', gzip:true, lstmOnly:true}}, '正在加载简体中文和英文识别模型…'],
      ['initialize', {langs, oem:1, config:{}}, '正在准备中英文识别…'],
      ['recognize', {image, options:{tessedit_pageseg_mode:'6'}, output:{text:true,blocks:false,hocr:false,tsv:false}}, '正在识别截图文字…']
    ];
    let cancel;
    return new Promise((resolve,reject) => {
      let index = 0;
      cancel = () => reject(abortError());
      signal?.addEventListener('abort', cancel, {once:true});
      function start() {
        const [action,payload,message] = jobs[index];
        progress(message);
        if (!signal?.aborted) worker.postMessage({workerId:'scout',jobId:index,action,payload},
          action === 'recognize' ? [image.buffer] : []);
      }
      worker.onerror = worker.onmessageerror = () => reject(new Error('无法启动本地识别组件'));
      worker.onmessage = ({data:{jobId,status,data}}) => {
        if (signal?.aborted || jobId !== index) return;
        if (status === 'reject') return reject(new Error('无法加载识别模型或处理图片'));
        if (status === 'progress' && data.status === 'recognizing text') {
          progress('正在识别截图文字 ' + Math.round(data.progress * 100) + '%');
        }
        if (status !== 'resolve') return;
        if (++index === jobs.length) resolve(data.text || '');
        else start();
      };
      start();
    }).finally(() => {
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
    });
  }

  async function recognize(file, {signal, onProgress} = {}) {
    check(signal);
    if (!(file instanceof Blob) || !file.size || file.size > 12 * 1024 * 1024 ||
        !/^image\//i.test(file.type) || /svg/i.test(file.type)) throw new Error('请使用 12 MB 以内的截图');
    const progress = text => { if (!signal?.aborted) onProgress?.(text); };
    progress('正在读取截图…');
    const canvas = await draw(file,signal);
    try {
      const native = await nativeText(canvas,signal);
      check(signal);
      if (native.length >= 3) return native;
      const png = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      check(signal);
      if (!png) throw new Error('无法读取截图内容');
      const image = new Uint8Array(await png.arrayBuffer());
      const text = await recognizeLocal(image,signal,progress);
      check(signal);
      return text.trim().replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu,'$1');
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  window.ScoutOCR = Object.freeze({recognize});
})();
