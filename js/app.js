// Main UI controller: load an STL, configure the storey/roof split, preview it,
// and export the parts. All processing happens locally in the browser.

import { parseSTL, exportSTL, boundingBox } from './stl.js';
import { extractSlab, clipByPlane } from './slicer.js';
import { splitRoof, flattenHalf } from './roof.js';
import { Viewer, PALETTE } from './viewer.js';

const $ = (id) => document.getElementById(id);

const state = {
  tris: null,
  fileBase: 'haus',
  upAxis: 2,
  bbox: null,
  eps: 1e-4,
  boundaries: [],   // storey boundary heights, length numFloors+1
  roofValue: 0,
  parts: [],
};

const viewer = new Viewer($('canvasWrap'));

// ---------------- File loading ----------------
const dz = $('dropzone');
$('fileInput').addEventListener('change', (e) => {
  if (e.target.files[0]) loadFile(e.target.files[0]);
});
['dragover', 'dragenter'].forEach((ev) =>
  dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); })
);
['dragleave', 'drop'].forEach((ev) =>
  dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); })
);
dz.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files[0];
  if (f) loadFile(f);
});

async function loadFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const tris = parseSTL(buf);
    if (!tris.length) throw new Error('Keine Dreiecke in der Datei gefunden.');
    state.tris = tris;
    state.fileBase = file.name.replace(/\.stl$/i, '').replace(/[^\w\-]+/g, '_') || 'haus';
    onModelLoaded(file.name);
  } catch (err) {
    setStatus(err.message || 'Datei konnte nicht gelesen werden.', 'err');
  }
}

function onModelLoaded(fileName) {
  state.upAxis = parseInt($('upAxis').value, 10);
  recomputeBBox();
  $('infoName').textContent = fileName;
  $('infoTris').textContent = (state.tris.length / 9).toLocaleString('de-DE');
  $('modelInfo').hidden = false;
  ['configCard', 'floorCard', 'roofCard', 'actionCard'].forEach((id) => ($(id).hidden = false));
  $('emptyHint').hidden = true;
  $('resultCard').hidden = true;

  viewer.setOriginal(state.tris, state.upAxis);
  rebuildBoundaries();
  setStatus('Modell geladen. Stockwerke einstellen und aufteilen.', 'ok');
}

function recomputeBBox() {
  state.bbox = boundingBox(state.tris);
  const d = Math.hypot(
    state.bbox.max[0] - state.bbox.min[0],
    state.bbox.max[1] - state.bbox.min[1],
    state.bbox.max[2] - state.bbox.min[2]
  );
  state.eps = Math.max(d * 1e-5, 1e-6);
  const a = state.upAxis;
  const horiz = [0, 1, 2].filter((x) => x !== a);
  const fmt = (n) => (Math.round(n * 10) / 10).toLocaleString('de-DE');
  $('infoSize').textContent =
    `${fmt(state.bbox.max[horiz[0]] - state.bbox.min[horiz[0]])} × ` +
    `${fmt(state.bbox.max[horiz[1]] - state.bbox.min[horiz[1]])} × ` +
    `${fmt(state.bbox.max[a] - state.bbox.min[a])}`;
}

// ---------------- Configuration ----------------
$('upAxis').addEventListener('change', () => {
  if (!state.tris) return;
  state.upAxis = parseInt($('upAxis').value, 10);
  recomputeBBox();
  viewer.setOriginal(state.tris, state.upAxis);
  rebuildBoundaries();
});
$('numFloors').addEventListener('input', rebuildBoundaries);
$('roofStart').addEventListener('input', rebuildBoundaries);

function rebuildBoundaries() {
  if (!state.tris) return;
  const a = state.upAxis;
  const minUp = state.bbox.min[a];
  const maxUp = state.bbox.max[a];
  const span = maxUp - minUp || 1;

  const f = parseFloat($('roofStart').value) / 100;
  state.roofValue = minUp + f * span;
  $('roofStartVal').textContent =
    `${(Math.round(state.roofValue * 10) / 10).toLocaleString('de-DE')} ` +
    `(${Math.round(f * 100)} %)`;

  const n = clampInt($('numFloors').value, 1, 20);
  const lo = minUp;
  const hi = Math.max(state.roofValue, lo + span * 0.01);
  state.boundaries = [];
  for (let i = 0; i <= n; i++) state.boundaries.push(lo + ((hi - lo) * i) / n);

  renderCutList();
  previewPlanes();
}

function renderCutList() {
  const list = $('cutList');
  list.innerHTML = '';
  const a = state.upAxis;
  const minUp = state.bbox.min[a];
  const maxUp = state.bbox.max[a];
  // Internal storey boundaries are adjustable (skip bottom & roof-start).
  for (let i = 1; i < state.boundaries.length - 1; i++) {
    const row = document.createElement('div');
    row.className = 'cutrow';
    const label = document.createElement('label');
    label.textContent = `Schnitt ${i}`;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = minUp; input.max = maxUp; input.step = (maxUp - minUp) / 500;
    input.value = state.boundaries[i];
    input.addEventListener('input', () => {
      const lo = state.boundaries[i - 1] + state.eps;
      const hi = state.boundaries[i + 1] - state.eps;
      state.boundaries[i] = Math.min(Math.max(parseFloat(input.value), lo), hi);
      previewPlanes();
    });
    row.append(label, input);
    list.append(row);
  }
  if (list.children.length === 0) {
    list.innerHTML = '<p class="hint">Bei 1 Stockwerk gibt es keine Zwischenschnitte.</p>';
  }
}

