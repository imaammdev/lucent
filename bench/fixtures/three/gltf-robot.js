// Reference solution (dry runs): load the bench robot, turntable, Wave clip.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#303036');
const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 100);
camera.position.set(0, 1.6, 4.2); camera.lookAt(0, 0.9, 0);
scene.add(new THREE.HemisphereLight('#ffffff', '#444444', 1.5));
const key = new THREE.DirectionalLight('#ffffff', 2.5); key.position.set(2, 4, 3); scene.add(key);
const turntable = new THREE.Group(); scene.add(turntable);
const disc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1, 64), new THREE.MeshStandardMaterial({ color: '#cccccc', metalness: 1, roughness: 0.4 }));
disc.position.y = 0.05; turntable.add(disc);
let mixer = null;
new GLTFLoader().load('/assets/robot.glb', (gltf) => {
  gltf.scene.position.y = 0.1; turntable.add(gltf.scene);
  mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Wave')).play();
});
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  turntable.rotation.y += dt * 0.5;
  mixer?.update(dt);
  renderer.render(scene, camera);
});
