import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ChunkStreamer } from './ChunkStreamer';

interface TrafficAgent {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  x: number;
  y: number;
  z: number;
  yaw: number;
  speedMs: number;
  laneSign: 1 | -1; // +1 = right-hand going toward Al-Sabeen, -1 = oncoming toward Hizyaz
  laneOffset: number;
  wheelSpin: number;
}

export interface TrafficHit {
  hit: boolean;
  nx: number;
  nz: number;
}

/**
 * Lightweight Phase 2 Yemeni AI Traffic System (HiAce Minibuses + Sana'a Yellow Taxis)
 * Loads .glb templates ONCE and recycles 7 pooled agents around the player with wheel rotation.
 */
export class TrafficManager {
  private readonly scene: THREE.Scene;
  private readonly agents: TrafficAgent[] = [];
  private ready = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public async init(streamer: ChunkStreamer, startX: number, startZ: number): Promise<void> {
    const loader = new GLTFLoader();
    const templates: THREE.Object3D[] = [];

    for (const model of ['hiace_bus', 'sanaa_taxi']) {
      try {
        const gltf = await loader.loadAsync(`./assets/vehicles/${model}.glb`);
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = obj.name === 'body_paint' || obj.name.startsWith('body');
            obj.receiveShadow = true;
          }
        });
        templates.push(gltf.scene);
      } catch {
        // Skip unavailable model cleanly
      }
    }

    if (templates.length === 0) return;

    const segs = streamer.getActiveRoadSegments();
    if (segs.length === 0) return;

    const count = 7;
    for (let i = 0; i < count; i++) {
      const tpl = templates[i % templates.length];
      const clone = tpl.clone(true);
      const root = new THREE.Group();
      root.add(clone);

      const wheels: THREE.Object3D[] = [];
      clone.traverse((obj) => {
        if (obj.name.startsWith('wheel_')) wheels.push(obj);
      });

      const laneSign: 1 | -1 = i % 2 === 0 ? -1 : 1;
      const laneOffset = laneSign === 1 ? 6.4 : -5.6;
      const speedMs = laneSign === 1 ? 9.5 + (i % 3) * 2.2 : 11.5 + (i % 3) * 2.4;

      const agent: TrafficAgent = {
        root,
        wheels,
        x: startX,
        y: 0,
        z: startZ,
        yaw: 0,
        speedMs,
        laneSign,
        laneOffset,
        wheelSpin: 0,
      };
      this.placeAgentNear(agent, streamer, startX, startZ, 45 + i * 28);
      this.scene.add(root);
      this.agents.push(agent);
    }
    this.ready = true;
  }

  private placeAgentNear(
    agent: TrafficAgent,
    streamer: ChunkStreamer,
    refX: number,
    refZ: number,
    aheadDist: number
  ): void {
    const segs = streamer.getActiveRoadSegments();
    if (segs.length === 0) return;

    // Pick a road segment roughly aheadDist away from player
    let bestSeg = segs[0];
    let bestErr = Infinity;
    for (const s of segs) {
      if (s.is_roundabout) continue;
      const mx = (s.p0[0] + s.p1[0]) * 0.5;
      const mz = (s.p0[2] + s.p1[2]) * 0.5;
      const d = Math.hypot(mx - refX, mz - refZ);
      if (d < 38) continue;
      const err = Math.abs(d - aheadDist);
      if (err < bestErr) {
        bestErr = err;
        bestSeg = s;
      }
    }

    const dx = bestSeg.p1[0] - bestSeg.p0[0];
    const dz = bestSeg.p1[2] - bestSeg.p0[2];
    const len = Math.max(0.001, Math.hypot(dx, dz));
    const fwdX = dx / len;
    const fwdZ = dz / len;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    agent.x = (bestSeg.p0[0] + bestSeg.p1[0]) * 0.5 + rightX * agent.laneOffset;
    agent.z = (bestSeg.p0[2] + bestSeg.p1[2]) * 0.5 + rightZ * agent.laneOffset;
    agent.y = (bestSeg.p0[1] + bestSeg.p1[1]) * 0.5;
    const dirX = fwdX * agent.laneSign;
    const dirZ = fwdZ * agent.laneSign;
    agent.yaw = Math.atan2(-dirX, -dirZ);
  }

  public update(dt: number, streamer: ChunkStreamer, playerX: number, playerZ: number): TrafficHit {
    if (!this.ready) return { hit: false, nx: 0, nz: 0 };

    let hitResult: TrafficHit = { hit: false, nx: 0, nz: 0 };

    for (const a of this.agents) {
      const frame = streamer.queryRoadFrameAt(a.x, a.z);
      if (frame.found) {
        const dirX = frame.forwardX * a.laneSign;
        const dirZ = frame.forwardZ * a.laneSign;
        const targetYaw = Math.atan2(-dirX, -dirZ);
        a.yaw = targetYaw;

        // Keep agent centered in its assigned lane
        const targetX = frame.centerX + frame.rightX * a.laneOffset;
        const targetZ = frame.centerZ + frame.rightZ * a.laneOffset;
        a.x += (dirX * a.speedMs + (targetX - a.x) * 2.5) * dt;
        a.z += (dirZ * a.speedMs + (targetZ - a.z) * 2.5) * dt;
        a.y = frame.groundY;
      }

      // Recycle distant traffic cleanly ahead of the player
      const distToPlayer = Math.hypot(a.x - playerX, a.z - playerZ);
      if (distToPlayer > 235 || a.z > -1.5) {
        this.placeAgentNear(a, streamer, playerX, playerZ, 155 + Math.random() * 55);
      }

      // Check collision with player vehicle
      if (distToPlayer < 3.1 && distToPlayer > 0.01) {
        hitResult = {
          hit: true,
          nx: (playerX - a.x) / distToPlayer,
          nz: (playerZ - a.z) / distToPlayer,
        };
      }

      a.wheelSpin += (a.speedMs / 0.38) * dt;
      a.root.position.set(a.x, a.y, a.z);
      a.root.rotation.set(0, a.yaw, 0);
      for (const w of a.wheels) {
        w.rotation.x = -a.wheelSpin;
      }
    }

    return hitResult;
  }
}
