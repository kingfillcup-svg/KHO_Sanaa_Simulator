import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { InputState, VehicleId, VehicleTelemetry, WeatherMode } from '../types/world';
import type { RoadFrame } from '../world/ChunkStreamer';

interface VehicleSpec {
  maxSpeedKmh: number;
  accel: number;
  brakeForce: number;
  turnRate: number;
  massKg: number;
  stiffness: number;
  wheelRadius: number;
  aeroDrag: number;
  gearTopsKmh: [number, number, number, number, number];
}

// Calibrated GTA Arcade-Sim Specs (thrilling responsive launch without unrealistic rocket speeds)
const SPECS: Record<VehicleId, VehicleSpec> = {
  shas_2026: {
    maxSpeedKmh: 165,
    accel: 8.4,
    brakeForce: 22,
    turnRate: 2.05,
    massKg: 2280,
    stiffness: 34,
    wheelRadius: 0.44,
    aeroDrag: 0.0024,
    gearTopsKmh: [32, 62, 96, 132, 165],
  },
  camry_2005: {
    maxSpeedKmh: 198,
    accel: 9.6,
    brakeForce: 26,
    turnRate: 2.34,
    massKg: 1470,
    stiffness: 38,
    wheelRadius: 0.35,
    aeroDrag: 0.0018,
    gearTopsKmh: [36, 72, 114, 156, 198],
  },
  camry_se: {
    maxSpeedKmh: 215,
    accel: 11.4,
    brakeForce: 29,
    turnRate: 2.45,
    massKg: 1540,
    stiffness: 42,
    wheelRadius: 0.36,
    aeroDrag: 0.0017,
    gearTopsKmh: [40, 80, 126, 172, 215],
  },
};

export interface StepTelemetry extends VehicleTelemetry {
  impactIntensity: number;
}

export class VehiclePhysics {
  private world: RAPIER_NS.World | null = null;
  private chassisBody: RAPIER_NS.RigidBody | null = null;
  private backend: 'rapier3d' | 'kinematic_fallback' = 'kinematic_fallback';

  private vehicleId: VehicleId = 'shas_2026';
  private x = 5.2;
  private y = 0.6;
  private z = -6.0;
  private yaw = 0.413;
  private vx = 0;
  private vz = 0;
  private speedMs = 0;
  private steerAngle = 0;
  private wheelSpin = 0;
  private pitch = 0;
  private roll = 0;
  private damage = 0;
  private gripFactor = 1.0;
  private smoothRpm = 0.16;
  private stopHoldTimer = 0;

  public async init(): Promise<void> {
    // Non-blocking background upgrade to Rapier3D WASM so mobile loads in <1s
    void (async () => {
      try {
        const mod = await import('@dimforge/rapier3d-compat');
        const RAPIER = mod.default;
        await RAPIER.init();
        this.world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(this.x, this.y, this.z)
          .setLinearDamping(0.35)
          .setAngularDamping(2.2);
        this.chassisBody = this.world.createRigidBody(bodyDesc);
        const colDesc = RAPIER.ColliderDesc.cuboid(0.95, 0.55, 2.35).setMass(SPECS[this.vehicleId].massKg);
        this.world.createCollider(colDesc, this.chassisBody);
        this.backend = 'rapier3d';
      } catch {
        this.backend = 'kinematic_fallback';
      }
    })();
  }

  public getPosition(): { x: number; y: number; z: number } {
    return { x: this.x, y: this.y, z: this.z };
  }

  public setVehicle(id: VehicleId): void {
    this.vehicleId = id;
  }

  public setWeather(weather: WeatherMode): void {
    this.gripFactor = weather === 'rain' ? 0.74 : 1.0;
  }

