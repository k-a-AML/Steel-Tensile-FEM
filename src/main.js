// src/main.js
// 鋼材引張試験 3D 非線形 FEM シミュレータ メインコントローラ
// [2026-12-30] 修正: 秘匿性向上のためFEM演算・断面実測・破断判定・刻み幅制御をWasm側へ移管し、UI制御に特化

import { STEEL_PRESETS, SPECIMEN_PRESETS, MESH_PRESETS, DISPLAY_MODES } from './materials.js';
import { TensileViewer3D } from './viewer3d.js';
import { StressStrainChart } from './stressStrainChart.js';

const els = {
  viewport: document.getElementById('viewport3d'),
  chartCanvas: document.getElementById('ssChart'),
  specimenSelect: document.getElementById('specimenSelect'),
  steelSelect: document.getElementById('steelSelect'),
  steelDesc: document.getElementById('steelDesc'),
  meshSelect: document.getElementById('meshSelect'),
  displaySelect: document.getElementById('displaySelect'),
  fractureToggle: document.getElementById('fractureToggle'),
  wireframeToggle: document.getElementById('wireframeToggle'),
  trueCurveToggle: document.getElementById('trueCurveToggle'),
  deformScaleSlider: document.getElementById('deformScale'),
  deformScaleVal: document.getElementById('deformScaleVal'),
  btnPlay: document.getElementById('btnPlay'),
  btnStep: document.getElementById('btnStep'),
  btnReset: document.getElementById('btnReset'),
  btnResetCam: document.getElementById('btnResetCam'),
  btnClearChart: document.getElementById('btnClearChart'),
  btnExportCsv: document.getElementById('btnExportCsv'),
  statusBadge: document.getElementById('statusBadge'),
  modeBanner: document.getElementById('modeBanner'),
  valDisp: document.getElementById('valDisp'),
  valStrain: document.getElementById('valStrain'),
  valLoad: document.getElementById('valLoad'),
  valNomStress: document.getElementById('valNomStress'),
  valTrueStress: document.getElementById('valTrueStress'),
  valTrueStrain: document.getElementById('valTrueStrain'),
  valMaxPeeq: document.getElementById('valMaxPeeq'),
  valFrac: document.getElementById('valFrac'),
  cbTitle: document.getElementById('cbTitle'),
  cbMax: document.getElementById('cbMax'),
  cbMid: document.getElementById('cbMid'),
  cbMin: document.getElementById('cbMin'),
};

const fractureLabel = els.fractureToggle?.closest('label.checkbox') || null;

const viewer = new TensileViewer3D(els.viewport);
const chart = new StressStrainChart(els.chartCanvas);
const worker = new Worker(new URL('./femWorker.js', import.meta.url), { type: 'module' });

const pendingResolves = new Map();

let state = {
  specimen: SPECIMEN_PRESETS.flat_jis5,
  steel: STEEL_PRESETS.SS400,
  meshDensity: 'coarse',
  enableFracture: true,
  displayMode: 0,
  deformScale: 1.0,
  elementCount: 0,
  chartMaxStressMPa: 600,
  hasProgressed: false,
  // [2026-12-30] 追加: 損傷開始前の最後の真応力 [MPa]（損傷・破断後のモニタ保持表示用）
  heldTrueStressMPa: null,
  isRunning: false,
  isBusy: false,
  stopRequested: false,
  isFracturedStop: false,
  isMaxDispReached: false,
  reqId: 0,
};

function callWorker(type, payload) {
  return new Promise((resolve, reject) => {
    const id = ++state.reqId;
    pendingResolves.set(id, { resolve, reject });
    worker.postMessage({ type, id, payload });
  });
}

worker.onmessage = (event) => {
  const data = event.data;
  const entry = pendingResolves.get(data.id);
  if (!entry) return;
  pendingResolves.delete(data.id);
  if (data.type === 'error') {
    entry.reject(new Error(data.message));
  } else {
    entry.resolve(data);
  }
};

function getDisplayMeta(modeId) {
  return DISPLAY_MODES.find((m) => m.id === modeId) || DISPLAY_MODES[0];
}

