// Reference solution (dry runs): bar chart with canvas-texture month labels.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const data = [['Jan', 12], ['Feb', 30], ['Mar', 22], ['Apr', 45], ['May', 18], ['Jun', 38]];
const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
renderer.shadowMap.enabled = true;
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#f0f0f4');
const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 100);
camera.position.set(0, 4.5, 9.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.8, 0); controls.update();
scene.add(new THREE.HemisphereLight('#ffffff', '#888888', 1.2));
const sun = new THREE.DirectionalLight('#ffffff', 2); sun.position.set(4, 8, 5); sun.castShadow = true; scene.add(sun);
const base = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 2), new THREE.MeshStandardMaterial({ color: '#e8e8ec' }));
base.position.y = 0.1; base.receiveShadow = true; scene.add(base);
data.forEach(([month, value], i) => {
  const h = value / 10, x = (i - 2.5) * 1.25;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.8, h, 0.8), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.55 + i * 0.06, 0.6, 0.5) }));
  bar.position.set(x, 0.2 + h / 2, 0); bar.castShadow = true; scene.add(bar);
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#222'; ctx.font = 'bold 80px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(month, 128, 95);
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  label.position.set(x, 0.21, 1.4); label.rotation.x = -Math.PI / 2 + 0.3; scene.add(label);
});
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
