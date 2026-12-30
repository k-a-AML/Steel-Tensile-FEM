// src/materials.js
// [2026-12-30] 修正: 秘匿性向上のため全物性値・硬化曲線・試験片寸法・メッシュ分割数をC++(Wasm)内部へ移管
// 本ファイルは UI 表示用の識別子・ラベル・単位のみを保持

export const DISPLAY_MODES = [
  { id: 0, label: 'von Mises 相当応力', unit: 'MPa', scale: 1e-6 },
  { id: 6, label: '軸方向応力 σzz', unit: 'MPa', scale: 1e-6 },
  { id: 2, label: '最大主応力 σ1', unit: 'MPa', scale: 1e-6 },
  { id: 7, label: '相当塑性ひずみ εp', unit: '%', scale: 100.0 },
  { id: 8, label: '損傷度 d (破断進展)', unit: '-', scale: 1.0 },
];

export const SPECIMEN_PRESETS = {
  flat_jis5: {
    id: 'flat_jis5',
    code: 0,
    name: '平板試験片 (JIS 5号相当 12.5×4mm)',
    shortLabel: 'JIS5_Flat',
    chartTag: 'JIS5',
  },
  round_jis14a: {
    id: 'round_jis14a',
    code: 1,
    name: '丸棒試験片 (JIS 14A号相当 Φ10mm)',
    shortLabel: 'JIS14A_D10',
    chartTag: 'JIS14A',
  },
  round_jis4: {
    id: 'round_jis4',
    code: 2,
    name: '丸棒試験片 (JIS 4号相当 Φ14mm)',
    shortLabel: 'JIS4_D14',
    chartTag: 'JIS4',
  },
};

export const MESH_PRESETS = {
  coarse: { code: 0, label: '軽量 (高速)', chartTag: '軽' },
  medium: { code: 1, label: '標準 (バランス)', chartTag: '標' },
  fine:   { code: 2, label: '精細 (高精度)', chartTag: '精' },
};

export const STEEL_PRESETS = {
  SS400: {
    id: 'SS400',
    code: 0,
    name: 'SS400 (一般構造用圧延鋼材)',
    description: '明確な降伏棚と高い伸びを持つ軟鋼。UTS ≈ 415 MPa 付近でくびれ開始。',
  },
  SM490A: {
    id: 'SM490A',
    code: 1,
    name: 'SM490A (溶接構造用圧延鋼材)',
    description: '高強度構造鋼。降伏点 325 MPa、引張強さ 510 MPa 級。',
  },
  SUS304: {
    id: 'SUS304',
    code: 2,
    name: 'SUS304 (オーステナイト系ステンレス)',
    description: '明確な降伏棚を持たず、非常に強い加工硬化と大きな一様伸びを示す。',
  },
  S45C: {
    id: 'S45C',
    code: 3,
    name: 'S45C (機械構造用炭素鋼)',
    description: '強度が高く伸びがやや小さい中炭素鋼。早期にくびれ・破断へ移行。',
  },
};
