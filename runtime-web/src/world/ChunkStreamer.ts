import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PoiRecord, RoadSegment, WeatherMode, WorldChunk, WorldManifest } from '../types/world';
import {
  createAsphaltTexture,
  createBannerTexture,
  createMedianTexture,
  createSanaaFacadeTexture,
} from './TextureAtlas';

export interface RoadFrame {
  groundY: number;
  centerX: number;
  centerZ: number;
  forwardX: number;
  forwardZ: number;
  rightX: number;
  rightZ: number;
  lateralOffset: number;
  halfRoadWidth: number;
  slopePitch: number;
  isRoundabout: boolean;
  found: boolean;
}

export interface SpawnPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface ActiveChunk {
  data: WorldChunk;
  group: THREE.Group;
}

export class ChunkStreamer {
  public readonly manifest: WorldManifest;
  private readonly scene: THREE.Scene;
  private readonly baseUrl: string;
  private readonly indexMap = new Map<string, string>();
  private readonly active = new Map<string, ActiveChunk>();
  private readonly pending = new Set<string>();
  private readonly facadeMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly asphaltMat: THREE.MeshStandardMaterial;
  private readonly medianMat: THREE.MeshStandardMaterial;
  private readonly sidewalkMat: THREE.MeshStandardMaterial;
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly poleGeo: THREE.CylinderGeometry;
  private readonly lampGeo: THREE.BoxGeometry;