function buildChartRunConfig() {
  const specShort = state.specimen.chartTag || state.specimen.shortLabel;
  const meshShort = MESH_PRESETS[state.meshDensity]?.chartTag || state.meshDensity;
  const fracTag = state.enableFracture ? '' : ' 破断無';
  return {
    label: `${state.steel.id}/${specShort}(${meshShort})${fracTag}`,
    maxStressMPa: state.chartMaxStressMPa,
    maxStrainPct: 30,
  };
}

function isDisplayLocked() {
  return state.isRunning || state.isBusy;
}

function isModelLocked() {
  return state.isRunning || state.isBusy || state.hasProgressed || state.isFracturedStop;
}

function restoreModelControlValues() {
  els.specimenSelect.value = state.specimen.id;
  els.steelSelect.value = state.steel.id;
  els.meshSelect.value = state.meshDensity;
  els.fractureToggle.checked = state.enableFracture;
}

function syncControlStates() {
  const displayLocked = isDisplayLocked();
  const modelLocked = isModelLocked();

  const modelLockTitle = modelLocked
    ? (displayLocked ? '解析中は変更できません' : '設定を変更するにはリセットボタンを押してください')
    : '';
  const displayLockTitle = displayLocked ? '計算中は変更できません' : '';

  els.specimenSelect.disabled = modelLocked;
  els.steelSelect.disabled = modelLocked;
  els.meshSelect.disabled = modelLocked;
  els.fractureToggle.disabled = modelLocked;

  els.specimenSelect.title = modelLockTitle;
  els.steelSelect.title = modelLockTitle;
  els.meshSelect.title = modelLockTitle;
  els.fractureToggle.title = modelLockTitle;

  if (fractureLabel) {
    fractureLabel.classList.toggle('is-disabled', modelLocked);
    fractureLabel.title = modelLockTitle;
  }

  els.displaySelect.disabled = displayLocked;
  els.displaySelect.title = displayLockTitle;

  els.btnStep.disabled = displayLocked || state.isFracturedStop || state.isMaxDispReached;
  els.btnReset.disabled = displayLocked;

  const hasChartData = chart.hasData();
  if (els.btnClearChart) {
    els.btnClearChart.disabled = displayLocked || !hasChartData;
    els.btnClearChart.title = displayLocked
      ? '計算中はグラフを消去できません'
      : (hasChartData ? '重ね描きしたグラフをすべて消去' : '消去するグラフがありません');
  }
  if (els.btnExportCsv) {
    els.btnExportCsv.disabled = !hasChartData;
  }

  if (state.isRunning) {
    els.btnPlay.disabled = false;
    els.btnPlay.textContent = '⏸ 一時停止';
  } else if (state.isBusy) {
    els.btnPlay.disabled = true;
    if (state.stopRequested) {
      els.btnPlay.textContent = '⏳ 停止待ち...';
    }
  } else {
    els.btnPlay.disabled = false;
    const canResume = state.hasProgressed && !state.isFracturedStop && !state.isMaxDispReached;
    els.btnPlay.textContent = canResume ? '▶ 再開' : '▶ 引張試験 開始';
  }
}

function updateColorbarUI(minVal, maxVal, modeId) {
  const meta = getDisplayMeta(modeId);
  const fmt = (v) => {
    const scaled = v * meta.scale;
    return meta.unit === '-' ? scaled.toFixed(2) : scaled.toFixed(1);
  };
  els.cbTitle.textContent = `${meta.label} [${meta.unit}]`;
  els.cbMin.textContent = fmt(minVal);
  els.cbMid.textContent = fmt((minVal + maxVal) * 0.5);
  els.cbMax.textContent = fmt(maxVal);
}

function setStatus(text, kind = 'idle') {
  els.statusBadge.textContent = text;
  els.statusBadge.className = `badge badge-${kind}`;
}

