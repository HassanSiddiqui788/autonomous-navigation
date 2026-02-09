import './style.css'

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

let camera, scene, renderer;
let controls, water, sun;
let loader = new GLTFLoader();

let boat; // ship instance
let trashes = [];
const TRASH_COUNT = 5;

// UI Elements
let radarCanvas, radarCtx;
let radarRangeInput, radarRangeValDiv, speedDisplayDiv, headingDisplayDiv;
let collisionAlertDiv, collisionDistDiv;
let radarAlertDiv, targetMarkerDiv, targetDistDiv; // Legacy or unused? keeping for safety if referenced

// Radar Logic Variables
let RADAR_RANGE = 500;
let sweepAngle = 0;

let shipModel = null;

function random(min, max) { return Math.random() * (max - min) + min; }

// ---------------------- SHIP ----------------------
class Ship {
  constructor(modelPath) {
    this.velocity = 0;
    this.acceleration = 0;
    this.turnSpeed = 0;
    this.isBraking = false;
    this.maxSpeed = 3.0;
    this.maxReverse = -1.5;

    this.group = new THREE.Group();
    this.group.position.set(0, 0, 0);
    scene.add(this.group);

    loader.load(modelPath, (gltf) => {
      this.mesh = gltf.scene;
      this.mesh.scale.set(8, 8, 8);

      const box = new THREE.Box3().setFromObject(this.mesh);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      this.mesh.position.sub(center);
      this.mesh.position.y += size.y / 2;
      this.mesh.rotation.set(0, -Math.PI / 2, 0);

      this.group.add(this.mesh);
    }, undefined, (err) => console.error(err));
  }

  update() {
    if (!this.group || !this.mesh) return;

    this.group.rotation.x = 0;
    this.group.rotation.z = 0;

    if (this.isBraking) {
      this.velocity *= 0.9;
      if (Math.abs(this.velocity) < 0.01) this.velocity = 0;
    } else {
      this.velocity += this.acceleration;
    }

    this.velocity = Math.max(Math.min(this.velocity, this.maxSpeed), this.maxReverse);

    if (this.acceleration === 0 && !this.isBraking) {
      this.velocity *= 0.98;
    }

    this.group.rotation.y += this.turnSpeed;
    this.group.translateZ(this.velocity);
  }
}

// ---------------------- OBSTACLES (ICEBERGS) ----------------------
class Iceberg {
  constructor() {
    const radius = random(10, 20);
    const height = random(20, 50);
    const geometry = new THREE.ConeGeometry(radius, height, 5, 1);
    const material = new THREE.MeshStandardMaterial({
      color: 0xaaddff,
      roughness: 0.1,
      metalness: 0.1,
      flatShading: true
    });

    this.mesh = new THREE.Mesh(geometry, material);

    const angle = Math.random() * Math.PI * 2;
    // Specific distance as requested: 100m to 200m
    const dist = random(100, 200);
    this.mesh.position.set(Math.cos(angle) * dist, height / 3, Math.sin(angle) * dist);

    // Store radius for collision detection
    this.radius = radius;
    this.mesh.rotation.y = Math.random() * Math.PI;
    this.mesh.scale.set(random(1, 1.5), random(1, 1.5), random(1, 1.5));

    scene.add(this.mesh);
  }
}

async function createObstacles() {
  return new Iceberg();
}