  constructor(scene: THREE.Scene, manifest: WorldManifest, baseUrl = './world/hizyaz_sabeen') {
    this.scene = scene;
    this.manifest = manifest;
    this.baseUrl = baseUrl;

    for (const entry of manifest.chunks_index) {
      this.indexMap.set(`${entry.cx}_${entry.cz}`, entry.file);
    }

    this.asphaltMat = new THREE.MeshStandardMaterial({
      map: createAsphaltTexture(),
      roughness: 0.82,
      metalness: 0.05,
    });
    this.medianMat = new THREE.MeshStandardMaterial({
      map: createMedianTexture(),
      roughness: 0.86,
    });
    this.sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xb6b0a2, roughness: 0.92 });
    this.roofMat = new THREE.MeshStandardMaterial({ color: 0xa89f91, roughness: 0.95 });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.4 });
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
      roughness: 0.3,
    });
    this.poleGeo = new THREE.CylinderGeometry(0.10, 0.14, 7.2, 6);
    this.lampGeo = new THREE.BoxGeometry(1.8, 0.18, 0.32);
  }

  public setWeather(weather: WeatherMode): void {
    this.asphaltMat.roughness = weather === 'rain' ? 0.14 : 0.82;
    this.asphaltMat.metalness = weather === 'rain' ? 0.28 : 0.05;
  }

  public async updateAround(worldX: number, worldZ: number, radiusChunks = 2): Promise<number> {
    const cx0 = Math.floor(worldX / this.manifest.chunk_size_m);
    const cz0 = Math.floor(worldZ / this.manifest.chunk_size_m);
    const needed = new Set<string>();
    const fetches: Array<Promise<void>> = [];

    for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
      for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
        const key = `${cx0 + dx}_${cz0 + dz}`;
        if (!this.indexMap.has(key)) continue;
        needed.add(key);
        if (!this.active.has(key) && !this.pending.has(key)) {
          this.pending.add(key);
          const url = `${this.baseUrl}/${this.indexMap.get(key)}`;
          fetches.push(
            fetch(url)
              .then((r) => (r.ok ? (r.json() as Promise<WorldChunk>) : null))
              .then((chunk) => {
                this.pending.delete(key);
                if (!chunk || this.active.has(key)) return;
                const group = this.buildChunkMesh(chunk);
                this.scene.add(group);
                this.active.set(key, { data: chunk, group });
              })
              .catch(() => {
                this.pending.delete(key);
              })
          );
        }
      }
    }

    // Evict distant chunks cleanly to protect mobile RAM/VRAM
    for (const [key, item] of this.active.entries()) {
      if (!needed.has(key)) {
        this.scene.remove(item.group);
        item.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.geometry !== this.poleGeo && obj.geometry !== this.lampGeo) {
            obj.geometry.dispose();
          }
        });
        this.active.delete(key);
      }
    }

    if (fetches.length > 0) await Promise.all(fetches);
    return this.active.size;
  }

  /**
   * Computes exact spawn position and yaw aligned to road segment 0 (Hizyaz start)
   * in the right-hand driving lane (+5.6m right of road centerline).
   */
  public getInitialSpawnPose(): SpawnPose {
    let bestSeg: RoadSegment | null = null;
    let bestDistSq = Infinity;

    for (const item of this.active.values()) {
      for (const seg of item.data.road_segments) {
        if (seg.id === 'road_0000') {
          bestSeg = seg;
          bestDistSq = 0;
          break;
        }
        const dSq = seg.p0[0] * seg.p0[0] + seg.p0[2] * seg.p0[2];
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestSeg = seg;
        }
      }
      if (bestDistSq === 0) break;
    }

    if (!bestSeg) {
      return { x: 5.2, y: 0, z: -6.0, yaw: 0.413 };
    }

    const dx = bestSeg.p1[0] - bestSeg.p0[0];
    const dz = bestSeg.p1[2] - bestSeg.p0[2];
    const len = Math.max(0.001, Math.hypot(dx, dz));
    const fwdX = dx / len;
    const fwdZ = dz / len;
    // Vehicle forward is (-sin(yaw), -cos(yaw)), so yaw = atan2(-fwdX, -fwdZ)
    const yaw = Math.atan2(-fwdX, -fwdZ);
    // Right vector = (cos(yaw), -sin(yaw)) = (-fwdZ, fwdX)
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    const laneOffset = 5.6;
    const forwardAdvance = 10.0;
    return {
      x: bestSeg.p0[0] + fwdX * forwardAdvance + rightX * laneOffset,
      y: bestSeg.p0[1],
      z: bestSeg.p0[2] + fwdZ * forwardAdvance + rightZ * laneOffset,
      yaw,
    };
  }

  /**
   * Queries nearest road segment frame for DEM height tracking & lateral curb collision clamping.
   */
  public queryRoadFrameAt(x: number, z: number): RoadFrame {
    let bestDistSq = Infinity;
    let bestSeg: RoadSegment | null = null;
    let bestT = 0.5;

    for (const item of this.active.values()) {
      for (const seg of item.data.road_segments) {
        const dx = seg.p1[0] - seg.p0[0];
        const dz = seg.p1[2] - seg.p0[2];
        const lenSq = Math.max(0.001, dx * dx + dz * dz);
        let t = ((x - seg.p0[0]) * dx + (z - seg.p0[2]) * dz) / lenSq;
        t = Math.max(0, Math.min(1, t));
        const px = seg.p0[0] + dx * t;
        const pz = seg.p0[2] + dz * t;
        const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestSeg = seg;
          bestT = t;
        }
      }
    }

    if (!bestSeg) {
      return {
        groundY: 0,
        centerX: x,
        centerZ: z,
        forwardX: 0,
        forwardZ: -1,
        rightX: 1,
        rightZ: 0,
        lateralOffset: 0,
        halfRoadWidth: 10.5,
        slopePitch: 0,
        slopePitch: 0,
        isRoundabout: false,
        found: false,
      };
    }

    const dx = bestSeg.p1[0] - bestSeg.p0[0];
    const dz = bestSeg.p1[2] - bestSeg.p0[2];
    const len = Math.max(0.001, Math.hypot(dx, dz));
    const forwardX = dx / len;
    const forwardZ = dz / len;
    const rightX = -forwardZ;
    const rightZ = forwardX;

    const centerX = bestSeg.p0[0] + dx * bestT;
    const centerZ = bestSeg.p0[2] + dz * bestT;
    const groundY = bestSeg.p0[1] + (bestSeg.p1[1] - bestSeg.p0[1]) * bestT;
    const segDy = bestSeg.p1[1] - bestSeg.p0[1];
    const slopePitch = Math.atan2(segDy, len);
    const lateralOffset = (x - centerX) * rightX + (z - centerZ) * rightZ;

    return {
      groundY,
      centerX,
      centerZ,
      forwardX,
      forwardZ,
      rightX,
      rightZ,
      lateralOffset,
      halfRoadWidth: bestSeg.width_m * 0.5,
      slopePitch,
      isRoundabout: bestSeg.is_roundabout,
      found: true,
    };
  }

  public getGroundHeightAt(x: number, z: number): number {
    return this.queryRoadFrameAt(x, z).groundY;
  }

  public getActiveRoadSegments(): RoadSegment[] {
    const out: RoadSegment[] = [];
    for (const item of this.active.values()) {
      out.push(...item.data.road_segments);
    }
    return out;
  }

  private getFacadeMaterial(signText: string, category: string): THREE.MeshStandardMaterial {
    const key = `${category}_${signText}`;
    let mat = this.facadeMatCache.get(key);
    if (!mat) {
      const tex = createSanaaFacadeTexture(signText, category);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 });
      this.facadeMatCache.set(key, mat);
    }
    return mat;
  }

  private buildChunkMesh(chunk: WorldChunk): THREE.Group {
    const group = new THREE.Group();
    group.name = `chunk_${chunk.cx}_${chunk.cz}`;

    const polePositions: Array<{ x: number; y: number; z: number; yaw: number }> = [];

    // 1. Road segments + yellow/black interlock center median (AAA Merged BufferGeometry = 2 draw calls per chunk!)
    const roadGeos: THREE.BufferGeometry[] = [];
    const medGeos: THREE.BufferGeometry[] = [];
    const xform = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3(1, 1, 1);

    for (let i = 0; i < chunk.road_segments.length; i++) {
      const seg = chunk.road_segments[i];
      const dx = seg.p1[0] - seg.p0[0];
      const dy = seg.p1[1] - seg.p0[1];
      const dz = seg.p1[2] - seg.p0[2];
      const len = Math.max(0.5, Math.hypot(dx, dz));
      const mx = (seg.p0[0] + seg.p1[0]) * 0.5;
      const my = (seg.p0[1] + seg.p1[1]) * 0.5;
      const mz = (seg.p0[2] + seg.p1[2]) * 0.5;
      const yaw = Math.atan2(dx, dz);
      const pitch = -Math.atan2(dy, len);

      euler.set(pitch, yaw, 0, 'YXZ');
      quat.setFromEuler(euler);

      const rg = new THREE.BoxGeometry(seg.width_m, 0.26, len + 0.45);
      pos.set(mx, my - 0.13, mz);
      xform.compose(pos, quat, scl);
      rg.applyMatrix4(xform);
      roadGeos.push(rg);

      if (!seg.is_roundabout && seg.median_width_m > 0.2) {
        const mg = new THREE.BoxGeometry(seg.median_width_m, 0.30, len + 0.35);
        pos.set(mx, my + 0.15, mz);
        xform.compose(pos, quat, scl);
        mg.applyMatrix4(xform);
        medGeos.push(mg);
      }

      if (i % 6 === 0 && !seg.is_roundabout) {
        polePositions.push({ x: mx, y: my, z: mz, yaw });
      }
    }

    if (roadGeos.length > 0) {
      const mergedRoad = mergeGeometries(roadGeos, false);
      roadGeos.forEach((g) => g.dispose());
      if (mergedRoad) {
        const roadMesh = new THREE.Mesh(mergedRoad, this.asphaltMat);
        roadMesh.receiveShadow = true;
        group.add(roadMesh);
      }
    }
    if (medGeos.length > 0) {
      const mergedMed = mergeGeometries(medGeos, false);
      medGeos.forEach((g) => g.dispose());
      if (mergedMed) {
        const medMesh = new THREE.Mesh(mergedMed, this.medianMat);
        medMesh.receiveShadow = true;
        group.add(medMesh);
      }
    }

    // InstancedMesh for Streetlight Poles + Double Lamp Heads (2 draw calls per chunk!)
    if (polePositions.length > 0) {
      const poleInst = new THREE.InstancedMesh(this.poleGeo, this.poleMat, polePositions.length);
      const lampInst = new THREE.InstancedMesh(this.lampGeo, this.lampMat, polePositions.length);
      const dummy = new THREE.Object3D();
      polePositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y + 3.6, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.updateMatrix();
        poleInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 7.25, p.z);
        dummy.updateMatrix();
        lampInst.setMatrixAt(idx, dummy.matrix);
      });
      poleInst.instanceMatrix.needsUpdate = true;
      lampInst.instanceMatrix.needsUpdate = true;
      group.add(poleInst, lampInst);
    }

    // 2. Pedestrian sidewalks
    for (const sw of chunk.pedestrian_walkways) {
      const dx = sw.p1[0] - sw.p0[0];
      const dz = sw.p1[2] - sw.p0[2];
      const len = Math.max(0.5, Math.hypot(dx, dz));
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw.width_m, 0.38, len + 0.35), this.sidewalkMat);
      mesh.position.set((sw.p0[0] + sw.p1[0]) * 0.5, (sw.p0[1] + sw.p1[1]) * 0.5 - 0.12, (sw.p0[2] + sw.p1[2]) * 0.5);
      mesh.rotation.y = Math.atan2(dx, dz);
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // Collect major POI clearance zones so generic shops never block real fuel stations or Al-Saleh Mosque
    const majorPois = chunk.pois.filter(
      (p) => p.category === 'fuel_station' || p.category === 'landmark_mosque' || p.category === 'garage'
    );

    // 3. Sana'ani stone buildings with cached Arabic shopfront materials
    for (const b of chunk.buildings) {
      const xs = b.footprint_enu.map((p) => p[0]);
      const zs = b.footprint_enu.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) * 0.5;
      const cz = (Math.min(...zs) + Math.max(...zs)) * 0.5;

      // Skip generic building if it overlaps a real fuel station or major landmark
      const blockedByPoi = majorPois.some((p) => {
        const d = Math.hypot(cx - p.position_enu[0], cz - p.position_enu[2]);
        return d < (p.category === 'landmark_mosque' ? 46 : 26);
      });
      if (blockedByPoi) continue;

      const w = Math.max(6, Math.max(...xs) - Math.min(...xs));
      const d = Math.max(6, Math.max(...zs) - Math.min(...zs));

      const facadeMat = this.getFacadeMaterial(b.sign_text, b.ground_shop_type);
      const mats = [facadeMat, facadeMat, this.roofMat, this.roofMat, facadeMat, facadeMat];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, b.height_m, d), mats);
      mesh.position.set(cx, b.base_y + b.height_m * 0.5, cz);
      mesh.rotation.y = b.facade_yaw_rad;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // 4. Real Sana'a POIs (Unobstructed Fuel stations, KHO Garage, Pharmacy, Roundabouts, Al-Saleh Mosque)
    for (const poi of chunk.pois) {
      group.add(this.buildPoiLandmark(poi));
    }

    return group;
  }

  private buildPoiLandmark(poi: PoiRecord): THREE.Group {
    const g = new THREE.Group();
    g.position.set(poi.position_enu[0], poi.position_enu[1], poi.position_enu[2]);
    // Align local +Z with road forward direction, local -X to right-hand roadside
    g.rotation.y = poi.yaw_rad;

    if (poi.category === 'fuel_station') {
      // Place directly on the right-hand roadside (-X in poi local frame) so driver sees it clearly!
      const sideX = -17.5;
      const forecourtMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.32, metalness: 0.25 });
      const trimGoldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xca8a04, emissiveIntensity: 0.45 });
      const pillarMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
      const pumpMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.3 });
      const ceilingLightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfef9c3, emissiveIntensity: 1.2 });

      // Concrete forecourt pad connecting to road shoulder
      const pad = new THREE.Mesh(new THREE.BoxGeometry(16, 0.24, 24), forecourtMat);
      pad.position.set(sideX, -0.08, 0);
      pad.receiveShadow = true;
      g.add(pad);

      // Tall illuminated canopy
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(13.5, 1.5, 20), canopyMat);
      canopy.position.set(sideX, 6.6, 0);
      canopy.castShadow = true;
      g.add(canopy);

      const goldBand = new THREE.Mesh(new THREE.BoxGeometry(13.7, 0.28, 20.2), trimGoldMat);
      goldBand.position.set(sideX, 5.95, 0);
      g.add(goldBand);

      // Under-canopy bright LED strip
      const underLight = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.1, 17.5), ceilingLightMat);
      underLight.position.set(sideX, 5.8, 0);
      g.add(underLight);

      // 4 sturdy pillars + 4 fuel pump islands
      for (const px of [sideX - 4.2, sideX + 4.2]) {
        for (const pz of [-6.5, 6.5]) {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.85, 6.0, 0.85), pillarMat);
          pillar.position.set(px, 3.0, pz);
          pillar.castShadow = true;
          g.add(pillar);
        }
      }
      for (const pz of [-4.2, 4.2]) {
        const island = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 3.6), pillarMat);
        island.position.set(sideX + 1.2, 0.18, pz);
        const pump = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.0, 1.2), pumpMat);
        pump.position.set(sideX + 1.2, 1.2, pz);
        g.add(island, pump);
      }

      // Large clear Arabic canopy fascia facing the road (+X side of canopy) AND approaching traffic (+Z/-Z)
      const signMat = new THREE.MeshBasicMaterial({
        map: createBannerTexture(poi.name_ar, '#1e3a8a', '#ffffff', 'بنزين • ديزل • غاز 24 ساعة'),
      });
      const roadFascia = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.65, 17.5), signMat);
      roadFascia.position.set(sideX + 6.85, 6.65, 0);
      const frontFascia = new THREE.Mesh(new THREE.BoxGeometry(12.2, 1.65, 0.18), signMat);
      frontFascia.position.set(sideX, 6.65, 10.1);
      const backFascia = frontFascia.clone();
      backFascia.position.z = -10.1;
      g.add(roadFascia, frontFascia, backFascia);

      // Roadside tall illuminated Totem Sign right next to the road curb
      const totemPole = new THREE.Mesh(new THREE.BoxGeometry(0.65, 9.2, 0.65), pillarMat);
      totemPole.position.set(-11.2, 4.6, 9.5);
      const totemBoard = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.2, 0.35), signMat);
      totemBoard.position.set(-11.2, 8.2, 9.5);
      g.add(totemPole, totemBoard);
    } else if (poi.category === 'landmark_mosque') {
      const sideX = -34;
      const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe7d9be, roughness: 0.78 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.72, roughness: 0.25 });
      const hall = new THREE.Mesh(new THREE.BoxGeometry(46, 16, 38), stoneMat);
      hall.position.set(sideX, 8, 0);
      hall.castShadow = true;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(12, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), goldMat);
      dome.position.set(sideX, 16, 0);
      g.add(hall, dome);
      // 6 iconic Al-Saleh minarets
      for (const [mx, mz] of [
        [sideX - 20, -16], [sideX - 20, 0], [sideX - 20, 16],
        [sideX + 20, -16], [sideX + 20, 0], [sideX + 20, 16],
      ]) {
        const minaret = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.55, 42, 10), stoneMat);
        minaret.position.set(mx, 21, mz);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 4.5, 10), goldMat);
        cap.position.set(mx, 44, mz);
        g.add(minaret, cap);
      }
      const signMat = new THREE.MeshBasicMaterial({ map: createBannerTexture(poi.name_ar, '#065f46', '#fef08a', 'ميدان السبعين — صنعاء') });
      const board = new THREE.Mesh(new THREE.BoxGeometry(10, 2.4, 0.3), signMat);
      board.position.set(-12.5, 5.2, 0);
      board.rotation.y = Math.PI / 2;
      g.add(board);
    } else if (poi.category === 'roundabout') {
      const grassMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.9 });
      const monumentMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.0, 0.45, 20), grassMat);
      ring.position.set(0, 0.22, 0);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 6.5, 10), monumentMat);
      pillar.position.set(0, 3.4, 0);
      const signMat = new THREE.MeshBasicMaterial({ map: createBannerTexture(poi.name_ar, '#1e3a8a', '#ffffff') });
      const board = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.6, 0.28), signMat);
      board.position.set(0, 7.2, 0);
      g.add(ring, pillar, board);
    } else {
      const color = poi.category === 'pharmacy' ? '#047857' : poi.category === 'garage' ? '#b91c1c' : '#1e293b';
      const sub = poi.category === 'pharmacy' ? '✚ صيدلية 24 ساعة' : poi.category === 'garage' ? 'ورشة KHO DESIGN' : '';
      const signMat = new THREE.MeshBasicMaterial({ map: createBannerTexture(poi.name_ar, color, '#ffffff', sub) });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 6.0, 8), this.poleMat);
      post.position.set(-11.2, 3.0, 0);
      const board = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.8, 0.24), signMat);
      board.position.set(-11.2, 5.6, 0);
      g.add(post, board);
    }
    return g;
  }
}
