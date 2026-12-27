import * as THREE from 'three';
import type { CameraMode, TimeMode, VehicleId, WeatherMode, WorldManifest } from './types/world';
import { ChunkStreamer } from './world/ChunkStreamer';
import { VehiclePhysics } from './physics/VehiclePhysics';
import { buildVehicleRig, type BuiltVehicle } from './vehicles/VehicleBuilder';
import { EngineAudio } from './audio/EngineAudio';
import { HudController } from './ui/HudController';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app')!;
  const res = await fetch('./world/hizyaz_sabeen/world_manifest.json');
  const manifest = (await res.json()) as WorldManifest;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x93c5fd);
  scene.fog = new THREE.FogExp2(0xbfdbfe, 0.0022);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 650);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight(0xf8fafc, 0x78716c, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfffbeb, 1.15);
  sun.position.set(60, 120, 45);
  sun.castShadow = true;
  scene.add(sun);

  // Ground highland plane under chunks
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(30000, 30000),
    new THREE.MeshStandardMaterial({ color: 0xc2b296, roughness: 0.96 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2.2;
  scene.add(ground);

  const streamer = new ChunkStreamer(scene, manifest);
  await streamer.updateAround(0, 0, 2);

  const physics = new VehiclePhysics();
  await physics.init();
  const startY = streamer.getGroundHeightAt(4.8, -8.0);
  physics.teleport(4.8, startY, -8.0, 0);

  let currentVehicleId: VehicleId = 'shas_2026';
  let currentColor = '#f8fafc';
  let vehicleRig: BuiltVehicle = await buildVehicleRig(currentVehicleId, currentColor);
  scene.add(vehicleRig.root);

  const audio = new EngineAudio();
  let driving = false;
  let elapsedSec = 0;
  let cameraMode: CameraMode = 'chase';
  let lastStreamX = 0;
  let lastStreamZ = 0;
  let orbitAngle = 0.65;

  const applyEnvironment = (time: TimeMode, weather: WeatherMode) => {
    streamer.setWeather(weather);
    physics.setWeather(weather);
    const fogDensity = weather === 'fog' ? 0.0085 : weather === 'rain' ? 0.0045 : 0.0022;
    if (time === 'night') {
      scene.background = new THREE.Color(0x0f172a);
      scene.fog = new THREE.FogExp2(0x0f172a, fogDensity);
      sun.intensity = 0.25;
      hemi.intensity = 0.35;
    } else if (time === 'sunset') {
      scene.background = new THREE.Color(0xf59e0b);
      scene.fog = new THREE.FogExp2(0xfdba74, fogDensity);
      sun.intensity = 0.85;
      hemi.intensity = 0.65;
    } else {
      scene.background = new THREE.Color(weather === 'rain' ? 0x64748b : 0x93c5fd);
      scene.fog = new THREE.FogExp2(weather === 'rain' ? 0x64748b : 0xbfdbfe, fogDensity);
      sun.intensity = weather === 'rain' ? 0.6 : 1.15;
      hemi.intensity = 0.95;
    }
  };

  let curTime: TimeMode = 'day';
  let curWeather: WeatherMode = 'partly_cloudy';

  const swapVehicle = async () => {
    scene.remove(vehicleRig.root);
    vehicleRig = await buildVehicleRig(currentVehicleId, currentColor);
    scene.add(vehicleRig.root);
    physics.setVehicle(currentVehicleId);
  };

  const hud = new HudController({
    onStartDrive: () => {
      driving = true;
      audio.unlock();
    },
    onVehicleChange: (v) => {
      currentVehicleId = v;
      void swapVehicle();
    },
    onColorChange: (hex) => {
      currentColor = hex;
      void swapVehicle();
    },
    onTimeChange: (t) => {
      curTime = t;
      applyEnvironment(curTime, curWeather);
    },
    onWeatherChange: (w) => {
      curWeather = w;
      applyEnvironment(curTime, curWeather);
    },
    onCycleCamera: () => {
      cameraMode = cameraMode === 'chase' ? 'hood' : cameraMode === 'hood' ? 'far' : 'chase';
      return cameraMode;
    },
    onToggleMute: () => audio.toggleMute(),
    onRespawnCheckpoint: () => {
      const y = streamer.getGroundHeightAt(4.8, -8.0);
      physics.teleport(4.8, y, -8.0, 0);
    },
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  let prevMs = performance.now();
  const loop = (nowMs: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (nowMs - prevMs) / 1000);
    prevMs = nowMs;

    const input = driving ? hud.sampleInput() : { throttle: 0, brake: 0, steer: 0, handbrake: true };
    const groundY = streamer.getGroundHeightAt(vehicleRig.root.position.x, vehicleRig.root.position.z);
    const tel = physics.step(dt, input, groundY);

    vehicleRig.root.position.set(tel.x, tel.y - 0.52, tel.z);
    vehicleRig.root.rotation.order = 'YXZ';
    vehicleRig.root.rotation.set(tel.pitch, tel.yaw, tel.roll);

    for (const fw of vehicleRig.frontWheels) {
      fw.rotation.y = tel.steerAngle;
      fw.children.forEach((c) => { c.rotation.x = tel.wheelSpin; });
    }
    for (const rw of vehicleRig.rearWheels) {
      rw.children.forEach((c) => { c.rotation.x = tel.wheelSpin; });
    }

    if (driving) {
      elapsedSec += dt;
      audio.update(tel.rpmNorm);
      hud.updateTelemetry(tel, elapsedSec, manifest);

      if (Math.hypot(tel.x - lastStreamX, tel.z - lastStreamZ) > 65) {
        lastStreamX = tel.x;
        lastStreamZ = tel.z;
        void streamer.updateAround(tel.x, tel.z, 2);
      }

      const backDist = cameraMode === 'hood' ? 0.6 : cameraMode === 'far' ? 11.5 : 7.6;
      const camH = cameraMode === 'hood' ? 1.95 : cameraMode === 'far' ? 5.2 : 3.4;
      const desired = new THREE.Vector3(
        tel.x + Math.sin(tel.yaw) * backDist,
        tel.y + camH,
        tel.z + Math.cos(tel.yaw) * backDist
      );
      camera.position.lerp(desired, Math.min(1, dt * 8));
      camera.lookAt(tel.x - Math.sin(tel.yaw) * 14, tel.y + 1.2, tel.z - Math.cos(tel.yaw) * 14);
    } else {
      orbitAngle += dt * 0.25;
      camera.position.set(tel.x + Math.sin(orbitAngle) * 7.2, tel.y + 2.6, tel.z + Math.cos(orbitAngle) * 7.2);
      camera.lookAt(tel.x, tel.y + 1.0, tel.z);
    }

    renderer.render(scene, camera);
  };

  requestAnimationFrame(loop);
}

bootstrap().catch(console.error);
