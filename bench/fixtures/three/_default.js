// Reference scene for dry runs (--mock): a minimal three.js scene.
import * as THREE from 'three';

const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#202024');
const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 100);
camera.position.set(3.2, 2.2, 4.4);
camera.lookAt(0, 0.5, 0);
scene.add(new THREE.HemisphereLight('#ffffff', '#444444', 1.5));
const sun = new THREE.DirectionalLight('#ffffff', 2); sun.position.set(3, 5, 2); scene.add(sun);
const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#ff2e88' }));
cube.position.y = 0.5; scene.add(cube);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: '#888' }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);
renderer.setAnimationLoop((t) => { cube.rotation.y = t * 0.0004; renderer.render(scene, camera); });
