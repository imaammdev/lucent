// Reference solution (dry runs): a wall mirror (Reflector) and a spinning sculpture.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const el = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(el.clientWidth, el.clientHeight);
el.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#202024');
const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 100);
camera.position.set(2.5, 1.8, 4); camera.lookAt(0, 1.1, -1);
scene.add(new THREE.HemisphereLight('#ffffff', '#444444', 1.5));
const key = new THREE.DirectionalLight('#ffffff', 2); key.position.set(2, 4, 3); scene.add(key);
const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 0.1), new THREE.MeshStandardMaterial({ color: '#d9d4cc' }));
wall.position.set(0, 1.5, -2.1); scene.add(wall);
const mirror = new Reflector(new THREE.PlaneGeometry(2, 2.4), { textureWidth: 1024, textureHeight: 1024, color: 0xcccccc });
mirror.position.set(0, 1.4, -1.98); scene.add(mirror);
const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.4, 0.13, 128, 24), new THREE.MeshStandardMaterial({ color: '#ff3399' }));
knot.position.set(0, 1, 0); scene.add(knot);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshStandardMaterial({ color: '#777' }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);
renderer.setAnimationLoop((ms) => { knot.rotation.y = ms / 1000; renderer.render(scene, camera); });