// ---------------------- INIT ----------------------
async function init() {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);

  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 1, 20000);
  camera.position.set(0, 20, 50);

  const ambient = new THREE.AmbientLight(0xffffff, 0.3);
  scene.add(ambient);

  // Water
  const waterGeometry = new THREE.PlaneGeometry(10000, 10000);
  water = new Water(
    waterGeometry,
    {
      textureWidth: 512,
      textureHeight: 512,
      waterNormals: new THREE.TextureLoader().load('assets/waternormals.jpg', (texture) => {
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      }),
      sunDirection: new THREE.Vector3(),
      sunColor: new THREE.Color(0xeeeeee),
      waterColor: 0x001e0f,
      distortionScale: 3.7,
      fog: scene.fog !== undefined
    }
  );
  water.rotation.x = - Math.PI / 2;
  scene.add(water);

  // Sky
  const sky = new Sky();
  sky.scale.setScalar(10000);
  scene.add(sky);

  const skyUniforms = sky.material.uniforms;
  skyUniforms['turbidity'].value = 5;
  skyUniforms['rayleigh'].value = 1;
  skyUniforms['mieCoefficient'].value = 0.005;
  skyUniforms['mieDirectionalG'].value = 0.8;

  sun = new THREE.Vector3();
  const parameters = { elevation: 10, azimuth: 180 };
  const pmremGenerator = new THREE.PMREMGenerator(renderer);

  function updateSun() {
    const phi = THREE.MathUtils.degToRad(90 - parameters.elevation);
    const theta = THREE.MathUtils.degToRad(parameters.azimuth);
    sun.setFromSphericalCoords(1, phi, theta);
    sky.material.uniforms['sunPosition'].value.copy(sun);
    water.material.uniforms['sunDirection'].value.copy(sun).normalize();
    scene.environment = pmremGenerator.fromScene(sky).texture;
  }
  updateSun();

  controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.set(0, 0, 0);
  controls.minDistance = 30;
  controls.maxDistance = 200;
  controls.update();

  // Create ship
  boat = new Ship("assets/boat/scene.gltf");

  // Create Obstacles (Icebergs)
  for (let i = 0; i < TRASH_COUNT; i++) {
    const obstacle = await createObstacles();
    trashes.push(obstacle);
  }

  window.addEventListener('resize', onWindowResize);

  // Keyboard Controls
  window.addEventListener('keydown', (e) => {
    if (!boat) return;
    if (e.code === 'Space') boat.isBraking = true;
    if (e.key === "ArrowUp") boat.acceleration = 0.05;
    if (e.key === "ArrowDown") boat.acceleration = -0.05;
    if (e.key === "ArrowRight") boat.turnSpeed = -0.04;
    if (e.key === "ArrowLeft") boat.turnSpeed = 0.04;
  });

  window.addEventListener('keyup', (e) => {
    if (!boat) return;
    if (e.code === 'Space') boat.isBraking = false;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") boat.acceleration = 0;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") boat.turnSpeed = 0;
  });

  // UI INIT
  radarCanvas = document.getElementById('radar-canvas');
  if (radarCanvas) {
    radarCtx = radarCanvas.getContext('2d');
    radarCanvas.width = 800;
    radarCanvas.height = 800;
  }

  // Collision UI
  collisionAlertDiv = document.getElementById('collision-alert');
  collisionDistDiv = document.getElementById('collision-dist');
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function drawRadar() {
  if (!radarCtx || !radarCanvas || !boat || !boat.group) return;

  // CLEAR
  const w = radarCanvas.width;
  const h = radarCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = w / 2 - 20; // Padding

  radarCtx.clearRect(0, 0, w, h);

  // 1. Draw Background Grid / Rings
  radarCtx.lineWidth = 2;
  radarCtx.strokeStyle = 'rgba(64, 224, 208, 0.3)'; // Turquoise low opacity

  // Concentric Rings
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    const r = (radius / steps) * i;
    radarCtx.beginPath();
    radarCtx.arc(cx, cy, r, 0, Math.PI * 2);
    radarCtx.stroke();

    // Text Label (e.g. 100m)
    radarCtx.fillStyle = 'rgba(64, 224, 208, 0.6)';
    radarCtx.font = '12px Courier New';
    radarCtx.fillText(Math.round((RADAR_RANGE / steps) * i) + "m", cx + 5, cy - r + 15);
  }

  // Crosshairs
  radarCtx.beginPath();
  radarCtx.moveTo(cx, 0); radarCtx.lineTo(cx, h);
  radarCtx.moveTo(0, cy); radarCtx.lineTo(w, cy);
  radarCtx.stroke();

  // 2. Draw Multi-Color Sweep Zones
  sweepAngle = (Date.now() / 2000) % (Math.PI * 2);
  radarCtx.save();
  radarCtx.translate(cx, cy);
  radarCtx.rotate(sweepAngle);

  // Radial Gradient for Sweep (Green -> Yellow -> Orange)
  const gradient = radarCtx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, 'rgba(0, 255, 0, 0.4)');     // Center Green
  gradient.addColorStop(0.5, 'rgba(255, 255, 0, 0.3)'); // Mid Yellow
  gradient.addColorStop(1, 'rgba(255, 165, 0, 0.2)');   // Outer Orange

  radarCtx.beginPath();
  radarCtx.moveTo(0, 0);
  radarCtx.arc(0, 0, radius, 0, 0.5); // 0.5 radian sweep width
  radarCtx.lineTo(0, 0);
  radarCtx.fillStyle = gradient;
  radarCtx.fill();

  // Bright leading edge
  radarCtx.beginPath();
  radarCtx.moveTo(0, 0);
  radarCtx.lineTo(radius, 0);
  radarCtx.lineWidth = 2;
  radarCtx.strokeStyle = '#ccff00';
  radarCtx.stroke();

  radarCtx.restore();

  // 3. Draw Objects (Icebergs)
  const shipPos = boat.group.position;

  trashes.forEach(obj => {
    if (!obj.mesh) return;

    const dx = obj.mesh.position.x - shipPos.x;
    const dz = obj.mesh.position.z - shipPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < RADAR_RANGE) {
      // Map to Canvas
      const r = (dist / RADAR_RANGE) * radius;
      const angle = Math.atan2(dz, dx);

      const canvasX = cx + r * Math.cos(angle);
      const canvasY = cy + r * Math.sin(angle);

      // Draw Icon: Orange Square for Obstacles
      radarCtx.fillStyle = '#ffcc00';
      const s = 5;
      radarCtx.fillRect(canvasX - s, canvasY - s, s * 2, s * 2);

      // Label
      radarCtx.fillStyle = '#aaddff';
      radarCtx.font = '10px Arial';
      radarCtx.fillText('OBS', canvasX + 8, canvasY);
    }
  });

  // 4. Draw Player Ship (Center)
  radarCtx.fillStyle = '#00ff00';
  radarCtx.beginPath();
  radarCtx.arc(cx, cy, 6, 0, Math.PI * 2);
  radarCtx.fill();

  // Heading Line (Green)
  radarCtx.strokeStyle = '#00ff00';
  radarCtx.beginPath();
  radarCtx.moveTo(cx, cy);
  radarCtx.lineTo(cx + 40 * Math.sin(boat.group.rotation.y), cy + 40 * Math.cos(boat.group.rotation.y));
  radarCtx.stroke();
}

