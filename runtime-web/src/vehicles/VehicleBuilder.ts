import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleId } from '../types/world';
import { createTailgateBrandTexture, createYemeniPlateTexture } from '../world/TextureAtlas';

export interface BuiltVehicle {
  root: THREE.Group;
  frontWheels: THREE.Object3D[];
  rearWheels: THREE.Object3D[];
}

export async function buildVehicleRig(id: VehicleId, bodyColorHex: string): Promise<BuiltVehicle> {
  // Phase 2 drop-in support: automatically loads Blender Draco GLB if placed in public/assets/vehicles/
  const glbUrl = `./assets/vehicles/${id}.glb`;
  try {
    const head = await fetch(glbUrl, { method: 'HEAD' });
    if (head.ok) {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
      loader.setDRACOLoader(draco);
      const gltf = await loader.loadAsync(glbUrl);
      const root = new THREE.Group();
      root.add(gltf.scene);
      return { root, frontWheels: [], rearWheels: [] };
    }
  } catch {
    // Fall back cleanly to detailed procedural rig
  }

  return buildDetailedProceduralRig(id, bodyColorHex);
}

function buildDetailedProceduralRig(id: VehicleId, bodyColorHex: string): BuiltVehicle {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColorHex, roughness: 0.34, metalness: 0.18 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.8 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 });
  const redLightMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x7f1d1d });
  const plateMat = new THREE.MeshBasicMaterial({ map: createYemeniPlateTexture() });
  const brandMat = new THREE.MeshBasicMaterial({ map: createTailgateBrandTexture() });

  if (id === 'shas_2026') {
    // Toyota Land Cruiser 70 Pickup (Shas 2026)
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.72, 1.55), bodyMat);
    hood.position.set(0, 1.02, -1.55);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.84, 1.38, 1.55), bodyMat);
    cab.position.set(0, 1.48, -0.2);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.62, 0.08), glassMat);
    windshield.position.set(0, 1.72, -0.98);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.52, 0.08), glassMat);
    rearGlass.position.set(0, 1.72, 0.58);

    // Pickup Bed + Upright Spare Tire with Yellow Bracket
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.18, 2.05), darkMat);
    bedFloor.position.set(0, 0.82, 1.58);
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.62, 2.05), bodyMat);
    sideL.position.set(-0.87, 1.18, 1.58);
    const sideR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.62, 2.05), bodyMat);
    sideR.position.set(0.87, 1.18, 1.58);
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.62, 0.12), bodyMat);
    tailgate.position.set(0, 1.18, 2.56);

    // Heritage Red/Gold Side Stripes
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xd97706 });
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 4.1), stripeMat);
    stripeL.position.set(-0.94, 1.05, 0.35);
    const stripeR = stripeL.clone();
    stripeR.position.x = 0.94;

    // Spare Tire + Yellow Bracket + Snorkel
    const spare = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.14, 10, 20), darkMat);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 1.38, 0.98);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.12), new THREE.MeshStandardMaterial({ color: 0xfacc15 }));
    bracket.position.set(0, 1.42, 0.85);
    const snorkel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 0.14), darkMat);
    snorkel.position.set(0.96, 1.65, -0.82);

    // Rear Bumper + KHO DESIGN Decal + Unclipped Yemeni Plate + Taillights
    const rearBump = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.22, 0.2), chromeMat);
    rearBump.position.set(0, 0.74, 2.62);
    const decal = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.32, 0.04), brandMat);
    decal.position.set(0, 1.22, 2.63);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.05), plateMat);
    plate.position.set(0.46, 0.49, 2.68);
    const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.06), redLightMat);
    tailL.position.set(-0.7, 0.96, 2.63);
    const tailR = tailL.clone();
    tailR.position.x = 0.7;

    root.add(hood, cab, windshield, rearGlass, bedFloor, sideL, sideR, tailgate, stripeL, stripeR, spare, bracket, snorkel, rearBump, decal, plate, tailL, tailR);
  } else {
    // Toyota Camry SE
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.62, 4.75), bodyMat);
    lower.position.set(0, 0.68, 0);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.58, 2.25), glassMat);
    cabin.position.set(0, 1.24, -0.1);
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.08, 0.24), darkMat);
    spoiler.position.set(0, 1.04, 2.24);
    const decal = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.24, 0.04), brandMat);
    decal.position.set(0, 0.82, 2.39);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.2, 0.05), plateMat);
    plate.position.set(0, 0.54, 2.39);
    root.add(lower, cabin, spoiler, decal, plate);
  }

  // 4 Animated Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.41, 0.41, 0.28, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 12);
  rimGeo.rotateZ(Math.PI / 2);

  const frontWheels: THREE.Object3D[] = [];
  const rearWheels: THREE.Object3D[] = [];
  const wheelCoords: Array<[number, number, boolean]> = [
    [-0.95, -1.52, true],
    [0.95, -1.52, true],
    [-0.95, 1.52, false],
    [0.95, 1.52, false],
  ];
  for (const [wx, wz, isFront] of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.42, wz);
    const tire = new THREE.Mesh(wheelGeo, darkMat);
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    pivot.add(tire, rim);
    root.add(pivot);
    if (isFront) frontWheels.push(pivot);
    else rearWheels.push(pivot);
  }

  return { root, frontWheels, rearWheels };
}
