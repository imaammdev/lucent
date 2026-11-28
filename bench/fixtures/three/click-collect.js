// Reference solution (dry runs): click-to-collect coins with a raycaster.
import * as THREE from 'three';

const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#9ccbf0');
const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 100);
camera.position.set(0, 5, 9); camera.lookAt(0, 1, 0);
scene.add(new THREE.HemisphereLight('#ffffff', '#3a5a20', 1.5));
const sun = new THREE.DirectionalLight('#ffffff', 2.5); sun.position.set(3, 6, 4); scene.add(sun);
const grass = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: '#5f7f34' }));
grass.rotation.x = -Math.PI / 2; scene.add(grass);
const hud = Object.assign(document.createElement('div'), { textContent: 'Score: 0' });
Object.assign(hud.style, { position: 'fixed', top: '16px', left: '16px', color: '#fff', font: '600 22px system-ui' });
document.body.append(hud);
const gold = new THREE.MeshStandardMaterial({ color: '#ffcc33', metalness: 1, roughness: 0.25 });
const coins = [];
for (let i = 0; i < 10; i++) {
  const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.08, 48), gold);
  const a = (i / 10) * Math.PI * 2;
  coin.userData.base = [Math.cos(a) * 3.5, Math.sin(a) * 3.5];
  scene.add(coin); coins.push(coin);
}
let score = 0;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
renderer.domElement.addEventListener('click', (e) => {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(coins.filter((c) => c.visible))[0];
  if (!hit) return;
  hit.object.visible = false;
  hud.textContent = ++score === 10 ? 'Score: 10. You win!' : `Score: ${score}`;
});
renderer.setAnimationLoop((ms) => {
  const t = ms / 1000;
  coins.forEach((c, i) => { c.position.set(c.userData.base[0], 1 + Math.sin(t * 2 + i) * 0.2, c.userData.base[1]); c.rotation.set(Math.PI / 2, 0, t * 2); });
  renderer.render(scene, camera);
});
