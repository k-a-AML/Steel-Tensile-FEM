// src/stressStrainChart.js
// Canvas 2D 公称応力-ひずみ曲線 ＆ 真応力-真ひずみ曲線（中央断面実測）複数系列重ね描きプロッタ

const SERIES_PALETTE = [
  '#38bdf8', // スカイブルー
  '#fb923c', // オレンジ
  '#34d399', // エメラルド
  '#e879f9', // マゼンタ
  '#facc15', // イエロー
  '#f87171', // コーラルレッド
  '#a78bfa', // バイオレット
  '#2dd4bf', // ティール
];

function csvEscape(value) {
  const s = String(value ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class StressStrainChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.series = []; // { id, label, color, points: [...] }
    this.activeSeries = null;
    this.nextSeriesNumber = 1;
    this.pendingRun = {
      label: 'SS400 / JIS5',
      maxStressMPa: 550,
      maxStrainPct: 30,
    };
    this.showTrueCurve = true;
    this.targetMaxStress = 550;
    this.targetMaxStrain = 30;

    this._resizeObserver = new ResizeObserver(() => this.draw());
    this._resizeObserver.observe(canvas.parentElement);
    this.draw();
  }

  hasData() {
    return this.series.length > 0;
  }

  getSeriesCount() {
    return this.series.length;
  }

  setShowTrueCurve(visible) {
    this.showTrueCurve = Boolean(visible);
    this.draw();
  }

  /**
   * 既存の重ね描き曲線を保持したまま、次に開始する試験のメタ情報を準備する
   * （リセットや条件変更時に呼び出す。実際に1ステップ進むまで新規系列は作成しない）
   */
  prepareRun({ label = 'Run', maxStressMPa = 550, maxStrainPct = 30 } = {}) {
    this.pendingRun = { label, maxStressMPa, maxStrainPct };
    this.activeSeries = null;
    if (this.series.length === 0) {
      this.targetMaxStress = maxStressMPa;
      this.targetMaxStrain = maxStrainPct;
    }
    this.draw();
  }

  /**
   * グラフ上のすべての系列を明示的に消去する（「グラフ消去」ボタン用）
   */
  clear(maxStressMPa = null, maxStrainPct = null) {
    this.series = [];
    this.activeSeries = null;
    this.nextSeriesNumber = 1;
    this.targetMaxStress = maxStressMPa ?? this.pendingRun.maxStressMPa ?? 550;
    this.targetMaxStrain = maxStrainPct ?? this.pendingRun.maxStrainPct ?? 30;
    this.draw();
  }

  /**
   * 現在の試験系列に1ステップ分の計測点を追加する
   */
  addPoint(pt, { includeOrigin = true } = {}) {
    if (!this.activeSeries) {
      const color = SERIES_PALETTE[(this.nextSeriesNumber - 1) % SERIES_PALETTE.length];
      const created = {
        id: this.nextSeriesNumber++,
        label: this.pendingRun.label,
        color,
        points: [],
      };
      if (includeOrigin) {
        created.points.push({
          dispMm: 0,
          loadKN: 0,
          strainPct: 0,
          stressMPa: 0,
          trueStrainPct: 0,
          trueStressMPa: 0,
          reductionOfAreaPct: 0,
          // [2026-12-30] 追加: 原点は損傷未発生
          hasDamageStarted: false,
        });
      }
      this.series.push(created);
      this.activeSeries = created;
    }
    this.activeSeries.points.push(pt);
    this.draw();
  }

  exportCSV(fileTag = 'SS400') {
    if (this.series.length === 0) return;

    const header =
      'series_id,series_label,step,disp_mm,nominal_strain_pct,load_kN,nominal_stress_MPa,true_strain_pct,true_stress_MPa,reduction_of_area_pct\n';
    const rows = [];

    for (const s of this.series) {
      const escapedLabel = csvEscape(s.label);
      for (let idx = 0; idx < s.points.length; idx++) {
        const p = s.points[idx];
        rows.push(
          `${s.id},${escapedLabel},${idx},${p.dispMm.toFixed(4)},${p.strainPct.toFixed(4)},${p.loadKN.toFixed(4)},${p.stressMPa.toFixed(3)},${(p.trueStrainPct ?? 0).toFixed(4)},${(p.trueStressMPa ?? 0).toFixed(3)},${(p.reductionOfAreaPct ?? 0).toFixed(3)}`
        );
      }
    }

    const blob = new Blob([header + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this.series.length > 1
      ? `tensile_ss_curve_overlay_${this.series.length}runs.csv`
      : `tensile_ss_curve_${fileTag}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  _fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return `${trimmed}…`;
  }

  draw() {
    const parent = this.canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(parent.clientWidth - 20, 240);
    const plotBaseHeight = 230;
    const legendCols = width >= 330 ? 2 : 1;
    const legendRows = this.series.length > 0 ? Math.ceil(this.series.length / legendCols) : 0;
    const legendBandH = legendRows > 0 ? legendRows * 16 + 10 : 0;
    const height = plotBaseHeight + legendBandH;

    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, width, height);

    const pad = { left: 48, right: 16, top: 24, bottom: 34 };
    const plotW = width - pad.left - pad.right;
    const plotH = plotBaseHeight - pad.top - pad.bottom;

    let maxStrain = this.targetMaxStrain;
    let maxStress = this.targetMaxStress;
    const seriesPeaks = new Map();

    for (const s of this.series) {
      let peakNominal = null;
      for (const p of s.points) {
        if (p.strainPct > maxStrain * 0.90) {
          maxStrain = Math.ceil(p.strainPct / 5) * 5 + 5;
        }
        if (p.stressMPa > maxStress * 0.88) {
          maxStress = Math.ceil(p.stressMPa / 100) * 100 + 100;
        }
        // [2026-12-30] 修正: 損傷・破断開始後は真応力破線を描画しないため、軸スケール計算も損傷前のみ対象にする
        if (this.showTrueCurve && !p.hasDamageStarted) {
          if ((p.trueStrainPct ?? 0) > maxStrain * 0.90) {
            maxStrain = Math.ceil(p.trueStrainPct / 5) * 5 + 5;
          }
          if ((p.trueStressMPa ?? 0) > maxStress * 0.88) {
            maxStress = Math.ceil(p.trueStressMPa / 100) * 100 + 100;
          }
        }
        if (!peakNominal || p.stressMPa > peakNominal.stressMPa) {
          peakNominal = p;
        }
      }
      seriesPeaks.set(s.id, peakNominal);
    }

    const toX = (s) => pad.left + (s / maxStrain) * plotW;
    const toY = (sig) => pad.top + plotH - (sig / maxStress) * plotH;

    // グリッド線
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#94a3b8';

    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const val = (maxStress * i) / yTicks;
      const y = toY(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(Math.round(val).toString(), pad.left - 6, y);
    }

    const xTicks = 5;
    for (let i = 0; i <= xTicks; i++) {
      const val = (maxStrain * i) / xTicks;
      const x = toX(val);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(val.toFixed(0), x, pad.top + plotH + 5);
    }

    // 軸枠
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // 軸ラベル
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(
      this.showTrueCurve ? 'ひずみ ε / εt (%)' : '公称ひずみ ε (%)',
      pad.left + plotW * 0.5,
      plotBaseHeight - 6
    );

    ctx.save();
    ctx.translate(13, pad.top + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(this.showTrueCurve ? '応力 σ / σt (MPa)' : '公称応力 σ (MPa)', 0, 0);
    ctx.restore();

    // 上部線種凡例（色＝系列、実線＝公称、破線＝真応力）
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const legY = 11;
    let legX = pad.left + 4;
    const sampleColor = this.series.length === 1 ? this.series[0].color : '#cbd5e1';

    ctx.strokeStyle = sampleColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(legX, legY);
    ctx.lineTo(legX + 16, legY);
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('実線: 公称応力-ひずみ', legX + 20, legY);

    if (this.showTrueCurve) {
      legX += 134;
      ctx.save();
      ctx.strokeStyle = sampleColor;
      ctx.lineWidth = 1.9;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(legX, legY);
      ctx.lineTo(legX + 16, legY);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('破線: 真応力 (断面実測)', legX + 20, legY);
    }

    if (this.series.length === 0) return;

    // 過去系列を先に描き、アクティブ系列を最前面に描く
    const orderedSeries = this.series.slice().sort((a, b) => {
      if (a === this.activeSeries) return 1;
      if (b === this.activeSeries) return -1;
      return a.id - b.id;
    });

    for (const s of orderedSeries) {
      if (s.points.length < 2) continue;
      const isActive = s === this.activeSeries || this.series.length === 1;

      ctx.save();
      ctx.globalAlpha = isActive ? 1.0 : 0.80;

      // 1. 真応力-真ひずみ曲線（同色破線）
      // [2026-12-30] 修正: 最初の要素損傷・破断(hasDamageStarted)以降は破線の描画を停止
      if (this.showTrueCurve) {
        ctx.save();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = isActive ? 1.9 : 1.4;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        let truePtCount = 0;
        for (let i = 0; i < s.points.length; i++) {
          if (s.points[i].hasDamageStarted) break;
          const x = toX(s.points[i].trueStrainPct ?? 0);
          const y = toY(s.points[i].trueStressMPa ?? 0);
          if (truePtCount === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          truePtCount++;
        }
        if (truePtCount >= 2) {
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. 公称応力-公称ひずみ曲線（同色実線）
      ctx.strokeStyle = s.color;
      ctx.lineWidth = isActive ? 2.3 : 1.8;
      ctx.beginPath();
      for (let i = 0; i < s.points.length; i++) {
        const x = toX(s.points[i].strainPct);
        const y = toY(s.points[i].stressMPa);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // ピーク（UTS）ドット
      const peakNominal = seriesPeaks.get(s.id);
      if (peakNominal && peakNominal.stressMPa > 10) {
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(toX(peakNominal.strainPct), toY(peakNominal.stressMPa), isActive ? 3.5 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // 最新または実行中系列の UTS 数値ラベルと現在点マーカ
    const highlightSeries = this.activeSeries || this.series[this.series.length - 1];
    if (highlightSeries && highlightSeries.points.length >= 2) {
      const peakNominal = seriesPeaks.get(highlightSeries.id);
      if (peakNominal && peakNominal.stressMPa > 10) {
        const px = toX(peakNominal.strainPct);
        const py = toY(peakNominal.stressMPa);
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fde68a';
        const utsText = `UTS ${peakNominal.stressMPa.toFixed(0)} MPa`;
        const textW = ctx.measureText(utsText).width;
        const tx = Math.min(px + 6, pad.left + plotW - textW - 2);
        const ty = Math.min(Math.max(py + 12, pad.top + 10), pad.top + plotH - 8);
        ctx.fillText(utsText, Math.max(tx, pad.left + 4), ty);
      }

      if (this.activeSeries) {
        const last = this.activeSeries.points[this.activeSeries.points.length - 1];
        // [2026-12-30] 修正: 損傷・破断開始後は真応力側の現在点マーカも非表示にする
        if (this.showTrueCurve && !last.hasDamageStarted) {
          ctx.fillStyle = this.activeSeries.color;
          ctx.beginPath();
          ctx.arc(toX(last.trueStrainPct ?? 0), toY(last.trueStressMPa ?? 0), 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(toX(last.strainPct), toY(last.stressMPa), 4.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 下部系列凡例（重ね描きされた各試験の色と名称・UTS）
    if (legendRows > 0) {
      const legendTop = plotBaseHeight + 4;
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(8, plotBaseHeight + 1);
      ctx.lineTo(width - 8, plotBaseHeight + 1);
      ctx.stroke();

      const colW = (width - 16) / legendCols;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < this.series.length; i++) {
        const s = this.series[i];
        const col = i % legendCols;
        const row = Math.floor(i / legendCols);
        const x0 = 10 + col * colW;
        const y0 = legendTop + row * 16 + 8;

        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + 12, y0);
        ctx.stroke();

        const peak = seriesPeaks.get(s.id);
        const utsSuffix = peak && peak.stressMPa > 10 ? ` ${peak.stressMPa.toFixed(0)}MPa` : '';
        const rawText = `#${s.id} ${s.label}${utsSuffix}`;
        const fitted = this._fitText(ctx, rawText, colW - 22);

        ctx.fillStyle = s === this.activeSeries ? '#f8fafc' : '#cbd5e1';
        ctx.fillText(fitted, x0 + 16, y0);
      }
    }
  }
}
