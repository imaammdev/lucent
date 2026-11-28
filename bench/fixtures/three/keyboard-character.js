// Reference solution (dry runs): move a character with the keyboard; the camera follows.
import * as THREE from 'three';

const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#9ccbf0');
const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 200);
scene.add(new THREE.HemisphereLight('#ffffff', '#3a5a20', 1.5));
const sun = new THREE.DirectionalLight('#ffffff', 2); sun.position.set(3, 6, 4); scene.add(sun);
const grass = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: '#5f7f34' }));
grass.rotation.x = -Math.PI / 2; scene.add(grass);
const hero = new THREE.Group(); scene.add(hero);
const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1, 24), new THREE.MeshStandardMaterial({ color: '#2a7fff' }));
body.position.y = 0.5; hero.add(body);
const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 24, 16), new THREE.MeshStandardMaterial({ color: '#ffd2a8' }));
head.position.y = 1.25; hero.add(head);
for (const [x, z] of [[2, -3], [-3, -5], [4, 2], [-2, 3]]) {
  const rock = new THREE.Mesh(new THREE.BoxGeometry(1, 0.6, 0.6), new THREE.MeshStandardMaterial({ color: '#8a8a80' }));
  rock.position.set(x, 0.3, z); scene.add(rock);
}
const keys = new Set();
addEventListener('keydown', (e) => keys.add(e.code));
addEventListener('keyup', (e) => keys.delete(e.code));
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const v = 3 * clock.getDelta();
  if (keys.has('ArrowUp') || keys.has('KeyW')) hero.position.z -= v;
  if (keys.has('ArrowDown') || keys.has('KeyS')) hero.position.z += v;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) hero.position.x -= v;
  if (keys.has('ArrowRight') || keys.has('KeyD')) hero.position.x += v;
  camera.position.set(hero.position.x, 3.5, hero.position.z + 6);
  camera.lookAt(hero.position.x, 0.8, hero.position.z);
  renderer.render(scene, camera);
});