function previewPlanes() {
  const cuts = [];
  for (let i = 1; i < state.boundaries.length - 1; i++) {
    cuts.push({ value: state.boundaries[i], roof: false });
  }
  if (state.roofValue < state.bbox.max[state.upAxis] - state.eps) {
    cuts.push({ value: state.roofValue, roof: true });
  }
  viewer.setCutPlanes(cuts, state.bbox, state.upAxis);
  viewer.showPlanes($('showCuts').checked);
}

// ---------------- Slicing ----------------
$('sliceBtn').addEventListener('click', () => {
  if (!state.tris) return;
  setStatus('Teile werden berechnet …');
  // Let the status paint before the heavy synchronous work.
  setTimeout(runSlice, 30);
});

function runSlice() {
  try {
    const a = state.upAxis;
    const eps = state.eps;
    const parts = [];
    const n = state.boundaries.length - 1;

    for (let i = 0; i < n; i++) {
      const lo = state.boundaries[i];
      const hi = state.boundaries[i + 1];
      const slab = extractSlab(state.tris, a, lo, hi, eps);
      if (slab.length) {
        parts.push({
          name: `${state.fileBase}_Stockwerk_${i + 1}`,
          color: PALETTE[i % PALETTE.length],
          display: slab,
          export: slab,
        });
      }
    }

    // Roof region: everything above the roof-start plane.
    const maxUp = state.bbox.max[a];
    if (state.roofValue < maxUp - eps) {
      const roof = clipByPlane(state.tris, a, state.roofValue, +1, 0, eps);
      if (roof.length) {
        if ($('splitRoof').checked) {
          const halves = splitRoof(roof, a, eps);
          const flat = $('flattenRoof').checked;
          ['links', 'rechts'].forEach((side, k) => {
            const half = halves[k];
            if (!half.length) return;
            parts.push({
              name: `${state.fileBase}_Dach_${side}`,
              color: k === 0 ? 0xffb454 : 0xff9f6e,
              display: half,
              export: flat ? flattenHalf(half, a) : half,
            });
          });
        } else {
          parts.push({
            name: `${state.fileBase}_Dach`,
            color: 0xffb454,
            display: roof,
            export: roof,
          });
        }
      }
    }

    if (!parts.length) throw new Error('Keine Teile erzeugt – Einstellungen prüfen.');
    state.parts = parts;

    viewer.setParts(parts.map((p) => ({ tris: p.display, color: p.color })), a);
    viewer.showParts(true);
    $('showOriginal').checked = false;
    viewer.showOriginal(false);
    viewer.setExplode(parseFloat($('explode').value) / 100);
    renderParts();
    setStatus(`${parts.length} Teile erzeugt.`, 'ok');
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Fehler beim Aufteilen.', 'err');
  }
}

function renderParts() {
  const list = $('partList');
  list.innerHTML = '';
  state.parts.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'part';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = '#' + p.color.toString(16).padStart(6, '0');
    const name = document.createElement('div');
    name.className = 'pname';
    name.innerHTML = `${p.name}<div class="pmeta">${(p.export.length / 9).toLocaleString('de-DE')} Dreiecke</div>`;
    const btn = document.createElement('button');
    btn.textContent = '⬇ STL';
    btn.addEventListener('click', () => downloadBlob(exportSTL(p.export, p.name), `${p.name}.stl`));
    row.append(sw, name, btn);
    list.append(row);
  });
  $('resultCard').hidden = false;
}

// ---------------- Downloads ----------------
$('downloadAll').addEventListener('click', async () => {
  if (!state.parts.length) return;
  setStatus('ZIP wird erstellt …');
  try {
    const { default: JSZip } = await import('https://esm.sh/jszip@3.10.1');
    const zip = new JSZip();
    for (const p of state.parts) {
      const blob = exportSTL(p.export, p.name);
      zip.file(`${p.name}.stl`, await blob.arrayBuffer());
    }
    zip.file('LIESMICH.txt', readmeText());
    const out = await zip.generateAsync({ type: 'blob' });
    downloadBlob(out, `${state.fileBase}_teile.zip`);
    setStatus('ZIP heruntergeladen.', 'ok');
  } catch (err) {
    console.error(err);
    setStatus('ZIP fehlgeschlagen: ' + err.message, 'err');
  }
});

function readmeText() {
  const lines = [
    'Aufgeteiltes Haus – Druck- und Klebehinweise',
    '============================================',
    '',
    'Stockwerke:',
    ' - Jedes Stockwerk hat einen eigenen Boden und eine Decke.',
    ' - Die Decke eines Stockwerks ist gleichzeitig der Boden des darüber',
    '   liegenden Stockwerks. Stapeln und an den Flächen verkleben.',
    '',
    'Dach:',
    ' - In zwei flach liegenden Hälften gedruckt (ohne Stützen).',
    ' - Am First (lange Mittelkante) zusammenkleben und auf das oberste',
    '   Stockwerk aufsetzen.',
    '',
    'Teile:',
    ...state.parts.map((p) => ` - ${p.name}.stl`),
  ];
  return lines.join('\n');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------- Viewer toolbar ----------------
$('showOriginal').addEventListener('change', (e) => viewer.showOriginal(e.target.checked));
$('showCuts').addEventListener('change', (e) => viewer.showPlanes(e.target.checked));
$('explode').addEventListener('input', (e) => viewer.setExplode(parseFloat(e.target.value) / 100));
$('resetView').addEventListener('click', () => viewer.resetView && viewer.resetView());

// ---------------- Helpers ----------------
function setStatus(msg, kind = '') {
  const el = $('status');
  el.textContent = msg;
  el.className = 'status' + (kind ? ' ' + kind : '');
}
function clampInt(v, lo, hi) {
  const n = parseInt(v, 10);
  if (isNaN(n)) return lo;
  return Math.min(Math.max(n, lo), hi);
}
