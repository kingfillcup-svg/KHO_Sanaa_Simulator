import * as THREE from 'three';
import type { TimeMode, WeatherMode } from '../types/world';

/**
 * Phase 3A AAA Atmospheric & Horizon System for Sana'a Highland Basin:
 * 1. Procedural Rayleigh/Mie Sky Dome with glowing sun disc, sunset twilight band & night stars (1 DC)
 * 2. Animated Multi-Octave FBM Volumetric-Style Cloud Dome drifting in real time (1 DC)
 * 3. 3-Layer Sculpted 3D Sana'a Mountain Basin (Foothills + Mid-Ridges + Jabal Nuqum & Jabal Ayban)
 *    with geological basalt/ochre strata, directional sunlight & height-aware aerial perspective (1 DC)
 * 4. Rich Gradient PMREM IBL Environment Reflections with zero-leak RenderTarget disposal.
 *
 * Total Draw Calls: 3 (strictly within Phase 3A <= 6 DC hard gate).
 */
export class SkyEnvironment {
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;

  private readonly sunDir = new THREE.Vector3(0.55, 0.62, 0.56).normalize();

  private readonly skyUniforms: {
    uTopColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunGlow: { value: number };
    uStarOpacity: { value: number };
  };

  private readonly cloudUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uCloudLight: { value: THREE.Color };
    uCloudShadow: { value: THREE.Color };
    uCoverage: { value: number };
    uOpacity: { value: number };
  };

  private readonly mountainUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uAmbientColor: { value: THREE.Color };
    uHazeColor: { value: THREE.Color };
    uHazeStrength: { value: number };
    uTint: { value: THREE.Color };
  };

  private readonly skyMesh: THREE.Mesh;
  private readonly cloudMesh: THREE.Mesh;
  private readonly mountainMesh: THREE.Mesh;
  private currentEnvRT: THREE.WebGLRenderTarget | null = null;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    // 1. Procedural Atmospheric Sky Dome (radius 2600m — safely inside camera.far = 3000m)
    this.skyUniforms = {
      uTopColor: { value: new THREE.Color(0x164ea6) },
      uMidColor: { value: new THREE.Color(0x4b93e6) },
      uHorizonColor: { value: new THREE.Color(0xdfeaf5) },
      uBottomColor: { value: new THREE.Color(0xbba689) },
      uSunDir: { value: this.sunDir.clone() },
      uSunColor: { value: new THREE.Color(0xfff4d6) },
      uSunGlow: { value: 1.0 },
      uStarOpacity: { value: 0.0 },
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunGlow;
        uniform float uStarOpacity;
        varying vec3 vDir;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = dir.y;
          vec3 col;
          if (h >= 0.0) {
            float t1 = smoothstep(0.0, 0.24, h);
            float t2 = smoothstep(0.18, 0.85, h);
            col = mix(uHorizonColor, uMidColor, t1);
            col = mix(col, uTopColor, t2);
          } else {
            col = mix(uHorizonColor, uBottomColor, pow(max(clamp(-h * 3.2, 0.0, 1.0), 0.0001), 0.65));
          }

          // Mie scattering solar aureole + crisp glowing sun disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(max(sunDot, 0.0001), 7.0) * 0.32 * uSunGlow;
          float glow = pow(max(sunDot, 0.0001), 48.0) * 0.55 * uSunGlow;
          float disc = smoothstep(0.9986, 0.9994, sunDot) * 1.45 * uSunGlow;
          col += uSunColor * (halo + glow + disc);

          // Crisp Sana'a highland night stars
          if (uStarOpacity > 0.01 && h > 0.05) {
            vec3 cell = floor(dir * 260.0);
            float n = hash31(cell);
            if (n > 0.9965) {
              float twinkle = smoothstep(0.9965, 1.0, n);
              col += vec3(0.85, 0.92, 1.0) * twinkle * uStarOpacity * smoothstep(0.05, 0.28, h);
            }
          }

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 20), skyMat);
    this.skyMesh.renderOrder = -3;
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // 2. Animated Multi-Octave FBM Cloud Dome (1 draw call, zero external textures)
    this.cloudUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: this.sunDir.clone() },
      uCloudLight: { value: new THREE.Color(0xffffff) },
      uCloudShadow: { value: new THREE.Color(0x94adc9) },
      uCoverage: { value: 0.48 },
      uOpacity: { value: 0.88 },
    };

    const cloudMat = new THREE.ShaderMaterial({
      uniforms: this.cloudUniforms,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uCloudLight;
        uniform vec3 uCloudShadow;
        uniform float uCoverage;
        uniform float uOpacity;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float amp = 0.52;
          for (int i = 0; i < 4; i++) {
            v += amp * noise(p);
            p = p * 2.06 + vec2(17.1, 31.7);
            amp *= 0.48;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          if (dir.y < 0.025) discard;

          // Project dome direction onto planar cloud ceiling for natural perspective
          vec2 uv = dir.xz / (dir.y + 0.16) * 1.15;
          uv += vec2(uTime * 0.011, uTime * 0.004);

          float base = fbm(uv);
          float detail = fbm(uv * 2.4 - vec2(uTime * 0.008, 0.0));
          float density = base * 0.72 + detail * 0.28;

          float thresh = 1.0 - uCoverage;
          float cloud = smoothstep(thresh, thresh + 0.26, density);
          if (cloud < 0.01) discard;

          // Self-shadowing & sun-edge silver lining
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float lit = clamp(0.45 + (density - thresh) * 1.15 + pow(max(sunDot, 0.0001), 5.0) * 0.45, 0.0, 1.0);
          vec3 col = mix(uCloudShadow, uCloudLight, lit);

          // Soft horizon fade so clouds blend gently behind Jabal Nuqum & Ayban
          float horizonFade = smoothstep(0.025, 0.22, dir.y);
          gl_FragColor = vec4(col, cloud * horizonFade * uOpacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(2350, 28, 16), cloudMat);
    this.cloudMesh.renderOrder = -2;
    this.cloudMesh.frustumCulled = false;
    this.scene.add(this.cloudMesh);

    // 3. 3-Layer Sculpted 3D Sana'a Highland Mountain Basin (Merged into 1 single draw call!)
    this.mountainUniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uSunColor: { value: new THREE.Color(0xfff1d6) },
      uAmbientColor: { value: new THREE.Color(0x7d92ab) },
      uHazeColor: { value: new THREE.Color(0xd5e2ee) },
      uHazeStrength: { value: 0.48 },
      uTint: { value: new THREE.Color(0xffffff) },
    };

    const mountainMat = new THREE.ShaderMaterial({
      uniforms: this.mountainUniforms,
      side: THREE.DoubleSide,
      fog: false, // Dedicated height-aware aerial perspective prevents fog from erasing Jabal Nuqum
      vertexShader: `
        attribute vec3 color;
        attribute float aLayer;
        varying vec3 vColor;
        varying vec3 vNormal;
        varying float vHeight;
        varying float vLayer;
        void main() {
          vColor = color;
          vNormal = normalize(normal);
          vHeight = position.y;
          vLayer = aLayer;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform vec3 uHazeColor;
        uniform float uHazeStrength;
        uniform vec3 uTint;
        varying vec3 vColor;
        varying vec3 vNormal;
        varying float vHeight;
        varying float vLayer;

        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(uSunDir);
          float ndl = max(dot(N, L), 0.0);
          float wrap = max(dot(N, L) * 0.55 + 0.45, 0.0);

          // Subtle geological horizontal strata bands typical of Sana'a basalt & limestone cliffs
          float strata = 0.92 + 0.08 * sin(vHeight * 0.19 + vLayer * 2.1);

          vec3 lit = vColor * uTint * strata * (uAmbientColor * 0.62 + uSunColor * (ndl * 0.78 + wrap * 0.24));

          // Height-aware aerial perspective: base melts gently into warm basin haze, peaks stay sculptural
          float baseMist = 1.0 - smoothstep(-10.0, 145.0, vHeight);
          float layerHaze = clamp(vLayer * 0.24 + baseMist * 0.34, 0.0, 0.72) * uHazeStrength;
          vec3 finalCol = mix(lit, uHazeColor, layerHaze);

          gl_FragColor = vec4(finalCol, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.mountainMesh = new THREE.Mesh(this.createLayeredSanaaMountains(), mountainMat);
    this.mountainMesh.renderOrder = -1;
    this.mountainMesh.frustumCulled = false;
    this.scene.add(this.mountainMesh);

    this.apply('day', 'partly_cloudy');
  }

  /**
   * Builds 3 concentric sculpted mountain rings around Sana'a basin in a single BufferGeometry:
   * - Layer 0 (Foothills, ~840m): low rocky escarpments
   * - Layer 1 (Mid-Ridges, ~1360m): terraced volcanic ridges
   * - Layer 2 (High Peaks, ~1920m): iconic Jabal Nuqum (+X East flat-topped massif) & Jabal Ayban (-X West)
   * Triangle winding is verified inward-facing + DoubleSide material guarantees zero culling defects.
   */
  private createLayeredSanaaMountains(): THREE.BufferGeometry {
    const positions: number[] = [];
    const colors: number[] = [];
    const layers: number[] = [];
    const indices: number[] = [];

    const ringConfigs = [
      {
        layer: 0.0,
        baseR: 780,
        crestR: 920,
        segs: 96,
        baseH: 36,
        amp1: 24,
        amp2: 14,
        nuqumBoost: 38,
        aybanBoost: 24,
        seed: 0.3,
        lowCol: new THREE.Color(0x6b5a49),
        midCol: new THREE.Color(0x9a8064),
        highCol: new THREE.Color(0xb89e7d),
      },
      {
        layer: 1.0,
        baseR: 1220,
        crestR: 1460,
        segs: 120,
        baseH: 92,
        amp1: 54,
        amp2: 28,
        nuqumBoost: 95,
        aybanBoost: 68,
        seed: 1.7,
        lowCol: new THREE.Color(0x5d4f43),
        midCol: new THREE.Color(0x8e7259),
        highCol: new THREE.Color(0xb49678),
      },
      {
        layer: 2.0,
        baseR: 1740,
        crestR: 2080,
        segs: 144,
        baseH: 155,
        amp1: 88,
        amp2: 44,
        nuqumBoost: 195, // Tall dramatic Jabal Nuqum East massif
        aybanBoost: 135, // Broad rugged Jabal Ayban West massif
        seed: 3.1,
        lowCol: new THREE.Color(0x524844),
        midCol: new THREE.Color(0x7f6856),
        highCol: new THREE.Color(0xa68c74),
      },
    ];

    const tmpCol = new THREE.Color();

    for (const cfg of ringConfigs) {
      const startVertex = positions.length / 3;
      const rows = 4; // 0: base skirt, 1: lower cliff, 2: upper shoulder, 3: summit ridge

      for (let i = 0; i <= cfg.segs; i++) {
        const a = (i / cfg.segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);

        // Directional peaks: Jabal Nuqum (+X East, slightly N-E), Jabal Ayban (-X West), Southern Hizyaz hills (-Z)
        const eastWeight = Math.pow(Math.max(0, ca * 0.92 + sa * 0.38), 1.8);
        const westWeight = Math.pow(Math.max(0, -ca * 0.95 + sa * 0.3), 1.6);
        const northWeight = Math.pow(Math.max(0, -sa), 1.7) * 0.55;

        const harmonic =
          Math.sin(a * 3.0 + cfg.seed) * cfg.amp1 * 0.55 +
          Math.cos(a * 7.0 - cfg.seed * 1.4) * cfg.amp2 * 0.65 +
          Math.sin(a * 13.0 + cfg.seed * 2.3) * (cfg.amp2 * 0.38) +
          Math.cos(a * 23.0 - cfg.seed) * (cfg.amp2 * 0.18);

        let peakH =
          cfg.baseH +
          harmonic +
          eastWeight * cfg.nuqumBoost +
          westWeight * cfg.aybanBoost +
          northWeight * (cfg.amp1 * 0.9);

        // Subtle flat-topped volcanic mesa silhouette on Jabal Nuqum peak
        if (eastWeight > 0.65 && cfg.layer >= 1.5) {
          peakH = Math.min(peakH, cfg.baseH + cfg.nuqumBoost * 0.92 + Math.sin(a * 19.0) * 11.0);
        }
        peakH = Math.max(24, peakH);

        const rJitter = Math.sin(a * 11.0 + cfg.seed) * 35;

        for (let r = 0; r < rows; r++) {
          const t = r / (rows - 1);
          const rad = THREE.MathUtils.lerp(cfg.baseR, cfg.crestR, t) + rJitter * (1 - t * 0.4);
          const y =
            r === 0
              ? -35
              : r === 1
                ? peakH * 0.36 + Math.sin(a * 17.0 + r) * 7
                : r === 2
                  ? peakH * 0.74 + Math.cos(a * 15.0 - r) * 6
                  : peakH;

          positions.push(ca * rad, y, sa * rad);
          layers.push(cfg.layer);

          if (t < 0.5) {
            tmpCol.copy(cfg.lowCol).lerp(cfg.midCol, t * 2.0);
          } else {
            tmpCol.copy(cfg.midCol).lerp(cfg.highCol, (t - 0.5) * 2.0);
          }
          colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
        }
      }

      for (let i = 0; i < cfg.segs; i++) {
        for (let r = 0; r < rows - 1; r++) {
          const v00 = startVertex + i * rows + r;
          const v01 = v00 + 1;
          const v10 = startVertex + (i + 1) * rows + r;
          const v11 = v10 + 1;
          // Verified inward-facing CCW winding toward the Sana'a basin origin
          indices.push(v00, v10, v01);
          indices.push(v01, v10, v11);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aLayer', new THREE.Float32BufferAttribute(layers, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sunDir;
  }

  public apply(time: TimeMode, weather: WeatherMode): void {
    // Gentler street-level exponential fog so mid-range city depth reads cleanly without blanking the horizon
    const fogDensity =
      weather === 'fog' ? 0.0046 : weather === 'rain' ? 0.0018 : time === 'sunset' ? 0.00085 : 0.00058;

    if (time === 'night') {
      this.sunDir.set(-0.35, 0.42, -0.84).normalize();
      this.skyUniforms.uTopColor.value.setHex(0x020617);
      this.skyUniforms.uMidColor.value.setHex(0x0b1730);
      this.skyUniforms.uHorizonColor.value.setHex(0x1e293b);
      this.skyUniforms.uBottomColor.value.setHex(0x0f172a);
      this.skyUniforms.uSunColor.value.setHex(0xcbd5e1);
      this.skyUniforms.uSunGlow.value = 0.28;
      this.skyUniforms.uStarOpacity.value = weather === 'rain' || weather === 'fog' ? 0.1 : 0.95;

      this.cloudUniforms.uCloudLight.value.setHex(0x334155);
      this.cloudUniforms.uCloudShadow.value.setHex(0x0f172a);
      this.cloudUniforms.uCoverage.value = weather === 'rain' ? 0.78 : 0.42;
      this.cloudUniforms.uOpacity.value = 0.72;

      this.mountainUniforms.uSunColor.value.setHex(0x64748b);
      this.mountainUniforms.uAmbientColor.value.setHex(0x1e293b);
      this.mountainUniforms.uHazeColor.value.setHex(0x172033);
      this.mountainUniforms.uHazeStrength.value = 0.62;
      this.mountainUniforms.uTint.value.setHex(0x475569);

      this.scene.fog = new THREE.FogExp2(0x131d31, fogDensity);
    } else if (time === 'sunset') {
      this.sunDir.set(-0.78, 0.19, -0.59).normalize();
      this.skyUniforms.uTopColor.value.setHex(0x1e295e);
      this.skyUniforms.uMidColor.value.setHex(0x7c4a6b);
      this.skyUniforms.uHorizonColor.value.setHex(0xfb923c);
      this.skyUniforms.uBottomColor.value.setHex(0x8c5a3c);
      this.skyUniforms.uSunColor.value.setHex(0xffd27d);
      this.skyUniforms.uSunGlow.value = 1.35;
      this.skyUniforms.uStarOpacity.value = 0.12;

      this.cloudUniforms.uCloudLight.value.setHex(0xffc078);
      this.cloudUniforms.uCloudShadow.value.setHex(0x5c3c58);
      this.cloudUniforms.uCoverage.value = weather === 'rain' ? 0.78 : 0.52;
      this.cloudUniforms.uOpacity.value = 0.9;

      this.mountainUniforms.uSunColor.value.setHex(0xff9e5e);
      this.mountainUniforms.uAmbientColor.value.setHex(0x694d66);
      this.mountainUniforms.uHazeColor.value.setHex(0xe89b6e);
      this.mountainUniforms.uHazeStrength.value = 0.56;
      this.mountainUniforms.uTint.value.setHex(0xeed2be);

      this.scene.fog = new THREE.FogExp2(0xe69f73, fogDensity);
    } else if (weather === 'rain') {
      this.sunDir.set(0.45, 0.65, 0.61).normalize();
      this.skyUniforms.uTopColor.value.setHex(0x334155);
      this.skyUniforms.uMidColor.value.setHex(0x64748b);
      this.skyUniforms.uHorizonColor.value.setHex(0x94a3b8);
      this.skyUniforms.uBottomColor.value.setHex(0x6b655e);
      this.skyUniforms.uSunColor.value.setHex(0xe2e8f0);
      this.skyUniforms.uSunGlow.value = 0.2;
      this.skyUniforms.uStarOpacity.value = 0.0;

      this.cloudUniforms.uCloudLight.value.setHex(0x94a3b8);
      this.cloudUniforms.uCloudShadow.value.setHex(0x334155);
      this.cloudUniforms.uCoverage.value = 0.84;
      this.cloudUniforms.uOpacity.value = 0.95;

      this.mountainUniforms.uSunColor.value.setHex(0x94a3b8);
      this.mountainUniforms.uAmbientColor.value.setHex(0x64748b);
      this.mountainUniforms.uHazeColor.value.setHex(0x8fa1b5);
      this.mountainUniforms.uHazeStrength.value = 0.72;
      this.mountainUniforms.uTint.value.setHex(0xcbd5e1);

      this.scene.fog = new THREE.FogExp2(0x8fa1b5, fogDensity);
    } else {
      // Crisp Sana'a high-altitude daytime sky (2,250m elevation: deep cobalt zenith + warm dusty horizon)
      this.sunDir.set(0.58, 0.58, 0.57).normalize();
      this.skyUniforms.uTopColor.value.setHex(0x164ea6);
      this.skyUniforms.uMidColor.value.setHex(0x4b93e6);
      this.skyUniforms.uHorizonColor.value.setHex(0xdce8f2);
      this.skyUniforms.uBottomColor.value.setHex(0xb8a386);
      this.skyUniforms.uSunColor.value.setHex(0xfff4d6);
      this.skyUniforms.uSunGlow.value = weather === 'fog' ? 0.35 : 1.05;
      this.skyUniforms.uStarOpacity.value = 0.0;

      this.cloudUniforms.uCloudLight.value.setHex(0xffffff);
      this.cloudUniforms.uCloudShadow.value.setHex(0x96aec7);
      this.cloudUniforms.uCoverage.value = weather === 'fog' ? 0.72 : 0.46;
      this.cloudUniforms.uOpacity.value = 0.88;

      this.mountainUniforms.uSunColor.value.setHex(0xfff0d4);
      this.mountainUniforms.uAmbientColor.value.setHex(0x8ea4be);
      this.mountainUniforms.uHazeColor.value.setHex(0xd6dfe8);
      this.mountainUniforms.uHazeStrength.value = weather === 'fog' ? 0.78 : 0.44;
      this.mountainUniforms.uTint.value.setHex(0xffffff);

      this.scene.fog = new THREE.FogExp2(0xd6dfe8, fogDensity);
    }

    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.cloudUniforms.uSunDir.value.copy(this.sunDir);
    this.mountainUniforms.uSunDir.value.copy(this.sunDir);

    this.rebuildPmrem(time, weather);
  }

  private rebuildPmrem(time: TimeMode, weather: WeatherMode): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();

    const topCol = this.skyUniforms.uTopColor.value.clone();
    const horCol = this.skyUniforms.uHorizonColor.value.clone();
    const gndCol = this.skyUniforms.uBottomColor.value.clone();
    const sunCol = this.skyUniforms.uSunColor.value.clone();

    const sGeo = new THREE.SphereGeometry(42, 18, 12);
    const sMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uTop: { value: topCol },
        uHor: { value: horCol },
        uGnd: { value: gndCol },
      },
      vertexShader: `
        varying float vY;
        void main() {
          vY = normalize(position).y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHor;
        uniform vec3 uGnd;
        varying float vY;
        void main() {
          vec3 c = vY >= 0.0 ? mix(uHor, uTop, pow(max(vY, 0.0001), 0.55)) : mix(uHor, uGnd, clamp(-vY * 2.5, 0.0, 1.0));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(sGeo, sMat));

    const oGeo = new THREE.SphereGeometry(4.5, 12, 10);
    const oMat = new THREE.MeshBasicMaterial({
      color: sunCol.multiplyScalar(time === 'night' || weather === 'rain' ? 0.6 : 1.8),
    });
    const orb = new THREE.Mesh(oGeo, oMat);
    orb.position.copy(this.sunDir).multiplyScalar(32);
    envScene.add(orb);

    const nextRT = pmrem.fromScene(envScene, 0.035);
    this.scene.environment = nextRT.texture;
    if (this.currentEnvRT) this.currentEnvRT.dispose();
    this.currentEnvRT = nextRT;

    sGeo.dispose();
    sMat.dispose();
    oGeo.dispose();
    oMat.dispose();
    pmrem.dispose();
  }

  public update(dt: number): void {
    this.cloudUniforms.uTime.value += dt;
  }

  public followPlayer(x: number, groundY: number, z: number): void {
    this.skyMesh.position.set(x, groundY, z);
    this.cloudMesh.position.set(x, groundY, z);
    this.mountainMesh.position.set(x, groundY, z);
  }
}
