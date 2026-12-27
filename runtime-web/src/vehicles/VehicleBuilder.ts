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
      draco.dispose();
      const root = new THREE.Group();
      root.add(gltf.scene);
      return { root, frontWheels: [], rearWheels: [] };
    }
  } catch {
    // Fall back cleanly to sculpted PBR procedural rig
  }

  return buildSculptedPbrRig(id, bodyColorHex);
}

function buildSculptedPbrRig(id: VehicleId, bodyColorHex: string): BuiltVehicle {
  const root = new THREE.Group();

  // Physical clearcoat automotive paint
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: bodyColorHex,
    roughness: 0.26,
    metalness: 0.22,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.72, metalness: 0.15 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.9, metalness: 0.04 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1320,
    roughness: 0.08,
    metalness: 0.15,
    clearcoat: 1.0,
    reflectivity: 0.95,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, metalness: 0.92, roughness: 0.16 });
  const alloyMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.22 });
  const headLightMat = new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.2 });
  const tailLightMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x991b1b, emissiveIntensity: 1.1 });
  const amberLightMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.7 });
  const plateMat = new THREE.MeshBasicMaterial({ map: createYemeniPlateTexture() });
  const brandMat = new THREE.MeshBasicMaterial({ map: createTailgateBrandTexture() });

  const addShadow = (m: THREE.Object3D) => {
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  };

  if (id === 'shas_2026') {
    // Sculpted Toyota Land Cruiser 70 Pickup (Shas 2026)
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.26, 4.75), trimMat);
    chassis.position.set(0, 0.56, 0.1);
    addShadow(chassis);

    // Sculpted Hood + Raised Center Power Bulge
    const hoodLower = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.56, 1.62), bodyMat);
    hoodLower.position.set(0, 0.96, -1.62);
    addShadow(hoodLower);
    const hoodBulge = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.12, 1.48), bodyMat);
    hoodBulge.position.set(0, 1.26, -1.58);
    addShadow(hoodBulge);

    // Front Radiator Grille + Headlights + Chrome Bullbar Bumper
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.36, 0.08), trimMat);
    grille.position.set(0, 0.98, -2.44);
    addShadow(grille);
    for (const gx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.08), headLightMat);
      hl.position.set(gx, 1.0, -2.44);
      root.add(hl);
      const turn = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.08), amberLightMat);
      turn.position.set(gx > 0 ? 0.86 : -0.86, 0.86, -2.43);
      root.add(turn);
    }
    const frontBump = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.24, 0.26), chromeMat);
    frontBump.position.set(0, 0.66, -2.52);
    addShadow(frontBump);

    // Cabin + Sloped Windshield + Side Windows + Roof Cap + Mirrors
    const cabLower = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.68, 1.56), bodyMat);
    cabLower.position.set(0, 1.02, -0.18);
    addShadow(cabLower);
    const cabUpper = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.72, 1.38), bodyMat);
    cabUpper.position.set(0, 1.68, -0.14);
    addShadow(cabUpper);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.08, 1.32), bodyMat);
    roof.position.set(0, 2.06, -0.14);
    addShadow(roof);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.62, 0.07), glassMat);
    windshield.position.set(0, 1.66, -0.84);
    windshield.rotation.x = -0.22;
    root.add(windshield);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.50, 0.07), glassMat);
    rearGlass.position.set(0, 1.68, 0.56);
    root.add(rearGlass);
    for (const sx of [-0.88, 0.88]) {
      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.50, 1.06), glassMat);
      sideWin.position.set(sx, 1.68, -0.14);
      root.add(sideWin);
      // Side Mirror
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.12), trimMat);
      mirror.position.set(sx > 0 ? 1.04 : -1.04, 1.48, -0.68);
      root.add(mirror);
    }

    // Pickup Bed + Side Walls + Rollbar + Heritage Gold/Red Stripe
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.16, 2.02), trimMat);
    bedFloor.position.set(0, 0.78, 1.56);
    addShadow(bedFloor);
    for (const sx of [-0.87, 0.87]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.60, 2.02), bodyMat);
      wall.position.set(sx, 1.14, 1.56);
      addShadow(wall);
    }
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.60, 0.12), bodyMat);
    tailgate.position.set(0, 1.14, 2.52);
    addShadow(tailgate);

    // Heritage Yemeni Shas Gold/Red Side Accent Stripes
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.4 });
    const redStripeMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.4 });
    for (const sx of [-0.94, 0.94]) {
      const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 4.12), goldMat);
      s1.position.set(sx, 1.08, 0.24);
      const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 4.12), redStripeMat);
      s2.position.set(sx, 1.01, 0.24);
      root.add(s1, s2);
    }

    // Wheel-Arch Fender Flares (4 corners)
    for (const [fx, fz] of [[-0.95, -1.52], [0.95, -1.52], [-0.95, 1.52], [0.95, 1.52]]) {
      const flare = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.98), trimMat);
      flare.position.set(fx, 0.86, fz);
      root.add(flare);
    }

    // Spare Tire + Yellow Bracket + Snorkel
    const spare = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.14, 12, 24), rubberMat);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 1.34, 0.96);
    const spareRim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.18, 12), alloyMat);
    spareRim.rotation.z = Math.PI / 2;
    spareRim.position.set(0, 1.34, 0.96);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.70, 0.10), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }));
    bracket.position.set(0, 1.38, 0.82);
    const snorkel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.18, 8), trimMat);
    snorkel.position.set(0.97, 1.62, -0.82);
    root.add(spare, spareRim, bracket, snorkel);

    // Rear Bumper + Integrated (Non-Floating) Yemeni License Plate + LED Taillights + Mudflaps
    const rearBump = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.22, 0.22), chromeMat);
    rearBump.position.set(0, 0.70, 2.60);
    addShadow(rearBump);

    const decal = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.30, 0.03), brandMat);
    decal.position.set(0, 1.18, 2.59);
    root.add(decal);

    // Plate firmly mounted flush on rear tailgate/bumper recess (zero floating!)
    const plateBack = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.22, 0.04), trimMat);
    plateBack.position.set(0, 0.72, 2.71);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.19, 0.02), plateMat);
    plate.position.set(0, 0.72, 2.735);
    root.add(plateBack, plate);

    for (const tx of [-0.72, 0.72]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.06), tailLightMat);
      tail.position.set(tx, 0.96, 2.58);
      const amber = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.06), amberLightMat);
      amber.position.set(tx > 0 ? 0.88 : -0.88, 0.96, 2.58);
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.30, 0.04), rubberMat);
      flap.position.set(tx > 0 ? 0.84 : -0.84, 0.36, 2.02);
      root.add(tail, amber, flap);
    }
  } else {
    // Sculpted Sporty Toyota Camry SE
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.52, 4.74), bodyMat);
    lowerBody.position.set(0, 0.62, 0);
    addShadow(lowerBody);

    // Sloped Hood & Trunk Deck
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.16, 1.48), bodyMat);
    hood.position.set(0, 0.90, -1.56);
    hood.rotation.x = 0.09;
    addShadow(hood);

    // Aerodynamic Cabin Greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.60, 0.52, 2.15), bodyMat);
    cabin.position.set(0, 1.14, 0.02);
    addShadow(cabin);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.50, 0.07), glassMat);
    windshield.position.set(0, 1.12, -1.04);
    windshield.rotation.x = -0.52;
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.50, 0.48, 0.07), glassMat);
    rearGlass.position.set(0, 1.12, 1.10);
    rearGlass.rotation.x = 0.56;
    root.add(windshield, rearGlass);

    for (const sx of [-0.81, 0.81]) {
      const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.38, 1.62), glassMat);
      sideGlass.position.set(sx, 1.14, 0.02);
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.16), bodyMat);
      mirror.position.set(sx > 0 ? 0.96 : -0.96, 1.02, -0.78);
      root.add(sideGlass, mirror);
    }

    // Sporty Black Front Grille + LED Headlights
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.28, 0.08), trimMat);
    grille.position.set(0, 0.56, -2.38);
    root.add(grille);
    for (const hx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.12, 0.08), headLightMat);
      hl.position.set(hx, 0.74, -2.37);
      root.add(hl);
    }

    // Ducktail Spoiler + Wraparound LED Taillights + Rear Diffuser + Quad Exhaust
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.07, 0.22), trimMat);
    spoiler.position.set(0, 0.96, 2.24);
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.18, 0.14), trimMat);
    diffuser.position.set(0, 0.38, 2.34);
    root.add(spoiler, diffuser);

    for (const tx of [-0.66, 0.66]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.06), tailLightMat);
      tail.position.set(tx, 0.78, 2.38);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10), chromeMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(tx, 0.34, 2.40);
      root.add(tail, pipe);
    }

    const decal = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.03), brandMat);
    decal.position.set(0, 0.78, 2.39);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.18, 0.03), plateMat);
    plate.position.set(0, 0.54, 2.39);
    root.add(decal, plate);
  }

  // 4 Detailed Wheels (Rubber Tire + Alloy Rim + Lug Hub)
  const tireRadius = id === 'shas_2026' ? 0.43 : 0.36;
  const tireWidth = id === 'shas_2026' ? 0.28 : 0.24;
  const wheelGeo = new THREE.CylinderGeometry(tireRadius, tireRadius, tireWidth, 20);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(tireRadius * 0.6, tireRadius * 0.6, tireWidth + 0.02, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(tireRadius * 0.2, tireRadius * 0.2, tireWidth + 0.04, 10);
  hubGeo.rotateZ(Math.PI / 2);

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
    pivot.position.set(wx, tireRadius, wz);
    const tire = new THREE.Mesh(wheelGeo, rubberMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, alloyMat);
    const hub = new THREE.Mesh(hubGeo, trimMat);
    pivot.add(tire, rim, hub);
    root.add(pivot);
    if (isFront) frontWheels.push(pivot);
    else rearWheels.push(pivot);
  }

  return { root, frontWheels, rearWheels };
}
