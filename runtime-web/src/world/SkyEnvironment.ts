import * as THREE from 'three';
import type { TimeMode, WeatherMode } from '../types/world';

/**
 * Procedural Sana'a Atmospheric Sky Dome + PMREM IBL Reflections +
 * 3D Distant Highland Mountain Basin (Jabal Nuqum & Jabal Ayban).
 * Single-draw-call mountain ring + shader sky dome keeps mobile WebGL < 100 draw calls.
 */
export class SkyEnvironment {
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly skyUniforms: {
    topColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    bottomColor: { value: THREE.Color };
  };
  private readonly skyMesh: THREE.Mesh;
  private readonly mountainRing: THREE.Mesh;
  private readonly mountainMat: THREE.MeshStandardMaterial;
  private currentEnvRT: THREE.WebGLRenderTarget | null = null;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x2563eb) },
      horizonColor: { value: new THREE.Color(0xbae6fd) },
      bottomColor: { value: new THREE.Color(0xc2b296) },
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = vWorldPos.y;
          vec3 col = h >= 0.0
            ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.58))
            : mix(horizonColor, bottomColor, pow(clamp(-h * 3.0, 0.0, 1.0), 0.7));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(620, 24, 16), skyMat);
    this.skyMesh.renderOrder = -2;
    this.scene.add(this.skyMesh);

    // 3D Sana'a Highland Mountains Ring (Jabal Nuqum east, Jabal Ayban west)
    this.mountainMat = new THREE.MeshStandardMaterial({
      color: 0x8d7b68,
      roughness: 0.96,
      metalness: 0.02,
      flatShading: true,
    });
    this.mountainRing = new THREE.Mesh(this.createMountainRingGeometry(520, 96), this.mountainMat);
    this.scene.add(this.mountainRing);

    this.apply('day', 'partly_cloudy');
  }

  private createMountainRingGeometry(radius: number, segs: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Iconic Sana'a mountain silhouette: Jabal Nuqum peak (East +X), Ayban (West -X)
      const peak =
        34 +
        Math.sin(a * 3.0 + 0.4) * 26 +
        Math.cos(a * 7.0 - 0.8) * 14 +
        Math.sin(a * 13.0) * 7 +
        Math.max(0, ca) * 28; // Taller Nuqum ridge to the East

      // Base ring vertex
      positions.push(ca * radius, -18, sa * radius);
      // Ridge peak vertex
      positions.push(ca * (radius * 0.92), peak, sa * (radius * 0.92));
    }

    for (let i = 0; i < segs; i++) {
      const b0 = i * 2;
      const t0 = b0 + 1;
      const b1 = (i + 1) * 2;
      const t1 = b1 + 1;
      // Inward-facing triangles
      indices.push(b0, t0, b1);
      indices.push(t0, t1, b1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  public apply(time: TimeMode, weather: WeatherMode): void {
    const fogDensity = weather === 'fog' ? 0.0072 : weather === 'rain' ? 0.0038 : 0.0017;

    if (time === 'night') {
      this.skyUniforms.topColor.value.setHex(0x020617);
      this.skyUniforms.horizonColor.value.setHex(0x1e293b);
      this.skyUniforms.bottomColor.value.setHex(0x0f172a);
      this.mountainMat.color.setHex(0x1e293b);
      this.scene.fog = new THREE.FogExp2(0x0f172a, fogDensity);
    } else if (time === 'sunset') {
      this.skyUniforms.topColor.value.setHex(0x312e81);
      this.skyUniforms.horizonColor.value.setHex(0xfb923c);
      this.skyUniforms.bottomColor.value.setHex(0x9a6b4c);
      this.mountainMat.color.setHex(0x7c5848);
      this.scene.fog = new THREE.FogExp2(0xfdba74, fogDensity);
    } else if (weather === 'rain') {
      this.skyUniforms.topColor.value.setHex(0x475569);
      this.skyUniforms.horizonColor.value.setHex(0x94a3b8);
      this.skyUniforms.bottomColor.value.setHex(0x78716c);
      this.mountainMat.color.setHex(0x64748b);
      this.scene.fog = new THREE.FogExp2(0x94a3b8, fogDensity);
    } else {
      this.skyUniforms.topColor.value.setHex(0x1d4ed8);
      this.skyUniforms.horizonColor.value.setHex(0xbae6fd);
      this.skyUniforms.bottomColor.value.setHex(0xc2b296);
      this.mountainMat.color.setHex(0x9a846b);
      this.scene.fog = new THREE.FogExp2(0xbfdbfe, fogDensity);
    }

    this.rebuildPmrem(time);
  }

  private rebuildPmrem(time: TimeMode): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const skyCol = time === 'night' ? 0x1e293b : time === 'sunset' ? 0xfb923c : 0xbae6fd;
    const gndCol = time === 'night' ? 0x0f172a : 0xc2b296;
    const sunCol = time === 'night' ? 0x94a3b8 : time === 'sunset' ? 0xfef08a : 0xffffff;

    const sGeo = new THREE.SphereGeometry(40, 14, 10);
    const sMat = new THREE.MeshBasicMaterial({ color: skyCol, side: THREE.BackSide });
    envScene.add(new THREE.Mesh(sGeo, sMat));

    const dGeo = new THREE.CircleGeometry(38, 14);
    const dMat = new THREE.MeshBasicMaterial({ color: gndCol, side: THREE.DoubleSide });
    const disk = new THREE.Mesh(dGeo, dMat);
    disk.rotation.x = -Math.PI / 2;
    disk.position.y = -2;
    envScene.add(disk);

    const oGeo = new THREE.SphereGeometry(4, 10, 10);
    const oMat = new THREE.MeshBasicMaterial({ color: sunCol });
    const orb = new THREE.Mesh(oGeo, oMat);
    orb.position.set(16, time === 'sunset' ? 8 : 26, 12);
    envScene.add(orb);

    const nextRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = nextRT.texture;
    if (this.currentEnvRT) this.currentEnvRT.dispose();
    this.currentEnvRT = nextRT;

    sGeo.dispose();
    sMat.dispose();
    dGeo.dispose();
    dMat.dispose();
    oGeo.dispose();
    oMat.dispose();
    pmrem.dispose();
  }

  public followPlayer(x: number, groundY: number, z: number): void {
    this.skyMesh.position.set(x, groundY, z);
    this.mountainRing.position.set(x, groundY, z);
  }
}