function updateTelemetry(t) {
  els.valDisp.textContent = `${t.dispMm.toFixed(2)} mm`;
  els.valStrain.textContent = `${t.strainPct.toFixed(2)} %`;
  els.valLoad.textContent = `${t.loadKN.toFixed(2)} kN`;
  els.valNomStress.textContent = `${t.nomStressMPa.toFixed(1)} MPa`;
  // [2026-12-30] 修正: 損傷・破断開始後は損傷直前の真応力を保持表示
  els.valTrueStress.textContent = t.isTrueStressHeld
    ? `${t.trueStressMPa.toFixed(1)} MPa (保持)`
    : `${t.trueStressMPa.toFixed(1)} MPa`;
  els.valTrueStrain.textContent = `${t.trueStrainPct.toFixed(1)}% / 絞${t.reductionOfAreaPct.toFixed(1)}%`;
  els.valMaxPeeq.textContent = `${t.maxPlasticStrainPct.toFixed(2)} %`;
  els.valFrac.textContent = `${t.fracturedElementCount}/${state.elementCount} (${t.elapsedMs.toFixed(0)}ms)`;
}

function resetTelemetryUI() {
  updateTelemetry({
    dispMm: 0,
    strainPct: 0,
    loadKN: 0,
    nomStressMPa: 0,
    trueStressMPa: 0,
    isTrueStressHeld: false,
    trueStrainPct: 0,
    reductionOfAreaPct: 0,
    maxPlasticStrainPct: 0,
    fracturedElementCount: 0,
    elapsedMs: 0,
  });
}

async function rebuildAndInitModel({ force = false, autoStart = false } = {}) {
  if (force ? isDisplayLocked() : isModelLocked()) {
    if (!force) restoreModelControlValues();
    return false;
  }

  state.isRunning = false;
  state.stopRequested = false;
  state.isFracturedStop = false;
  state.isMaxDispReached = false;
  state.hasProgressed = false;
  // [2026-12-30] 追加: モデル初期化時に真応力ホールド値をクリア
  state.heldTrueStressMPa = null;
  state.isBusy = true;
  let initSucceeded = false;
  syncControlStates();
  setStatus('初期化中...', 'busy');

  try {
    state.specimen = SPECIMEN_PRESETS[els.specimenSelect.value];
    state.steel = STEEL_PRESETS[els.steelSelect.value];
    state.meshDensity = els.meshSelect.value;
    state.enableFracture = els.fractureToggle.checked;
    els.steelDesc.textContent = state.steel.description;

    const initRes = await callWorker('init', {
      specimenCode: state.specimen.code,
      steelCode: state.steel.code,
      meshDensityCode: MESH_PRESETS[state.meshDensity].code,
      enableFracture: state.enableFracture,
      displayMode: state.displayMode,
      deformScale: state.deformScale,
    });

    els.modeBanner.classList.add('hidden');
    state.elementCount = initRes.elementCount;
    state.chartMaxStressMPa = initRes.chartMaxStressMPa;

    viewer.setSpecimenGeometry({
      positions: initRes.positions,
      colors: initRes.colors,
      triangleIndices: initRes.triangleIndices,
      edgeIndices: initRes.edgeIndices,
      grip: initRes.grip,
    });

    chart.prepareRun(buildChartRunConfig());
    updateColorbarUI(initRes.rangeMin, initRes.rangeMax, state.displayMode);
    resetTelemetryUI();

    initSucceeded = true;
    setStatus(`準備完了 (Wasm FEM / ${state.elementCount}要素)`, 'ok');
    return true;
  } catch (err) {
    console.error(err);
    els.modeBanner.classList.remove('hidden');
    setStatus(`Wasm読込エラー: ${err.message}`, 'error');
    return false;
  } finally {
    if (autoStart && initSucceeded) {
      state.isRunning = true;
    }
    state.isBusy = false;
    syncControlStates();
  }
}

async function fastResetCurrentModel({ autoStart = false } = {}) {
  if (isDisplayLocked()) return false;

  state.isRunning = false;
  state.stopRequested = false;
  state.isFracturedStop = false;
  state.isMaxDispReached = false;
  state.hasProgressed = false;
  // [2026-12-30] 追加: リセット時に真応力ホールド値をクリア
  state.heldTrueStressMPa = null;
  state.isBusy = true;
  let resetSucceeded = false;
  syncControlStates();
  setStatus('リセット中...', 'busy');

  try {
    const res = await callWorker('reset', {
      displayMode: state.displayMode,
      deformScale: state.deformScale,
    });

    viewer.updateRenderData({
      positions: res.positions,
      colors: res.colors,
      triangleIndices: res.triangleIndices,
      edgeIndices: res.edgeIndices,
      topGripZ: res.topGripZ,
    });

    chart.prepareRun(buildChartRunConfig());
    updateColorbarUI(res.rangeMin, res.rangeMax, state.displayMode);
    resetTelemetryUI();

    resetSucceeded = true;
    setStatus(`準備完了 (Wasm FEM / ${state.elementCount}要素)`, 'ok');
    return true;
  } catch (err) {
    console.error(err);
    setStatus(`リセットエラー: ${err.message}`, 'error');
    return false;
  } finally {
    if (autoStart && resetSucceeded) {
      state.isRunning = true;
    }
    state.isBusy = false;
    syncControlStates();
  }
}

