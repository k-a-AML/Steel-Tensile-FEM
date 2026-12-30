// src/femWorker.js
// [2026-12-30] 修正: 秘匿性向上のため全FEM演算・メッシュ生成・描画バッファ生成をWasm側へ移管し、
// WorkerはプリセットID送信とThree.js向け描画バッファのTransferable転送のみを担当

let wasm = null;
let outInitPtr = 0;
let outStepPtr = 0;
let outViewPtr = 0;
let currentNodeCount = 0;

function heapView(ptr, byteLength) {
  return new DataView(wasm.HEAPU8.buffer, ptr, byteLength);
}

async function ensureWasmLoaded() {
  if (wasm) return;
  const mod = await import('../wasm/tensile_fem.js');
  const factory = mod.default || mod;
  wasm = await factory();
  outInitPtr = wasm._AllocBytes(64);
  // [2026-12-30] 修正: SimStepOutput へ hasDamageStarted 追加に伴い 84 -> 88 バイトへ拡張
  outStepPtr = wasm._AllocBytes(88);
  outViewPtr = wasm._AllocBytes(28);
}

function copyRenderBuffers(includeTopology, triIndexCount, edgeIndexCount) {
  const posPtr = wasm._SimGetPositionsPtr();
  const colPtr = wasm._SimGetColorsPtr();
  const positions = new Float32Array(currentNodeCount * 3);
  const colors = new Float32Array(currentNodeCount * 3);

  if (posPtr) {
    positions.set(wasm.HEAPF32.subarray(posPtr >> 2, (posPtr >> 2) + currentNodeCount * 3));
  }
  if (colPtr) {
    colors.set(wasm.HEAPF32.subarray(colPtr >> 2, (colPtr >> 2) + currentNodeCount * 3));
  }

  const transfer = [positions.buffer, colors.buffer];
  let triangleIndices = null;
  let edgeIndices = null;

  if (includeTopology) {
    const triPtr = wasm._SimGetTriIndicesPtr();
    const edgePtr = wasm._SimGetEdgeIndicesPtr();
    triangleIndices = new Uint32Array(triIndexCount);
    edgeIndices = new Uint32Array(edgeIndexCount);
    if (triPtr && triIndexCount > 0) {
      triangleIndices.set(wasm.HEAPU32.subarray(triPtr >> 2, (triPtr >> 2) + triIndexCount));
    }
    if (edgePtr && edgeIndexCount > 0) {
      edgeIndices.set(wasm.HEAPU32.subarray(edgePtr >> 2, (edgePtr >> 2) + edgeIndexCount));
    }
    transfer.push(triangleIndices.buffer, edgeIndices.buffer);
  }

  return { positions, colors, triangleIndices, edgeIndices, transfer };
}

