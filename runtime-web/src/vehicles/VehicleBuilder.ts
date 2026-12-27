import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleId } from '../types/world';
import { createTailgateBrandTexture, createYemeniPlateTexture } from '../world/TextureAtlas';

export interface BuiltVehicle {
  root: THREE.Group;
  frontWheels: THREE.Object3D[];
  rearWheels: THREE.Object3D[];
  steeringWheel: THREE.Object3D | null;
  setPaintColor: (hex: string) => void;
  setBrakeLights: (braking: boolean) => void;
  setHeadlights: (on: boolean) => void;
  dispose: () => void;
}

/**
 * Phase 2 glTF 2.0 (.glb) Automotive Loader with Automatic Rig Binding:
 * - Binds wheel_fl, wheel_fr -> frontWheels (steer + spin)
 * - Binds wheel_rl, wheel_rr -> rearWheels (spin)
 * - Binds steering_wheel -> live cockpit rotation
 * - Binds body_paint -> live PBR clearcoat paint customization
 * - Binds taillight_l/r & headlight_l/r + dual SpotLight night beams
 * - Mounts Yemeni license plate & KHO DESIGN emblem onto plate_anchor / brand_anchor
 */
export async function buildVehicleRig(id: VehicleId, bodyColorHex: string): Promise<BuiltVehicle> {
  const glbUrl = `./assets/vehicles/${id}.glb`;
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  loader.setDRACOLoader(draco);

  const gltf = await loader.loadAsync(glbUrl);
  draco.dispose();

  const root = new THREE.Group();
  root.add(gltf.scene);

  const frontWheels: THREE.Object3D[] = [];
  const rearWheels: THREE.Object3D[] = [];
  const paintMaterials: THREE.MeshStandardMaterial[] = [];
  const tailMaterials: THREE.MeshStandardMaterial[] = [];
  const headMaterials: THREE.MeshStandardMaterial[] = [];
  let steeringWheel: THREE.Object3D | null = null;
  let plateAnchor: THREE.Object3D | null = null;
  let brandAnchor: THREE.Object3D | null = null;

  const frontNodes: THREE.Object3D[] = [];
  const rearNodes: THREE.Object3D[] = [];

  gltf.scene.traverse((obj) => {
    if (obj.name === 'wheel_fl' || obj.name === 'wheel_fr') {
      frontNodes.push(obj);
    } else if (obj.name === 'wheel_rl' || obj.name === 'wheel_rr') {
      rearNodes.push(obj);
    } else if (obj.name === 'steering_wheel') {
      steeringWheel = obj;
    } else if (obj.name === 'plate_anchor') {
      plateAnchor = obj;
    } else if (obj.name === 'brand_anchor') {
      brandAnchor = obj;
    }

    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (m.name === 'body_paint') paintMaterials.push(m);
          else if (m.name === 'taillight') tailMaterials.push(m);
          else if (m.name === 'headlight') headMaterials.push(m);
        }
      }
    }
  });

  // Safely wrap wheels in steering/spin pivots AFTER traversal (zero skipped siblings!)
  for (const obj of frontNodes) {
    const pivot = new THREE.Group();
    pivot.position.copy(obj.position);
    obj.position.set(0, 0, 0);
    obj.parent?.add(pivot);
    pivot.add(obj);
    frontWheels.push(pivot);
  }
  for (const obj of rearNodes) {
    const pivot = new THREE.Group();
    pivot.position.copy(obj.position);
    obj.position.set(0, 0, 0);
    obj.parent?.add(pivot);
    pivot.add(obj);
    rearWheels.push(pivot);
  }

  // Mount crisp Yemeni License Plate(s), Badges & Authentic Camry 2005 Windshield Stickers
  if (id === 'camry_2005') {
    // Photo-projected real plates (٤|٢٦٥٥٤), real 06/ما شاء الله/ما شاء الله تبارك decals & badges are baked directly into camry_2005.glb!
  } else {
    const plateMat = new THREE.MeshBasicMaterial({ map: createYemeniPlateTexture() });
    const brandMat = new THREE.MeshBasicMaterial({ map: createTailgateBrandTexture() });

    const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.19, 0.02), plateMat);
    if (plateAnchor) {
      (plateAnchor as THREE.Object3D).add(plateMesh);
    } else {
      plateMesh.position.set(0, 0.65, 2.62);
      root.add(plateMesh);
    }

    const brandMesh = new THREE.Mesh(
      new THREE.BoxGeometry(id === 'shas_2026' ? 0.84 : 0.62, id === 'shas_2026' ? 0.30 : 0.22, 0.02),
      brandMat
    );
    if (brandAnchor) {
      (brandAnchor as THREE.Object3D).add(brandMesh);
    } else {
      brandMesh.position.set(0, 1.15, 2.59);
      root.add(brandMesh);
    }
  }

  // Real Dual SpotLight Headlight Beams for Night / Sunset / Fog
  const beamL = new THREE.SpotLight(0xfffbeb, 0, 65, Math.PI * 0.26, 0.48, 1.2);
  beamL.position.set(-0.68, 0.95, -2.45);
  beamL.target.position.set(-1.1, 0.0, -28);
  const beamR = new THREE.SpotLight(0xfffbeb, 0, 65, Math.PI * 0.26, 0.48, 1.2);
  beamR.position.set(0.68, 0.95, -2.45);
  beamR.target.position.set(1.1, 0.0, -28);
  root.add(beamL, beamL.target, beamR, beamR.target);

  const setPaintColor = (hex: string) => {
    for (const m of paintMaterials) {
      m.color.set(hex);
    }
  };
  setPaintColor(bodyColorHex);

  const setBrakeLights = (braking: boolean) => {
    for (const m of tailMaterials) {
      m.emissiveIntensity = braking ? 2.8 : 0.85;
    }
  };

  const setHeadlights = (on: boolean) => {
    beamL.intensity = on ? 120 : 0;
    beamR.intensity = on ? 120 : 0;
    for (const m of headMaterials) {
      m.emissiveIntensity = on ? 2.4 : 0.9;
    }
  };

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.map?.dispose();
            m.dispose();
          } else if (m instanceof THREE.Material) {
            m.dispose();
          }
        }
      }
    });
  };

  return {
    root,
    frontWheels,
    rearWheels,
    steeringWheel,
    setPaintColor,
    setBrakeLights,
    setHeadlights,
    dispose,
  };
}