async function runSingleStep() {
  if (state.isBusy || state.isFracturedStop || state.isMaxDispReached) return false;

  state.isBusy = true;
  syncControlStates();
  setStatus('FEM 計算中...', 'busy');

  try {
    const res = await callWorker('step', {
      displayMode: state.displayMode,
      deformScale: state.deformScale,
    });

    if (res.status < 0) {
      state.isRunning = false;
      state.stopRequested = false;
      setStatus(`未収束 (code ${res.status}) — 解析停止`, 'warn');
      return false;
    }

    state.hasProgressed = true;
    updateColorbarUI(res.rangeMin, res.rangeMax, state.displayMode);
    viewer.updateRenderData({
      positions: res.positions,
      colors: res.colors,
      triangleIndices: res.triangleIndices,
      edgeIndices: res.edgeIndices,
      topGripZ: res.topGripZ,
    });

    // [2026-12-30] 修正開始: 最初の要素損傷・破断が発生した以降は、損傷直前の真応力値をモニタにホールド表示
    const hasDamage = Boolean(res.hasDamageStarted);
    if (!hasDamage) {
      state.heldTrueStressMPa = res.trueStressMPa;
    }
    const isTrueStressHeld = hasDamage && state.heldTrueStressMPa !== null;
    const displayTrueStressMPa = isTrueStressHeld ? state.heldTrueStressMPa : res.trueStressMPa;
    updateTelemetry({
      ...res,
      trueStressMPa: displayTrueStressMPa,
      isTrueStressHeld,
    });
    // [2026-12-30] 修正終了
    chart.addPoint(
      {
        dispMm: res.dispMm,
        loadKN: res.loadKN,
        strainPct: res.strainPct,
        stressMPa: res.nomStressMPa,
        trueStrainPct: res.trueStrainPct,
        trueStressMPa: res.trueStressMPa,
        reductionOfAreaPct: res.reductionOfAreaPct,
        // [2026-12-30] 追加: 最初の要素損傷・破断以降は真応力曲線(破線)の描画を停止
        hasDamageStarted: Boolean(res.hasDamageStarted),
      },
      { includeOrigin: res.isFirstStep }
    );

    if (res.status === 2) {
      state.isFracturedStop = true;
      state.isRunning = false;
      state.stopRequested = false;
      setStatus('試験片破断 — 試験完了', 'warn');
      return false;
    }

    if (res.status === 1) {
      state.isMaxDispReached = true;
      state.isRunning = false;
      state.stopRequested = false;
      setStatus('最大変位に到達', 'ok');
      return false;
    }

    if (state.stopRequested) {
      setStatus('一時停止', 'idle');
      return false;
    }

    setStatus('収束 OK', 'ok');
    return true;
  } catch (err) {
    console.error(err);
    state.isRunning = false;
    state.stopRequested = false;
    setStatus(`エラー: ${err.message}`, 'error');
    return false;
  } finally {
    state.isBusy = false;
    state.stopRequested = false;
    syncControlStates();
  }
}

async function runLoop() {
  while (state.isRunning) {
    const ok = await runSingleStep();
    if (!ok || !state.isRunning) break;
    await new Promise((r) => setTimeout(r, 16));
  }
  syncControlStates();
}

