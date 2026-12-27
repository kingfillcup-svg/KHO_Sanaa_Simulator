import * as THREE from 'three';
import type { CameraMode, TimeMode, VehicleId, WeatherMode, WorldManifest } from './types/world';
import { ChunkStreamer } from './world/ChunkStreamer';
import { VehiclePhysics } from './physics/VehiclePhysics';
import { buildVehicleRig, type BuiltVehicle } from './vehicles/VehicleBuilder';
import { EngineAudio } from './audio/EngineAudio';
import { HudController } from './ui/HudController';

function createSkyEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(50, 16, 12);
  const skyMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const groundDisk = new THREE.Mesh(
    new THREE.CircleGeometry(48, 16),
    new THREE.MeshBasicMaterial({ color: 0xc2b296, side: THREE.DoubleSide })
  );
  groundDisk.rotation.x = -Math.PI / 2;
  groundDisk.position.y = -2;
  envScene.add(groundDisk);

  const sunOrb = new THREE.Mesh(
    new THREE.SphereGeometry(4, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xfffbeb })
  );
  sunOrb.position.set(18, 28, 14);
  envScene.add(sunOrb);

  const rt = pmrem.fromScene(envScene, 0.04);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app')!;
  const impactFlash = document.getElementById('impact-flash');
  const res = await fetch('./world/hizyaz_sabeen/world_manifest.json');
  const manifest = (await res.json()) as WorldManifest;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x93c5fd);
  scene.fog = new THREE.FogExp2(0xbfdbfe, 0.0020);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 700);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.0));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // PMREM Sky Reflections for clearcoat paint, glass & chrome
  scene.environment = createSkyEnvironment(renderer);

  const hemi = new THREE.HemisphereLight(0xf8fafc, 0x857562, 0.95);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfffbeb, 1.35);
  sun.position.set(60, 120, 45);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 260;
  const d = 55;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  scene.add(sun);
  scene.add(sun.target);

  // Dynamic highland ground plane that follows DEM elevation every frame (NEVER swallows road!)
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    new THREE.MeshStandardMaterial({ color: 0xc2b296, roughness: 0.96 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -3.2;
  ground.receiveShadow = true;
  scene.add(ground);

  const streamer = new ChunkStreamer(scene, manifest);
  await streamer.updateAround(0, 0, 2);

  const physics = new VehiclePhysics();
  await physics.init();
  const spawn = streamer.getInitialSpawnPose();
  physics.teleport(spawn.x, spawn.y, spawn.z, spawn.yaw);

  let currentVehicleId: VehicleId = 'shas_2026';
  let currentColor = '#f8fafc';
  let vehicleRig: BuiltVehicle = await buildVehicleRig(currentVehicleId, currentColor);
  scene.add(vehicleRig.root);

  const audio = new EngineAudio();
  let driving = false;
  let elapsedSec = 0;
  let cameraMode: CameraMode = 'chase';
  let lastStreamX = spawn.x;
  let lastStreamZ = spawn.z;
  let orbitAngle = spawn.yaw + 0.65;
  let shakeTimer = 0;

  const applyEnvironment = (time: TimeMode, weather: WeatherMode) => {
    streamer.setWeather(weather);
    physics.setWeather(weather);
    const fogDensity = weather === 'fog' ? 0.0080 : weather === 'rain' ? 0.0042 : 0.0020;
    if (time === 'night') {
      scene.background = new THREE.Color(0x0f172a);
      scene.fog = new THREE.FogExp2(0x0f172a, fogDensity);
      sun.intensity = 0.25;
      hemi.intensity = 0.35;
    } else if (time === 'sunset') {
      scene.background = new THREE.Color(0xf59e0b);
      scene.fog = new THREE.FogExp2(0xfdba74, fogDensity);
      sun.intensity = 0.95;
      hemi.intensity = 0.65;
    } else {
      scene.background = new THREE.Color(weather === 'rain' ? 0x64748b : 0x93c5fd);
      scene.fog = new THREE.FogExp2(weather === 'rain' ? 0x64748b : 0xbfdbfe, fogDensity);
      sun.intensity = weather === 'rain' ? 0.65 : 1.35;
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

  const startBtn = document.getElementById('btn-start') as HTMLButtonElement | null;
  if (startBtn) {
    startBtn.disabled = false;
    startBtn.style.opacity = '1';
    startBtn.textContent = '🏁 ابدأ الرحلة من حزيز إلى السبعين';
  }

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
      const s = streamer.getInitialSpawnPose();
      physics.teleport(s.x, s.y, s.z, s.yaw);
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
    const roadFrame = streamer.queryRoadFrameAt(vehicleRig.root.position.x, vehicleRig.root.position.z);
    const tel = physics.step(dt, input, roadFrame);

    // Track highland ground & moving sun shadows with DEM elevation every frame
    ground.position.set(tel.x, roadFrame.groundY - 3.2, tel.z);
    sun.position.set(tel.x + 55, roadFrame.groundY + 110, tel.z + 40);
    sun.target.position.set(tel.x, roadFrame.groundY, tel.z);

    if (tel.impactIntensity > 0.12) {
      shakeTimer = Math.max(shakeTimer, 0.22);
      if (impactFlash) {
        impactFlash.style.opacity = String(Math.min(0.85, tel.impactIntensity));
        setTimeout(() => {
          if (impactFlash) impactFlash.style.opacity = '0';
        }, 140);
      }
    }
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    vehicleRig.root.position.set(tel.x, tel.y - 0.52, tel.z);
    vehicleRig.root.rotation.order = 'YXZ';
    vehicleRig.root.rotation.set(tel.pitch, tel.yaw, tel.roll);

    for (const fw of vehicleRig.frontWheels) {
      fw.rotation.y = tel.steerAngle;
      fw.children.forEach((c) => {
        c.rotation.x = tel.wheelSpin;
      });
    }
    for (const rw of vehicleRig.rearWheels) {
      rw.children.forEach((c) => {
        c.rotation.x = tel.wheelSpin;
      });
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

      const backDist = cameraMode === 'hood' ? 0.5 : cameraMode === 'far' ? 11.5 : 7.8;
      const camH = cameraMode === 'hood' ? 2.0 : cameraMode === 'far' ? 5.2 : 3.3;
      const shakeX = shakeTimer > 0 ? (Math.random() - 0.5) * 0.35 : 0;
      const shakeY = shakeTimer > 0 ? (Math.random() - 0.5) * 0.22 : 0;
      const desired = new THREE.Vector3(
        tel.x + Math.sin(tel.yaw) * backDist + shakeX,
        tel.y + camH + shakeY,
        tel.z + Math.cos(tel.yaw) * backDist
      );
      camera.position.lerp(desired, Math.min(1, dt * 8.5));
      camera.lookAt(tel.x - Math.sin(tel.yaw) * 16, tel.y + 1.15, tel.z - Math.cos(tel.yaw) * 16);
    } else {
      orbitAngle += dt * 0.25;
      camera.position.set(tel.x + Math.sin(orbitAngle) * 7.2, tel.y + 2.5, tel.z + Math.cos(orbitAngle) * 7.2);
      camera.lookAt(tel.x, tel.y + 0.95, tel.z);
    }

    renderer.render(scene, camera);
  };

  requestAnimationFrame(loop);
}

bootstrap().catch(console.error);