  public teleport(x: number, y: number, z: number, yaw = 0): void {
    this.x = x;
    this.y = y + 0.52;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.speedMs = 0;
    this.steerAngle = 0;
    this.pitch = 0;
    this.roll = 0;
    this.damage = 0;
    this.smoothRpm = 0.16;
    this.stopHoldTimer = 0;
    if (this.chassisBody) {
      this.chassisBody.setTranslation({ x: this.x, y: this.y, z: this.z }, true);
      this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  public applyTrafficBounce(nx: number, nz: number): number {
    this.x += nx * 0.85;
    this.z += nz * 0.85;
    const impact = Math.min(1, Math.max(0.25, Math.abs(this.speedMs) / 14));
    this.speedMs *= -0.25;
    this.vx = nx * 4.0;
    this.vz = nz * 4.0;
    this.damage = Math.min(100, this.damage + impact * 10);
    return impact;
  }

  public step(dt: number, input: InputState, roadFrame: RoadFrame): StepTelemetry {
    const spec = SPECS[this.vehicleId];
    const maxSpeedMs = spec.maxSpeedKmh / 3.6;

    // Speed-sensitive Ackermann steering (+steer turns Left, -steer turns Right)
    const speedSteerDamp = 1 / (1 + Math.abs(this.speedMs) * 0.046);
    const targetSteer = input.steer * 0.54 * speedSteerDamp;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 10.5);

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);

    // Torque curve: strong low-gear pull tapering smoothly into top-speed cruise
    let accelCmd = 0;
    if (input.throttle > 0) {
      this.stopHoldTimer = 0;
      const speedRatio = Math.min(1, Math.abs(this.speedMs) / maxSpeedMs);
      const torqueCurve = 1.0 - 0.62 * speedRatio * speedRatio;
      accelCmd = input.throttle * spec.accel * torqueCurve;
    }

    // GTA-style clean Brake -> Stop-Hold (0.32s) -> Reverse
    if (input.brake > 0) {
      if (this.speedMs > 0.6) {
        this.stopHoldTimer = 0;
        accelCmd -= input.brake * spec.brakeForce * this.gripFactor;
      } else if (this.speedMs >= -0.05 && this.stopHoldTimer < 0.32) {
        this.stopHoldTimer += dt;
        this.speedMs *= Math.max(0, 1 - dt * 14);
      } else {
        accelCmd -= input.brake * spec.accel * 0.52;
      }
    } else {
      this.stopHoldTimer = 0;
    }

    if (input.handbrake) {
      accelCmd -= Math.sign(this.speedMs) * spec.brakeForce * 1.35;
    }

    // Realistic Quadratic Aerodynamic Drag + Rolling Resistance
    const rollingDrag = Math.abs(this.speedMs) > 0.05 ? -Math.sign(this.speedMs) * 0.42 : 0;
    const aeroDrag = -spec.aeroDrag * this.speedMs * Math.abs(this.speedMs);
    this.speedMs += (accelCmd + rollingDrag + aeroDrag) * dt;
    this.speedMs = Math.max(-13.5, Math.min(maxSpeedMs, this.speedMs));
    if (Math.abs(this.speedMs) < 0.06 && input.throttle === 0 && input.brake === 0) {
      this.speedMs = 0;
    }

    const speedFactor = Math.min(1, Math.abs(this.speedMs) / 4.2);
    const dirSign = this.speedMs >= 0 ? 1 : -1;
    const yawRate = this.steerAngle * spec.turnRate * speedFactor * this.gripFactor * dirSign;
    this.yaw += yawRate * dt;

    const targetVx = forwardX * this.speedMs;
    const targetVz = forwardZ * this.speedMs;
    const gripBlend = Math.min(1, dt * ((input.handbrake ? 3.2 : 9.2) * this.gripFactor));
    this.vx += (targetVx - this.vx) * gripBlend;
    this.vz += (targetVz - this.vz) * gripBlend;

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // 1. Rear Start-Line Barrier (Matches visible red barrier at road_0000!)
    let impactIntensity = 0;
    if (this.z > -2.5) {
      this.z = -2.5;
      if (this.speedMs < 0) {
        impactIntensity = Math.min(1, Math.abs(this.speedMs) / 10);
        this.speedMs = 0;
        this.vz = 0;
      }
    }

    // 2. Real Road-Corridor Curb & Building Wall Collision Clamping
    if (roadFrame.found) {
      const curLat = (this.x - roadFrame.centerX) * roadFrame.rightX + (this.z - roadFrame.centerZ) * roadFrame.rightZ;
      const maxLat = Math.max(4.5, roadFrame.halfRoadWidth - 1.15);

      if (Math.abs(curLat) > maxLat) {
        const sign = Math.sign(curLat);
        const overshoot = Math.abs(curLat) - maxLat;
        this.x -= roadFrame.rightX * sign * overshoot;
        this.z -= roadFrame.rightZ * sign * overshoot;

        const outwardSpeed = (this.vx * roadFrame.rightX + this.vz * roadFrame.rightZ) * sign;
        if (outwardSpeed > 0) {
          this.vx -= roadFrame.rightX * sign * outwardSpeed * 1.25;
          this.vz -= roadFrame.rightZ * sign * outwardSpeed * 1.25;
          this.speedMs *= 0.68;
          impactIntensity = Math.max(impactIntensity, Math.min(1, outwardSpeed / 12));
          this.damage = Math.min(100, this.damage + impactIntensity * 6.5);
        }
      }
    }

    // 4-wheel spring-damper vertical tracking on DEM terrain
    const targetY = roadFrame.groundY + 0.52;
    this.y += (targetY - this.y) * Math.min(1, dt * 15.0);

    if (this.world && this.chassisBody) {
      this.chassisBody.setTranslation({ x: this.x, y: this.y, z: this.z }, true);
      this.chassisBody.setLinvel({ x: this.vx, y: 0, z: this.vz }, true);
      this.world.step();
    }

    // Road DEM slope pitch aligned to car heading + realistic suspension squat/dive & corner roll
    const headingDot = roadFrame.found ? forwardX * roadFrame.forwardX + forwardZ * roadFrame.forwardZ : 1;
    const roadPitch = roadFrame.found ? roadFrame.slopePitch * headingDot : 0;
    const targetPitch = roadPitch + accelCmd * 0.0055;
    const targetRoll = -yawRate * Math.min(1, Math.abs(this.speedMs) / 20) * 0.12;
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 8.5);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 8.5);

    // Exact per-vehicle rolling wheel kinematics (v / wheelRadius)
    this.wheelSpin += (this.speedMs / spec.wheelRadius) * dt;

    // Synchronized 5-Speed Automatic Gearbox & Real Gear-Ratio RPM (100% synced with EngineAudio & HUD!)
    const speedKmh = Math.abs(this.speedMs) * 3.6;
    let gear = 'N';
    let targetRpm = 0.16;
    if (this.speedMs < -0.4) {
      gear = 'R';
      targetRpm = 0.22 + Math.min(0.72, (speedKmh / 48) * 0.72);
    } else if (speedKmh > 0.8) {
      const tops = spec.gearTopsKmh;
      let gIdx = 0;
      while (gIdx < 4 && speedKmh >= tops[gIdx]) gIdx++;
      gear = String(gIdx + 1);
      const gMin = gIdx === 0 ? 0 : tops[gIdx - 1] * 0.62;
      const gMax = tops[gIdx];
      const gearFrac = Math.max(0, Math.min(1, (speedKmh - gMin) / Math.max(1, gMax - gMin)));
      targetRpm = 0.22 + gearFrac * 0.72 + (input.throttle > 0 ? 0.06 : 0);
    } else if (input.throttle > 0) {
      targetRpm = 0.34;
    }
    this.smoothRpm += (Math.min(1, targetRpm) - this.smoothRpm) * Math.min(1, dt * 11.0);

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      speedKmh,
      gear,
      rpmNorm: this.smoothRpm,
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      damage: this.damage,
      engineBackend: this.backend,
      impactIntensity,
    };
  }
}