async function refreshViewFromWasm() {
  if (state.isBusy) return;
  state.isBusy = true;
  syncControlStates();
  try {
    const res = await callWorker('updateView', {
      displayMode: state.displayMode,
      deformScale: state.deformScale,
    });
    updateColorbarUI(res.rangeMin, res.rangeMax, state.displayMode);
    viewer.updateRenderData({
      positions: res.positions,
      colors: res.colors,
      triangleIndices: res.triangleIndices,
      edgeIndices: res.edgeIndices,
      topGripZ: res.topGripZ,
    });
  } catch (err) {
    console.error(err);
    setStatus(`表示更新エラー: ${err.message}`, 'error');
  } finally {
    state.isBusy = false;
    syncControlStates();
  }
}

function handleModelConfigChange() {
  if (isModelLocked()) {
    restoreModelControlValues();
    return;
  }
  rebuildAndInitModel();
}

function initUI() {
  for (const key of Object.keys(SPECIMEN_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = SPECIMEN_PRESETS[key].name;
    els.specimenSelect.appendChild(opt);
  }

  for (const key of Object.keys(STEEL_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = STEEL_PRESETS[key].name;
    els.steelSelect.appendChild(opt);
  }

  for (const key of Object.keys(MESH_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = MESH_PRESETS[key].label;
    els.meshSelect.appendChild(opt);
  }

  for (const mode of DISPLAY_MODES) {
    const opt = document.createElement('option');
    opt.value = String(mode.id);
    opt.textContent = mode.label;
    els.displaySelect.appendChild(opt);
  }

  state.meshDensity = els.meshSelect.value;
  state.enableFracture = els.fractureToggle.checked;

  els.specimenSelect.addEventListener('change', handleModelConfigChange);
  els.steelSelect.addEventListener('change', handleModelConfigChange);
  els.meshSelect.addEventListener('change', handleModelConfigChange);
  els.fractureToggle.addEventListener('change', handleModelConfigChange);

  els.displaySelect.addEventListener('change', async () => {
    if (isDisplayLocked()) {
      els.displaySelect.value = String(state.displayMode);
      return;
    }
    const nextMode = Number(els.displaySelect.value);
    if (nextMode === state.displayMode) return;
    state.displayMode = nextMode;
    await refreshViewFromWasm();
  });

  els.wireframeToggle.addEventListener('change', () => {
    viewer.setWireframeVisible(els.wireframeToggle.checked);
  });

  els.trueCurveToggle.addEventListener('change', () => {
    chart.setShowTrueCurve(els.trueCurveToggle.checked);
  });

  els.deformScaleSlider.addEventListener('input', () => {
    const s = parseFloat(els.deformScaleSlider.value);
    state.deformScale = s;
    els.deformScaleVal.textContent = `${s.toFixed(1)}x`;
    if (!state.isBusy && !state.isRunning) {
      refreshViewFromWasm();
    }
  });

  els.btnPlay.addEventListener('click', async () => {
    if (state.isRunning) {
      state.isRunning = false;
      state.stopRequested = state.isBusy;
      syncControlStates();
      if (!state.isBusy) {
        setStatus('一時停止', 'idle');
      }
      return;
    }

    if (state.isBusy) return;

    if (state.isFracturedStop || state.isMaxDispReached) {
      const ok = await fastResetCurrentModel({ autoStart: true });
      if (!ok) return;
      runLoop();
      return;
    }

    state.stopRequested = false;
    state.isRunning = true;
    syncControlStates();
    runLoop();
  });

  els.btnStep.addEventListener('click', () => {
    if (isDisplayLocked() || state.isFracturedStop || state.isMaxDispReached) return;
    runSingleStep();
  });

  els.btnReset.addEventListener('click', () => {
    if (isDisplayLocked()) return;
    fastResetCurrentModel();
  });

  els.btnResetCam.addEventListener('click', () => viewer.resetCamera());
  els.btnClearChart.addEventListener('click', () => {
    if (isDisplayLocked() || !chart.hasData()) return;
    const cfg = buildChartRunConfig();
    chart.clear(cfg.maxStressMPa, cfg.maxStrainPct);
    chart.prepareRun(cfg);
    syncControlStates();
  });

  els.btnExportCsv.addEventListener('click', () => {
    if (!chart.hasData()) return;
    chart.exportCSV(`${state.steel.id}_${state.specimen.shortLabel}`);
  });

  syncControlStates();
}

initUI();
rebuildAndInitModel();
