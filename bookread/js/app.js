(function () {
  'use strict';

  // ---------- PDF.js setup ----------
  if (!window.pdfjsLib) {
    alert('Could not load PDF.js. Please check your internet connection and reload.');
    return;
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  const RENDER_WIDTH = 1000;   // pixel width each page is rendered at
  const FLIP_STAGGER = 120;    // ms between leaves when jumping several pages

  // ---------- Elements ----------
  const $ = (id) => document.getElementById(id);
  const uploadSection = $('uploadSection');
  const loadingSection = $('loadingSection');
  const viewerSection = $('viewerSection');
  const dropZone = $('dropZone');
  const fileInput = $('fileInput');
  const errorMsg = $('errorMsg');
  const fileNameEl = $('fileName');
  const progressBar = $('progressBar');
  const progressText = $('progressText');
  const stage = $('stage');
  const book = $('book');
  const pageInfo = $('pageInfo');
  const pageSlider = $('pageSlider');
  const firstBtn = $('firstBtn');
  const prevBtn = $('prevBtn');
  const nextBtn = $('nextBtn');
  const lastBtn = $('lastBtn');
  const fullscreenBtn = $('fullscreenBtn');
  const newFileBtn = $('newFileBtn');
  const soundBtn = $('soundBtn');
  const progressPercent = $('progressPercent');
  const bookTitle = $('bookTitle');
  const bookMeta = $('bookMeta');
  const sidePrev = $('sidePrev');
  const sideNext = $('sideNext');

  // ---------- State ----------
  const state = {
    pageUrls: [],   // object URLs of rendered page images
    leaves: [],     // leaf elements (each leaf = 2 pages: front + back)
    current: 0,     // number of leaves already flipped to the left
    maxPos: 0,      // furthest position (odd page count: never flip to a blank page)
    ratio: 1.414,   // page height / width
    timers: [],
    edgeLeft: null, // page-stack thickness at the outer edges
    edgeRight: null
  };

  // ---------- Upload handling ----------
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) handleFile(fileInput.files[0]);
  });

  ['dragenter', 'dragover'].forEach((ev) =>
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
    })
  );
  dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.hidden = false;
  }

  function showSection(section) {
    [uploadSection, loadingSection, viewerSection].forEach((s) => (s.hidden = s !== section));
  }

  async function handleFile(file) {
    errorMsg.hidden = true;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      showError('Please choose a PDF file.');
      return;
    }

    fileNameEl.textContent = file.name;
    bookTitle.textContent = file.name.replace(/\.pdf$/i, '');
    bookTitle.title = file.name;
    setProgress(0, 'Reading file…');
    showSection(loadingSection);

    try {
      const urls = await convertPdf(file);
      buildBook(urls);
      bookMeta.textContent = urls.length === 1 ? '1 page' : `${urls.length} pages`;
      showSection(viewerSection);
      layout();
    } catch (err) {
      console.error(err);
      showSection(uploadSection);
      showError(
        err && err.name === 'PasswordException'
          ? 'This PDF is password protected and cannot be opened.'
          : 'Sorry, this PDF could not be read. It may be damaged.'
      );
    } finally {
      fileInput.value = '';
    }
  }

  function setProgress(fraction, text) {
    const pct = Math.round(fraction * 100) + '%';
    progressBar.style.width = pct;
    progressPercent.textContent = pct;
    progressText.textContent = text;
  }

  // ---------- PDF -> page images ----------
  async function convertPdf(file) {
    const data = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data }).promise;
    const total = pdf.numPages;
    const urls = [];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    try {
      for (let i = 1; i <= total; i++) {
        setProgress((i - 1) / total, `Page ${i} of ${total}`);

        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        if (i === 1) state.ratio = base.height / base.width;

        const viewport = page.getViewport({ scale: RENDER_WIDTH / base.width });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        page.cleanup();

        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        urls.push(URL.createObjectURL(blob));
      }
    } catch (err) {
      urls.forEach((u) => URL.revokeObjectURL(u));
      throw err;
    } finally {
      pdf.destroy();
    }

    setProgress(1, 'Building your flipbook…');
    return urls;
  }

  // ---------- Build the flipbook ----------
  function clearBook() {
    state.timers.forEach(clearTimeout);
    state.timers = [];
    state.pageUrls.forEach((u) => URL.revokeObjectURL(u));
    state.pageUrls = [];
    state.leaves = [];
    state.current = 0;
    book.innerHTML = '';
  }

  function makeFace(side, url, pageNumber) {
    const face = document.createElement('div');
    face.className = 'face ' + side;
    if (url) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = 'Page ' + pageNumber;
      img.draggable = false;
      face.appendChild(img);
    } else {
      face.classList.add('blank');
    }
    return face;
  }

  function buildBook(urls) {
    clearBook();
    state.pageUrls = urls;

    state.edgeLeft = document.createElement('div');
    state.edgeLeft.className = 'edge edge-left';
    state.edgeRight = document.createElement('div');
    state.edgeRight.className = 'edge edge-right';
    book.append(state.edgeLeft, state.edgeRight);

    const leafCount = Math.ceil(urls.length / 2);
    for (let i = 0; i < leafCount; i++) {
      const leaf = document.createElement('div');
      leaf.className = 'leaf';
      leaf.appendChild(makeFace('front', urls[i * 2], i * 2 + 1));
      leaf.appendChild(makeFace('back', urls[i * 2 + 1], i * 2 + 2));

      leaf.addEventListener('click', () => {
        if (suppressClick) return;
        if (leaf.classList.contains('flipped')) prev();
        else if (i >= state.maxPos) return;
        else next();
      });
      leaf.addEventListener('transitionend', (e) => {
        if (e.propertyName === 'transform' && e.target === leaf) {
          leaf.classList.remove('turning');
          restingZ(i);
        }
      });

      book.appendChild(leaf);
      state.leaves.push(leaf);
      restingZ(i);
    }

    state.maxPos = urls.length % 2 === 0 ? leafCount : leafCount - 1;
    pageSlider.max = state.maxPos;
    update();
  }

  // Z-order when a leaf is not moving: right stack -> first leaf on top,
  // left stack -> most recently flipped leaf on top.
  function restingZ(i) {
    const leaf = state.leaves[i];
    if (!leaf) return;
    const n = state.leaves.length;
    leaf.style.zIndex = leaf.classList.contains('flipped') ? i + 1 : n - i;
  }

  // ---------- Page-turn sound (made with the Web Audio API, no audio file) ----------
  const sound = {
    ctx: null,
    noise: null,
    lastPlayed: 0,
    enabled: readPref() !== 'off'
  };

  function readPref() {
    try { return localStorage.getItem('flipbook-sound'); } catch (e) { return null; }
  }

  function audioReady() {
    if (!sound.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      sound.ctx = new AC();
      // one second of white noise, reused for every page turn
      const len = sound.ctx.sampleRate;
      sound.noise = sound.ctx.createBuffer(1, len, sound.ctx.sampleRate);
      const data = sound.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (sound.ctx.state === 'suspended') sound.ctx.resume();
    return true;
  }

  // A burst of filtered noise shaped like paper sliding and then settling.
  function noiseBurst(start, duration, freqFrom, freqTo, peak, q) {
    const ctx = sound.ctx;
    const src = ctx.createBufferSource();
    src.buffer = sound.noise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqFrom, start);
    filter.frequency.exponentialRampToValueAtTime(freqTo, start + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + duration * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(start, Math.random() * 0.5, duration + 0.05);
  }

  function playFlipSound() {
    if (!sound.enabled || !audioReady()) return;
    const ctx = sound.ctx;
    const now = ctx.currentTime;
    // softer when many pages turn in quick succession
    const quick = now - sound.lastPlayed < 0.2;
    sound.lastPlayed = now;
    const vol = quick ? 0.35 : 0.7;
    const vary = 0.85 + Math.random() * 0.3; // every turn sounds slightly different

    noiseBurst(now, 0.32 * vary, 4500 * vary, 1200, vol, 0.7);              // paper swoosh
    noiseBurst(now + 0.22 * vary, 0.12, 2600, 900, vol * 0.8, 1.2);         // page settling
    noiseBurst(now + 0.30 * vary, 0.08, 400, 160, vol * 0.6, 0.9);          // soft landing
  }

  function updateSoundBtn() {
    soundBtn.classList.toggle('muted', !sound.enabled);
    soundBtn.setAttribute('aria-pressed', String(sound.enabled));
    soundBtn.title = sound.enabled ? 'Mute page sound (M)' : 'Turn on page sound (M)';
  }

  function toggleSound() {
    sound.enabled = !sound.enabled;
    try { localStorage.setItem('flipbook-sound', sound.enabled ? 'on' : 'off'); } catch (e) { /* storage blocked */ }
    updateSoundBtn();
  }

  soundBtn.addEventListener('click', toggleSound);
  updateSoundBtn();

  // ---------- Navigation ----------
  function flipLeaf(i, toFlipped) {
    const leaf = state.leaves[i];
    const n = state.leaves.length;
    // While turning, keep the moving leaf above both stacks.
    leaf.style.zIndex = 2 * n + (toFlipped ? i : n - i);
    leaf.classList.toggle('flipped', toFlipped);
    // restart the light/shadow sweep animation
    leaf.classList.remove('turning');
    void leaf.offsetWidth;
    leaf.classList.add('turning');
    playFlipSound();
  }

  function goTo(target) {
    target = Math.max(0, Math.min(state.maxPos, target));
    if (target === state.current) return;

    state.timers.forEach(clearTimeout);
    state.timers = [];

    const forward = target > state.current;
    const indexes = [];
    if (forward) for (let i = state.current; i < target; i++) indexes.push(i);
    else for (let i = state.current - 1; i >= target; i--) indexes.push(i);

    indexes.forEach((leafIndex, k) => {
      if (k === 0) flipLeaf(leafIndex, forward);
      else state.timers.push(setTimeout(() => flipLeaf(leafIndex, forward), k * FLIP_STAGGER));
    });

    state.current = target;
    update();
  }

  const next = () => goTo(state.current + 1);
  const prev = () => goTo(state.current - 1);

  function update() {
    const n = state.leaves.length;
    const total = state.pageUrls.length;
    const c = state.current;

    // Center the book: cover alone sits in the middle, as does the back cover.
    let shift = '0px';
    if (c === 0) shift = '-25%';
    else if (c === n) shift = '25%';
    book.style.setProperty('--shift', shift);

    let label;
    if (c === 0) label = `1 / ${total}`;
    else {
      const left = c * 2;
      const right = left + 1;
      label = right <= total ? `${left}–${right} / ${total}` : `${left} / ${total}`;
    }
    pageInfo.textContent = label;
    pageSlider.value = c;

    firstBtn.disabled = prevBtn.disabled = sidePrev.disabled = c === 0;
    lastBtn.disabled = nextBtn.disabled = sideNext.disabled = c === state.maxPos;

    // filled part of the slider track
    const fill = state.maxPos ? (c / state.maxPos) * 100 : 100;
    pageSlider.style.setProperty('--fill', fill + '%');

    // thicker page stack on the side that holds more pages
    const thickness = (count) => (count > 0 ? Math.min(10, 2 + Math.ceil(count * 0.5)) : 0) + 'px';
    if (state.edgeLeft) state.edgeLeft.style.width = thickness(c);
    if (state.edgeRight) state.edgeRight.style.width = thickness(n - c);
  }

  firstBtn.addEventListener('click', () => goTo(0));
  prevBtn.addEventListener('click', prev);
  nextBtn.addEventListener('click', next);
  sidePrev.addEventListener('click', prev);
  sideNext.addEventListener('click', next);
  lastBtn.addEventListener('click', () => goTo(state.maxPos));
  pageSlider.addEventListener('input', () => goTo(parseInt(pageSlider.value, 10)));

  document.addEventListener('keydown', (e) => {
    if (viewerSection.hidden || e.target === pageSlider) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') next();
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
    else if (e.key === 'm' || e.key === 'M') toggleSound();
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(state.maxPos);
  });

  // ---------- Mouse wheel: scroll down = next page, scroll up = previous ----------
  let wheelSum = 0;
  let wheelLocked = false;
  let wheelResetTimer = null;
  viewerSection.addEventListener('wheel', (e) => {
    if (e.target === pageSlider) return;
    e.preventDefault();
    if (wheelLocked) return;

    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    wheelSum += e.deltaMode === 1 ? delta * 30 : delta; // line mode -> pixels
    clearTimeout(wheelResetTimer);
    wheelResetTimer = setTimeout(() => (wheelSum = 0), 200);

    if (Math.abs(wheelSum) >= 40) {
      (wheelSum > 0 ? next : prev)();
      wheelSum = 0;
      wheelLocked = true; // one flip per scroll gesture
      setTimeout(() => (wheelLocked = false), 550);
    }
  }, { passive: false });

  // ---------- Drag to flip (mouse, pen and touch) ----------
  // Grab the right page and drag left to turn forward,
  // or grab the left page and drag right to turn back.
  let drag = null;
  let suppressClick = false;

  book.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rect = book.getBoundingClientRect();
    const onRight = e.clientX > rect.left + rect.width / 2;
    let leafIndex, forward;
    if (onRight && state.current < state.maxPos) { leafIndex = state.current; forward = true; }
    else if (!onRight && state.current > 0) { leafIndex = state.current - 1; forward = false; }
    else return;

    e.preventDefault();
    drag = { leafIndex, forward, startX: e.clientX, width: rect.width, progress: 0, active: false };
    book.setPointerCapture(e.pointerId);
  });

  book.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const leaf = state.leaves[drag.leafIndex];

    if (!drag.active) {
      if (Math.abs(dx) < 6) return; // still a click, not a drag
      drag.active = true;
      book.classList.add('dragging');
      leaf.style.transition = 'none';
      leaf.style.zIndex = 3 * state.leaves.length;
    }

    const span = drag.width * 0.75;
    const p = Math.max(0, Math.min(1, (drag.forward ? -dx : dx) / span));
    drag.progress = p;
    const angle = drag.forward ? -180 * p : -180 * (1 - p);
    leaf.style.transform = `rotateY(${angle}deg)`;
  });

  function endDrag(e, cancelled) {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (book.hasPointerCapture(e.pointerId)) book.releasePointerCapture(e.pointerId);
    if (!d.active) return; // plain click: the leaf's click handler flips it

    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    book.classList.remove('dragging');

    const leaf = state.leaves[d.leafIndex];
    leaf.style.transition = '';
    leaf.style.transform = ''; // animates to the class state from where it was let go

    if (!cancelled && d.progress > 0.25) {
      goTo(d.forward ? state.current + 1 : state.current - 1);
    } else {
      restingZ(d.leafIndex);
      leaf.style.zIndex = 3 * state.leaves.length; // stay on top while settling back
    }
  }
  book.addEventListener('pointerup', (e) => endDrag(e, false));
  book.addEventListener('pointercancel', (e) => endDrag(e, true));

  // ---------- Sizing ----------
  function layout() {
    if (viewerSection.hidden) return;
    // leave room for the side arrow buttons and page-stack edges
    const availW = stage.clientWidth - (window.innerWidth > 760 ? 140 : 28);
    const availH = stage.clientHeight - 32;
    let pageH = availH;
    let pageW = pageH / state.ratio;
    if (pageW * 2 > availW) {
      pageW = availW / 2;
      pageH = pageW * state.ratio;
    }
    book.style.width = Math.floor(pageW * 2) + 'px';
    book.style.height = Math.floor(pageH) + 'px';
  }
  window.addEventListener('resize', layout);
  document.addEventListener('fullscreenchange', () => requestAnimationFrame(layout));

  // ---------- Toolbar extras ----------
  fullscreenBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (viewerSection.requestFullscreen) viewerSection.requestFullscreen();
  });

  newFileBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    clearBook();
    errorMsg.hidden = true;
    showSection(uploadSection);
  });
})();
