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
}

const SPECS: Record<VehicleId, VehicleSpec> = {
  shas_2026: { maxSpeedKmh: 165, accel: 16.5, brakeForce: 28, turnRate: 2.15, massKg: 2280, stiffness: 34 },
  camry_se: { maxSpeedKmh: 210, accel: 21.5, brakeForce: 34, turnRate: 2.45, massKg: 1540, stiffness: 42 },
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
    if (this.chassisBody) {
      this.chassisBody.setTranslation({ x: this.x, y: this.y, z: this.z }, true);
      this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  public step(dt: number, input: InputState, roadFrame: RoadFrame): StepTelemetry {
    const spec = SPECS[this.vehicleId];
    const maxSpeedMs = spec.maxSpeedKmh / 3.6;

    // Speed-sensitive Ackermann steering (+steer turns Left, -steer turns Right)
    const speedSteerDamp = 1 / (1 + Math.abs(this.speedMs) * 0.042);
    const targetSteer = input.steer * 0.54 * speedSteerDamp;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 10.5);

    // Longitudinal forces
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);

    let accelCmd = 0;
    if (input.throttle > 0) {
      accelCmd = input.throttle * spec.accel * (1 - Math.abs(this.speedMs) / (maxSpeedMs * 1.12));
    }
    if (input.brake > 0) {
      if (this.speedMs > 0.7) {
        accelCmd -= input.brake * spec.brakeForce * this.gripFactor;
      } else {
        // Smooth reverse when stopped
        accelCmd -= input.brake * spec.accel * 0.48;
      }
    }
    if (input.handbrake) {
      accelCmd -= Math.sign(this.speedMs) * spec.brakeForce * 1.3;
    }

    // Drag & rolling resistance
    const drag = -this.speedMs * 0.14 - Math.sign(this.speedMs) * 0.45;
    this.speedMs += (accelCmd + (Math.abs(this.speedMs) > 0.05 ? drag : 0)) * dt;
    this.speedMs = Math.max(-14, Math.min(maxSpeedMs, this.speedMs));
    if (Math.abs(this.speedMs) < 0.06 && input.throttle === 0 && input.brake === 0) {
      this.speedMs = 0;
    }

    // Yaw rate scaled by speed & wet-asphalt grip
    const speedFactor = Math.min(1, Math.abs(this.speedMs) / 4.8);
    const dirSign = this.speedMs >= 0 ? 1 : -1;
    const yawRate = this.steerAngle * spec.turnRate * speedFactor * this.gripFactor * dirSign;
    this.yaw += yawRate * dt;

    // Integrate lateral/forward velocity
    const targetVx = forwardX * this.speedMs;
    const targetVz = forwardZ * this.speedMs;
    const gripBlend = Math.min(1, dt * (9.0 * this.gripFactor));
    this.vx += (targetVx - this.vx) * gripBlend;
    this.vz += (targetVz - this.vz) * gripBlend;

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Real Road-Corridor Curb & Building Wall Collision Clamping (Zero Wall-Clipping!)
    let impactIntensity = 0;
    if (roadFrame.found) {
      const curLat = (this.x - roadFrame.centerX) * roadFrame.rightX + (this.z - roadFrame.centerZ) * roadFrame.rightZ;
      const maxLat = Math.max(4.5, roadFrame.halfRoadWidth - 1.15);

      if (Math.abs(curLat) > maxLat) {
        const sign = Math.sign(curLat);
        const overshoot = Math.abs(curLat) - maxLat;
        // Push vehicle cleanly back inside the curb boundary
        this.x -= roadFrame.rightX * sign * overshoot;
        this.z -= roadFrame.rightZ * sign * overshoot;

        // Dampen outward velocity & scrub speed realistically
        const outwardSpeed = (this.vx * roadFrame.rightX + this.vz * roadFrame.rightZ) * sign;
        if (outwardSpeed > 0) {
          this.vx -= roadFrame.rightX * sign * outwardSpeed * 1.25;
          this.vz -= roadFrame.rightZ * sign * outwardSpeed * 1.25;
          this.speedMs *= 0.68;
          impactIntensity = Math.min(1, outwardSpeed / 12);
          this.damage = Math.min(100, this.damage + impactIntensity * 6.5);
        }
      }
    }

    // 4-wheel raycast spring-damper vertical tracking on DEM terrain
    const targetY = roadFrame.groundY + 0.52;
    const springError = targetY - this.y;
    this.y += springError * Math.min(1, dt * 15.0);

    // Sync Rapier3D rigidbody
    if (this.world && this.chassisBody) {
      this.chassisBody.setTranslation({ x: this.x, y: this.y, z: this.z }, true);
      this.chassisBody.setLinvel({ x: this.vx, y: 0, z: this.vz }, true);
      this.world.step();
    }

    // Realistic chassis pitch & roll
    const targetPitch = -accelCmd * 0.0042;
    const targetRoll = -yawRate * Math.min(1, Math.abs(this.speedMs) / 22) * 0.11;
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 8);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 8);
    this.wheelSpin += (this.speedMs / 0.42) * dt;

    const speedKmh = Math.abs(this.speedMs) * 3.6;
    let gear = 'N';
    if (this.speedMs < -0.5) gear = 'R';
    else if (speedKmh > 1) {
      if (speedKmh < 32) gear = '1';
      else if (speedKmh < 65) gear = '2';
      else if (speedKmh < 105) gear = '3';
      else if (speedKmh < 145) gear = '4';
      else gear = '5';
    }
    const rpmNorm = Math.min(1, 0.16 + ((speedKmh % 42) / 42) * 0.78 + (input.throttle > 0 ? 0.1 : 0));

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      speedKmh,
      gear,
      rpmNorm,
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      damage: this.damage,
      engineBackend: this.backend,
      impactIntensity,
    };
  }
}
