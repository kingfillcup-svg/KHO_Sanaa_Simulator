import * as THREE from 'three';
import type { PoiRecord, RoadSegment, WeatherMode, WorldChunk, WorldManifest } from '../types/world';
import {
  createAsphaltTexture,
  createBannerTexture,
  createMedianTexture,
  createSanaaFacadeTexture,
} from './TextureAtlas';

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
  private readonly asphaltMat: THREE.MeshStandardMaterial;
  private readonly medianMat: THREE.MeshStandardMaterial;
  private readonly sidewalkMat: THREE.MeshStandardMaterial;
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly poleMat: THREE.MeshStandardMaterial;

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
      roughness: 0.88,
    });
    this.sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xb6b0a2, roughness: 0.92 });
    this.roofMat = new THREE.MeshStandardMaterial({ color: 0xa89f91, roughness: 0.95 });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.45 });
  }

  public setWeather(weather: WeatherMode): void {
    this.asphaltMat.roughness = weather === 'rain' ? 0.14 : 0.82;
    this.asphaltMat.metalness = weather === 'rain' ? 0.25 : 0.05;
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
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
          }
        });
        this.active.delete(key);
      }
    }

    if (fetches.length > 0) await Promise.all(fetches);
    return this.active.size;
  }

  public getGroundHeightAt(x: number, z: number): number {
    let bestDistSq = Infinity;
    let bestY = 0;
    for (const item of this.active.values()) {
      for (const seg of item.data.road_segments) {
        const mx = (seg.p0[0] + seg.p1[0]) * 0.5;
        const mz = (seg.p0[2] + seg.p1[2]) * 0.5;
        const dSq = (mx - x) * (mx - x) + (mz - z) * (mz - z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestY = (seg.p0[1] + seg.p1[1]) * 0.5;
        }
      }
    }
    return bestDistSq < Infinity ? bestY : 0;
  }

  public getActiveRoadSegments(): RoadSegment[] {
    const out: RoadSegment[] = [];
    for (const item of this.active.values()) {
      out.push(...item.data.road_segments);
    }
    return out;
  }

  private buildChunkMesh(chunk: WorldChunk): THREE.Group {
    const group = new THREE.Group();
    group.name = `chunk_${chunk.cx}_${chunk.cz}`;

    // 1. Road segments + yellow/black interlock center median + sidewalks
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

      const roadMesh = new THREE.Mesh(new THREE.BoxGeometry(seg.width_m, 0.24, len + 0.4), this.asphaltMat);
      roadMesh.position.set(mx, my - 0.12, mz);
      roadMesh.rotation.order = 'YXZ';
      roadMesh.rotation.y = yaw;
      roadMesh.rotation.x = pitch;
      roadMesh.receiveShadow = true;
      group.add(roadMesh);

      if (!seg.is_roundabout && seg.median_width_m > 0.2) {
        const med = new THREE.Mesh(new THREE.BoxGeometry(seg.median_width_m, 0.28, len + 0.3), this.medianMat);
        med.position.set(mx, my + 0.14, mz);
        med.rotation.order = 'YXZ';
        med.rotation.y = yaw;
        med.rotation.x = pitch;
        group.add(med);
      }

      // Street lamps every 6th segment (~30m)
      if (i % 6 === 0 && !seg.is_roundabout) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 7.2, 6), this.poleMat);
        pole.position.set(mx, my + 3.6, mz);
        group.add(pole);
      }
    }

    // 2. Pedestrian sidewalks
    for (const sw of chunk.pedestrian_walkways) {
      const dx = sw.p1[0] - sw.p0[0];
      const dz = sw.p1[2] - sw.p0[2];
      const len = Math.max(0.5, Math.hypot(dx, dz));
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw.width_m, 0.36, len + 0.3), this.sidewalkMat);
      mesh.position.set((sw.p0[0] + sw.p1[0]) * 0.5, (sw.p0[1] + sw.p1[1]) * 0.5 - 0.18, (sw.p0[2] + sw.p1[2]) * 0.5);
      mesh.rotation.y = Math.atan2(dx, dz);
      group.add(mesh);
    }

    // 3. Sana'ani stone buildings with Arabic shopfronts
    for (const b of chunk.buildings) {
      const xs = b.footprint_enu.map((p) => p[0]);
      const zs = b.footprint_enu.map((p) => p[1]);
      const w = Math.max(6, Math.max(...xs) - Math.min(...xs));
      const d = Math.max(6, Math.max(...zs) - Math.min(...zs));
      const cx = (Math.min(...xs) + Math.max(...xs)) * 0.5;
      const cz = (Math.min(...zs) + Math.max(...zs)) * 0.5;

      const facadeTex = createSanaaFacadeTexture(b.sign_text, b.ground_shop_type);
      const facadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, roughness: 0.88 });
      const mats = [facadeMat, facadeMat, this.roofMat, this.roofMat, facadeMat, facadeMat];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, b.height_m, d), mats);
      mesh.position.set(cx, b.base_y + b.height_m * 0.5, cz);
      mesh.rotation.y = b.facade_yaw_rad;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // 4. Real Sana'a POIs (Fuel stations, KHO Garage, Al-Saleh Mosque)
    for (const poi of chunk.pois) {
      group.add(this.buildPoiLandmark(poi));
    }

    return group;
  }

  private buildPoiLandmark(poi: PoiRecord): THREE.Group {
    const g = new THREE.Group();
    g.position.set(poi.position_enu[0], poi.position_enu[1], poi.position_enu[2]);
    g.rotation.y = poi.yaw_rad;

    if (poi.category === 'fuel_station') {
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4 });
      const pillarMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
      const pumpMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 });
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(14, 1.3, 18), canopyMat);
      canopy.position.set(16, 6.2, 0);
      g.add(canopy);
      for (const pz of [-6, 6]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.2, 0.9), pillarMat);
        pillar.position.set(16, 3.1, pz);
        g.add(pillar);
        const pump = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.0, 0.9), pumpMat);
        pump.position.set(16, 1.0, pz + 2.2);
        g.add(pump);
      }
      const signMat = new THREE.MeshBasicMaterial({ map: createBannerTexture(poi.name_ar, '#1e3a8a', '#ffffff') });
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.3, 12), signMat);
      sign.position.set(8.9, 6.2, 0);
      g.add(sign);
    } else if (poi.category === 'landmark_mosque') {
      const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe7d9be, roughness: 0.8 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.65, roughness: 0.3 });
      const hall = new THREE.Mesh(new THREE.BoxGeometry(44, 15, 36), stoneMat);
      hall.position.set(32, 7.5, 0);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(11, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), goldMat);
      dome.position.set(32, 15, 0);
      g.add(hall, dome);
      for (const [mx, mz] of [[14, -14], [14, 14], [50, -14], [50, 14]]) {
        const minaret = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 38, 10), stoneMat);
        minaret.position.set(mx, 19, mz);
        g.add(minaret);
      }
    } else {
      const color = poi.category === 'pharmacy' ? '#047857' : poi.category === 'garage' ? '#b91c1c' : '#1e293b';
      const signMat = new THREE.MeshBasicMaterial({ map: createBannerTexture(poi.name_ar, color, '#ffffff') });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 4.5, 6), this.poleMat);
      post.position.set(11.5, 2.25, 0);
      const board = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.3, 0.2), signMat);
      board.position.set(11.5, 4.5, 0);
      g.add(post, board);
    }
    return g;
  }
}
