import * as THREE from 'three';
import type { CameraMode, TimeMode, VehicleId, WeatherMode, WorldManifest } from './types/world';
import { ChunkStreamer } from './world/ChunkStreamer';
import { SkyEnvironment } from './world/SkyEnvironment';
import { TrafficManager } from './world/TrafficManager';
import { VehiclePhysics } from './physics/VehiclePhysics';
import { buildVehicleRig, type BuiltVehicle } from './vehicles/VehicleBuilder';
import { EngineAudio } from './audio/EngineAudio';
import { HudController } from './ui/HudController';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app')!;
  const impactFlash = document.getElementById('impact-flash');
  const res = await fetch('./world/hizyaz_sabeen/world_manifest.json');
  const manifest = (await res.json()) as WorldManifest;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 750);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.0));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Atmospheric Gradient Sky Dome + PMREM Reflections + 3D Sana'a Mountains (Nuqum & Ayban)
  const skyEnv = new SkyEnvironment(scene, renderer);

  const hemi = new THREE.HemisphereLight(0xf8fafc, 0x857562, 0.95);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfffbeb, 1.4);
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

  // Dynamic highland ground plane that follows DEM elevation every frame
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

  // Phase 2 Yemeni AI Traffic (HiAce Minibuses + Sana'a Yellow Taxis from real .glb assets)
  const traffic = new TrafficManager(scene);
  void traffic.init(streamer, spawn.x, spawn.z);

  const audio = new EngineAudio();
  let driving = false;
  let elapsedSec = 0;
  let cameraMode: CameraMode = 'chase';
  let lastStreamX = spawn.x;
  let lastStreamZ = spawn.z;
  let orbitAngle = spawn.yaw + 0.65;
  let shakeTimer = 0;

  let curTime: TimeMode = 'day';
  let curWeather: WeatherMode = 'partly_cloudy';

  const applyEnvironment = (time: TimeMode, weather: WeatherMode) => {
    skyEnv.apply(time, weather);
    streamer.setWeather(weather);
    physics.setWeather(weather);
    const lightsOn = time === 'night' || time === 'sunset' || weather === 'fog';
    vehicleRig.setHeadlights(lightsOn);

    if (time === 'night') {
      sun.intensity = 0.22;
      hemi.intensity = 0.32;
    } else if (time === 'sunset') {
      sun.intensity = 0.98;
      hemi.intensity = 0.68;
    } else {
      sun.intensity = weather === 'rain' ? 0.65 : 1.4;
      hemi.intensity = 0.95;
    }
  };

  let swapSeq = 0;
  const swapVehicle = async () => {
    const mySeq = ++swapSeq;
    const nextRig = await buildVehicleRig(currentVehicleId, currentColor);
    if (mySeq !== swapSeq) {
      nextRig.dispose();
      return;
    }
    scene.remove(vehicleRig.root);
    vehicleRig.dispose();
    vehicleRig = nextRig;
    scene.add(vehicleRig.root);
    physics.setVehicle(currentVehicleId);
    const lightsOn = curTime === 'night' || curTime === 'sunset' || curWeather === 'fog';
    vehicleRig.setHeadlights(lightsOn);
  };

  const triggerImpact = (intensity: number) => {
    shakeTimer = Math.max(shakeTimer, 0.22);
    if (impactFlash) {
      impactFlash.style.opacity = String(Math.min(0.85, intensity));
      setTimeout(() => {
        if (impactFlash) impactFlash.style.opacity = '0';
      }, 140);
    }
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
    onPauseDrive: () => {
      driving = false;
      audio.update(0);
    },
    onVehicleChange: (v) => {
      currentVehicleId = v;
      if (v === 'camry_2005') {
        currentColor = '#b8c6cf';
        document.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => {
          b.classList.toggle('selected', b.dataset.color === '#b8c6cf');
        });
      }
      void swapVehicle();
    },
    onColorChange: (hex) => {
      currentColor = hex;
      // Instant zero-reload live PBR clearcoat paint update!
      vehicleRig.setPaintColor(hex);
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
      cameraMode =
        cameraMode === 'chase'
          ? 'cockpit'
          : cameraMode === 'cockpit'
            ? 'hood'
            : cameraMode === 'hood'
              ? 'far'
              : 'chase';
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

  const desiredCamPos = new THREE.Vector3();
  let prevMs = performance.now();
  const loop = (nowMs: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (nowMs - prevMs) / 1000);
    prevMs = nowMs;

    const input = driving ? hud.sampleInput() : { throttle: 0, brake: 0, steer: 0, handbrake: true };
    const physPos = physics.getPosition();
    const roadFrame = streamer.queryRoadFrameAt(physPos.x, physPos.z);
    const tel = physics.step(dt, input, roadFrame);

    // Update Yemeni AI Traffic & check collisions
    const tHit = traffic.update(dt, streamer, tel.x, tel.z);
    if (driving && tHit.hit) {
      const imp = physics.applyTrafficBounce(tHit.nx, tHit.nz);
      triggerImpact(imp);
    }

    // Track sky dome, Nuqum/Ayban mountain basin, DEM ground, & moving sun shadows
    skyEnv.followPlayer(tel.x, roadFrame.groundY, tel.z);
    ground.position.set(tel.x, roadFrame.groundY - 3.2, tel.z);
    sun.position.set(tel.x + 55, roadFrame.groundY + 110, tel.z + 40);
    sun.target.position.set(tel.x, roadFrame.groundY, tel.z);

    if (tel.impactIntensity > 0.12) triggerImpact(tel.impactIntensity);
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    // Update vehicle transform, wheels, cockpit steering wheel & live brake lights
    vehicleRig.root.position.set(tel.x, tel.y - 0.52, tel.z);
    vehicleRig.root.rotation.order = 'YXZ';
    vehicleRig.root.rotation.set(tel.pitch, tel.yaw, tel.roll);
    vehicleRig.setBrakeLights(input.brake > 0 || input.handbrake);

    if (vehicleRig.steeringWheel) {
      vehicleRig.steeringWheel.rotation.z = tel.steerAngle * 2.8;
    }

    for (const fw of vehicleRig.frontWheels) {
      fw.rotation.y = tel.steerAngle;
      fw.children.forEach((c) => {
        c.rotation.x = -tel.wheelSpin;
      });
    }
    for (const rw of vehicleRig.rearWheels) {
      rw.children.forEach((c) => {
        c.rotation.x = -tel.wheelSpin;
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

      const sinY = Math.sin(tel.yaw);
      const cosY = Math.cos(tel.yaw);
      const shakeX = shakeTimer > 0 ? (Math.random() - 0.5) * 0.35 : 0;
      const shakeY = shakeTimer > 0 ? (Math.random() - 0.5) * 0.22 : 0;

      const targetFov = cameraMode === 'cockpit' ? 66 : 58 + Math.min(13, (tel.speedKmh / 185) * 13);
      if (Math.abs(camera.fov - targetFov) > 0.06) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5.0);
        camera.updateProjectionMatrix();
      }

      if (cameraMode === 'cockpit') {
        const seatH = currentVehicleId === 'shas_2026' ? 1.56 : 1.18;
        const driverLeft = -0.38;
        const camX = tel.x + cosY * driverLeft + sinY * 0.18 + shakeX * 0.3;
        const camZ = tel.z - sinY * driverLeft + cosY * 0.18;
        camera.position.set(camX, tel.y - 0.52 + seatH + shakeY * 0.3, camZ);
        camera.lookAt(tel.x - sinY * 25, tel.y - 0.52 + seatH - 0.12, tel.z - cosY * 25);
      } else {
        const backDist = cameraMode === 'hood' ? 0.5 : cameraMode === 'far' ? 11.5 : 7.8;
        const camH = cameraMode === 'hood' ? 2.0 : cameraMode === 'far' ? 5.2 : 3.3;
        desiredCamPos.set(
          tel.x + sinY * backDist + shakeX,
          tel.y + camH + shakeY,
          tel.z + cosY * backDist
        );
        camera.position.lerp(desiredCamPos, Math.min(1, dt * 8.5));
        camera.lookAt(tel.x - sinY * 16, tel.y + 1.15, tel.z - cosY * 16);
      }
    } else {
      orbitAngle += dt * 0.25;
      camera.position.set(tel.x + Math.sin(orbitAngle) * 7.2, tel.y + 2.4, tel.z + Math.cos(orbitAngle) * 7.2);
      camera.lookAt(tel.x, tel.y + 0.95, tel.z);
    }

    renderer.render(scene, camera);
  };

  requestAnimationFrame(loop);
}

bootstrap().catch(console.error);