function animate() {
  requestAnimationFrame(animate);

  if (boat) {
    boat.update();
  }

  // CHECK COLLISION
  let alertState = 'SAFE';
  // SAFE, AHEAD, ALERT, HIT
  let minDistance = 9999;

  if (boat && boat.group) {
    const shipPos = boat.group.position;
    for (let t of trashes) {
      if (!t.mesh) continue;
      const dx = t.mesh.position.x - shipPos.x;
      const dz = t.mesh.position.z - shipPos.z;
      // Distance to surface (Center dist - Radius)
      // Assuming ship radius ~4m
      const centerDist = Math.sqrt(dx * dx + dz * dz);
      const surfaceDist = centerDist - (t.radius || 15) - 4;

      if (surfaceDist < minDistance) minDistance = surfaceDist;
    }

    // Determine state based on closest object surface distance
    // Using 0 or slightly negative for HIT to ensure it triggers on contact
    if (minDistance < 2) {
      alertState = 'HIT';
    } else if (minDistance < 20) {
      alertState = 'AHEAD';
    } else if (minDistance >= 20 && minDistance <= 50) {
      alertState = 'ALERT';
    }
  }

  // UPDATE UI ALERTS
  if (collisionAlertDiv) {
    const textBox = collisionAlertDiv.querySelector('.alert-text');
    const alertBox = collisionAlertDiv.querySelector('.alert-box');
    const distBox = document.getElementById('collision-dist');

    if (alertState !== 'SAFE') {
      collisionAlertDiv.style.display = 'block';
      if (distBox) distBox.innerText = `DISTANCE: ${minDistance.toFixed(1)}m`;

      if (alertState === 'AHEAD') {
        if (textBox) textBox.innerText = "COLLISION AHEAD";
        if (alertBox) {
          alertBox.style.borderColor = 'red'; // Red for Ahead (Closer/Critical)
          alertBox.style.boxShadow = '0 0 50px red';
        }
        if (distBox) distBox.style.color = 'yellow';
      } else if (alertState === 'ALERT') {
        if (textBox) textBox.innerText = "COLLISION ALERT";
        if (alertBox) {
          alertBox.style.borderColor = 'red';
          alertBox.style.boxShadow = '0 0 50px red';
        }
        if (distBox) distBox.style.color = 'orange';
      } else if (alertState === 'HIT') {
        if (textBox) textBox.innerText = "COLLISION HIT";
        if (alertBox) {
          alertBox.style.borderColor = 'white';
          alertBox.style.boxShadow = '0 0 50px white';
        }
        if (distBox) distBox.style.color = 'white';
      }

    } else {
      collisionAlertDiv.style.display = 'none';
    }
  }

  // UPDATE TELEMETRY UI - Removed as elements are gone
  // Speed and Heading no longer displayed on screen


  drawRadar();
  water.material.uniforms['time'].value += 1.0 / 30.0;
  renderer.render(scene, camera);
}

init().then(animate).catch(err => console.error(err));