self.onmessage = async (event) => {
  const { type, id, payload } = event.data;

  try {
    await ensureWasmLoaded();

    if (type === 'init') {
      const rc = wasm._SimInitPreset(
        payload.specimenCode,
        payload.steelCode,
        payload.meshDensityCode,
        payload.enableFracture ? 1 : 0,
        payload.displayMode,
        payload.deformScale,
        outInitPtr
      );
      if (rc !== 0) {
        throw new Error(`SimInitPreset failed (code ${rc})`);
      }

      const dv = heapView(outInitPtr, 64);
      const nodeCount = dv.getInt32(4, true);
      const elementCount = dv.getInt32(8, true);
      const triIndexCount = dv.getInt32(12, true);
      const edgeIndexCount = dv.getInt32(16, true);
      currentNodeCount = nodeCount;

      const grip = {
        isRound: dv.getInt32(20, true) !== 0,
        totalLength: dv.getFloat32(24, true),
        gripLength: dv.getFloat32(28, true),
        gripWidth: dv.getFloat32(32, true),
        thickness: dv.getFloat32(36, true),
        gripDiameter: dv.getFloat32(40, true),
        topGripZ: dv.getFloat32(44, true),
      };
      const rangeMin = dv.getFloat32(48, true);
      const rangeMax = dv.getFloat32(52, true);
      const chartMaxStressMPa = dv.getFloat32(56, true);

      const bufs = copyRenderBuffers(true, triIndexCount, edgeIndexCount);
      self.postMessage(
        {
          type: 'initDone',
          id,
          nodeCount,
          elementCount,
          grip,
          rangeMin,
          rangeMax,
          chartMaxStressMPa,
          positions: bufs.positions,
          colors: bufs.colors,
          triangleIndices: bufs.triangleIndices,
          edgeIndices: bufs.edgeIndices,
        },
        bufs.transfer
      );
    } else if (type === 'step') {
      const t0 = performance.now();
      const status = wasm._SimStep(payload.displayMode, payload.deformScale, outStepPtr);
      const elapsedMs = performance.now() - t0;

      // [2026-12-30] 修正: SimStepOutput サイズ拡張(88バイト)に合わせる
      const dv = heapView(outStepPtr, 88);
      const topologyDirty = dv.getInt32(4, true) !== 0;
      const triIndexCount = dv.getInt32(8, true);
      const edgeIndexCount = dv.getInt32(12, true);

      const stepData = {
        status,
        elapsedMs,
        topologyDirty,
        fracturedElementCount: dv.getInt32(16, true),
        isFirstStep: dv.getInt32(20, true) !== 0,
        dispMm: dv.getFloat32(24, true),
        strainPct: dv.getFloat32(28, true),
        loadKN: dv.getFloat32(32, true),
        nomStressMPa: dv.getFloat32(36, true),
        trueStressMPa: dv.getFloat32(40, true),
        trueStrainPct: dv.getFloat32(44, true),
        reductionOfAreaPct: dv.getFloat32(48, true),
        maxVonMisesMPa: dv.getFloat32(52, true),
        maxPlasticStrainPct: dv.getFloat32(56, true),
        rangeMin: dv.getFloat32(60, true),
        rangeMax: dv.getFloat32(64, true),
        topGripZ: dv.getFloat32(68, true),
        currentStepMm: dv.getFloat32(72, true),
        retryCount: dv.getInt32(76, true),
        convergedSubSteps: dv.getInt32(80, true),
        // [2026-12-30] 追加: 要素損傷・破断開始フラグ（真応力破線の描画停止判定用）
        hasDamageStarted: dv.getInt32(84, true) !== 0,
      };

      if (status < 0) {
        self.postMessage({ type: 'stepDone', id, ...stepData });
        return;
      }

      const bufs = copyRenderBuffers(topologyDirty, triIndexCount, edgeIndexCount);
      self.postMessage(
        {
          type: 'stepDone',
          id,
          ...stepData,
          positions: bufs.positions,
          colors: bufs.colors,
          triangleIndices: bufs.triangleIndices,
          edgeIndices: bufs.edgeIndices,
        },
        bufs.transfer
      );
    } else if (type === 'updateView' || type === 'reset') {
      const rc = (type === 'reset')
        ? wasm._SimReset(payload.displayMode, payload.deformScale, outViewPtr)
        : wasm._SimUpdateView(payload.displayMode, payload.deformScale, outViewPtr);
      if (rc !== 0) {
        throw new Error(`${type} failed (code ${rc})`);
      }

      const dv = heapView(outViewPtr, 28);
      const topologyDirty = dv.getInt32(4, true) !== 0;
      const triIndexCount = dv.getInt32(8, true);
      const edgeIndexCount = dv.getInt32(12, true);
      const rangeMin = dv.getFloat32(16, true);
      const rangeMax = dv.getFloat32(20, true);
      const topGripZ = dv.getFloat32(24, true);

      const bufs = copyRenderBuffers(topologyDirty, triIndexCount, edgeIndexCount);
      self.postMessage(
        {
          type: type === 'reset' ? 'resetDone' : 'viewDone',
          id,
          topologyDirty,
          rangeMin,
          rangeMax,
          topGripZ,
          positions: bufs.positions,
          colors: bufs.colors,
          triangleIndices: bufs.triangleIndices,
          edgeIndices: bufs.edgeIndices,
        },
        bufs.transfer
      );
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || String(err),
    });
  }
};
