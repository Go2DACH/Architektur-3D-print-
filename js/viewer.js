// Three.js viewport: shows the original model, the resulting coloured parts,
// the cut planes, and supports an "exploded" view along the up-axis.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const PALETTE = [
  0x4cc2ff, 0x57d38c, 0xffb454, 0xff7b9c, 0xb18cff,
  0x7ee0d0, 0xf2c94c, 0xff9f6e, 0x9ad1ff, 0xc6e36b,
];

export class Viewer {
  constructor(wrap) {
    this.wrap = wrap;
    this.upAxis = 2;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c1116);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e6);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    wrap.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 3);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x88aaff, 0.6);
    fill.position.set(-2, -1, -1);
    this.scene.add(fill);

    this.grid = new THREE.GridHelper(10, 20, 0x33424f, 0x1f2a33);
    this.scene.add(this.grid);

    this.originalGroup = new THREE.Group();
    this.partsGroup = new THREE.Group();
    this.planesGroup = new THREE.Group();
    this.scene.add(this.originalGroup, this.partsGroup, this.planesGroup);

    this._parts = []; // { mesh, baseCenterUp }
    this.modelHeight = 1;
    this.modelMinUp = 0;

    this._resize();
    window.addEventListener('resize', () => this._resize());
    this._animate();
  }

  _resize() {
    const w = this.wrap.clientWidth || 1;
    const h = this.wrap.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  _geometryFrom(tris) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(tris.slice(), 3));
    geo.computeVertexNormals();
    return geo;
  }

  setOriginal(tris, upAxis) {
    this.upAxis = upAxis;
    this.originalGroup.clear();
    const mesh = new THREE.Mesh(
      this._geometryFrom(tris),
      new THREE.MeshStandardMaterial({
        color: 0x9fb3c8, metalness: 0.1, roughness: 0.85,
        transparent: true, opacity: 0.9,
      })
    );
    this.originalGroup.add(mesh);
    this._frame(mesh.geometry);
  }

  setParts(parts, upAxis) {
    this.upAxis = upAxis;
    this.partsGroup.clear();
    this._parts = [];
    parts.forEach((part, i) => {
      const geo = this._geometryFrom(part.tris);
      geo.computeBoundingBox();
      const center = new THREE.Vector3();
      geo.boundingBox.getCenter(center);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: part.color ?? PALETTE[i % PALETTE.length],
          metalness: 0.1, roughness: 0.8,
        })
      );
      this.partsGroup.add(mesh);
      this._parts.push({ mesh, baseUp: center.getComponent(upAxis) });
    });
  }

  setCutPlanes(cuts, bbox, upAxis) {
    this.planesGroup.clear();
    const horiz = [0, 1, 2].filter((a) => a !== upAxis);
    const w = (bbox.max[horiz[0]] - bbox.min[horiz[0]]) * 1.05;
    const d = (bbox.max[horiz[1]] - bbox.min[horiz[1]]) * 1.05;
    const cx = (bbox.max[horiz[0]] + bbox.min[horiz[0]]) / 2;
    const cy = (bbox.max[horiz[1]] + bbox.min[horiz[1]]) / 2;
    for (const c of cuts) {
      const geo = new THREE.PlaneGeometry(w, d);
      const mat = new THREE.MeshBasicMaterial({
        color: c.roof ? 0xffb454 : 0x4cc2ff,
        transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false,
      });
      const plane = new THREE.Mesh(geo, mat);
      // PlaneGeometry lies in XY; orient its normal along the up-axis.
      if (upAxis === 0) plane.rotation.y = Math.PI / 2;
      else if (upAxis === 1) plane.rotation.x = Math.PI / 2;
      const pos = [0, 0, 0];
      pos[horiz[0]] = cx;
      pos[horiz[1]] = cy;
      pos[upAxis] = c.value;
      plane.position.set(pos[0], pos[1], pos[2]);
      this.planesGroup.add(plane);
    }
  }

  setExplode(amount) {
    const spread = this.modelHeight * 1.2 * amount;
    this._parts.forEach((p, i) => {
      const offset = (i - (this._parts.length - 1) / 2) * spread / Math.max(1, this._parts.length);
      const pos = [0, 0, 0];
      pos[this.upAxis] = offset;
      p.mesh.position.set(pos[0], pos[1], pos[2]);
    });
  }

  showOriginal(on) { this.originalGroup.visible = on; }
  showParts(on) { this.partsGroup.visible = on; }
  showPlanes(on) { this.planesGroup.visible = on; }

  _frame(geometry) {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    this.modelHeight = size.getComponent(this.upAxis) || 1;
    this.modelMinUp = box.min.getComponent(this.upAxis);

    const radius = size.length() / 2 || 1;
    this.controls.target.copy(center);
    const dir = new THREE.Vector3(1, 0.6, 1).normalize();
    this.camera.position.copy(center).addScaledVector(dir, radius * 2.6);
    this.camera.near = radius / 100;
    this.camera.far = radius * 100;
    this.camera.updateProjectionMatrix();

    // Place grid just under the model.
    this.grid.scale.setScalar(Math.max(size.x, size.z) / 10 || 1);
    this.grid.position.set(center.x, box.min.y, center.z);
    this.resetView = () => {
      this.controls.target.copy(center);
      this.camera.position.copy(center).addScaledVector(dir, radius * 2.6);
    };
  }
}
