// src/viewer3d.js
// Three.js 3D 試験片ビューア（平板・丸棒対応、つかみ具切替）
// [2026-12-30] 修正: 変形座標計算・カラーマップ・破断面トポロジ抽出をWasm側へ移管し、純粋な描画専用ビューア化

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class TensileViewer3D {
  constructor(container) {
    this.container = container;
    this.showWireframe = true;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d1117);

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.005, 10.0);
    this.camera.position.set(0.18, 0.04, 0.24);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0, 0);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.65));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
    keyLight.position.set(0.3, 0.4, 0.5);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x88b4ff, 0.45);
    fillLight.position.set(-0.4, -0.2, -0.3);
    this.scene.add(fillLight);

    const grid = new THREE.GridHelper(0.35, 14, 0x2a3446, 0x1a2230);
    grid.position.y = -0.105;
    this.scene.add(grid);

    // FEM座標系 (Zが引張軸) → Three.js座標系 (Yが上方向)
    this.specimenGroup = new THREE.Group();
    this.specimenGroup.rotation.x = -Math.PI / 2;
    this.scene.add(this.specimenGroup);

    this.surfaceMesh = null;
    this.wireframeLines = null;
    this.bottomGripMesh = null;
    this.topGripMesh = null;

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);

    this._animate = this._animate.bind(this);
    this._rafId = requestAnimationFrame(this._animate);
  }

  setSpecimenGeometry({ positions, colors, triangleIndices, edgeIndices, grip }) {
    for (const obj of [this.surfaceMesh, this.wireframeLines, this.bottomGripMesh, this.topGripMesh]) {
      if (obj) {
        this.specimenGroup.remove(obj);
        obj.geometry.dispose();
        obj.material.dispose();
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geom.setIndex(new THREE.BufferAttribute(triangleIndices, 1));
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.18,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.surfaceMesh = new THREE.Mesh(geom, mat);
    this.specimenGroup.add(this.surfaceMesh);

    const edgeGeom = new THREE.BufferGeometry();
    edgeGeom.setAttribute('position', geom.getAttribute('position'));
    edgeGeom.setIndex(new THREE.BufferAttribute(edgeIndices, 1));
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0x0b0f17,
      transparent: true,
      opacity: 0.45,
    });
    this.wireframeLines = new THREE.LineSegments(edgeGeom, edgeMat);
    this.wireframeLines.visible = this.showWireframe;
    this.specimenGroup.add(this.wireframeLines);

    // 試験片形状に応じた万能試験機つかみ具（平板用角型チャック / 丸棒用円筒チャック）
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x3b4454,
      roughness: 0.55,
      metalness: 0.65,
      transparent: true,
      opacity: 0.55,
    });

    let gripGeom;
    if (grip.isRound) {
      const r = (grip.gripDiameter || 0.016) * 0.72;
      gripGeom = new THREE.CylinderGeometry(r, r, grip.gripLength * 0.9, 28);
      gripGeom.rotateX(Math.PI / 2);
    } else {
      gripGeom = new THREE.BoxGeometry(grip.gripWidth * 1.45, grip.thickness * 2.8, grip.gripLength * 0.9);
    }

    this.bottomGripMesh = new THREE.Mesh(gripGeom, gripMat);
    this.bottomGripMesh.position.set(0, 0, -grip.totalLength * 0.5 + grip.gripLength * 0.45);
    this.specimenGroup.add(this.bottomGripMesh);

    this.topGripMesh = new THREE.Mesh(gripGeom.clone(), gripMat.clone());
    this.topGripMesh.position.set(0, 0, grip.topGripZ);
    this.specimenGroup.add(this.topGripMesh);
  }

  updateRenderData({ positions, colors, triangleIndices, edgeIndices, topGripZ }) {
    if (!this.surfaceMesh) return;

    if (triangleIndices && edgeIndices) {
      this.surfaceMesh.geometry.setIndex(new THREE.BufferAttribute(triangleIndices, 1));
      this.wireframeLines.geometry.setIndex(new THREE.BufferAttribute(edgeIndices, 1));
    }

    if (positions) {
      const posAttr = this.surfaceMesh.geometry.getAttribute('position');
      posAttr.array.set(positions);
      posAttr.needsUpdate = true;
      this.surfaceMesh.geometry.computeVertexNormals();
    }

    if (colors) {
      const colAttr = this.surfaceMesh.geometry.getAttribute('color');
      colAttr.array.set(colors);
      colAttr.needsUpdate = true;
    }

    if (this.topGripMesh && topGripZ !== undefined) {
      this.topGripMesh.position.z = topGripZ;
    }
  }

  setWireframeVisible(visible) {
    this.showWireframe = visible;
    if (this.wireframeLines) this.wireframeLines.visible = visible;
  }

  resetCamera() {
    this.camera.position.set(0.18, 0.04, 0.24);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate() {
    this._rafId = requestAnimationFrame(this._animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
