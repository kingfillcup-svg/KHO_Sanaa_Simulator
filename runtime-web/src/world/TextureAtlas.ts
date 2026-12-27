import * as THREE from 'three';

const shopCache = new Map<string, THREE.CanvasTexture>();
const bannerCache = new Map<string, THREE.CanvasTexture>();

export function createAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#343b45';
  g.fillRect(0, 0, 512, 512);

  // Subtle aggregate grain
  for (let i = 0; i < 6500; i++) {
    const v = 42 + Math.floor(Math.random() * 26);
    g.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Tire wear corridors
  g.fillStyle = 'rgba(18, 22, 28, 0.30)';
  for (const x of [92, 162, 344, 414]) {
    g.fillRect(x, 0, 34, 512);
  }
  // Shoulder desert dust blend
  const gradL = g.createLinearGradient(0, 0, 42, 0);
  gradL.addColorStop(0, 'rgba(186, 164, 130, 0.52)');
  gradL.addColorStop(1, 'rgba(186, 164, 130, 0)');
  g.fillStyle = gradL;
  g.fillRect(0, 0, 42, 512);

  const gradR = g.createLinearGradient(512, 0, 470, 0);
  gradR.addColorStop(0, 'rgba(186, 164, 130, 0.52)');
  gradR.addColorStop(1, 'rgba(186, 164, 130, 0)');
  g.fillStyle = gradR;
  g.fillRect(470, 0, 42, 512);

  // Crisp reflective edge lines + dashed lane dividers
  g.fillStyle = '#f1f5f9';
  g.fillRect(24, 0, 7, 512);
  g.fillRect(481, 0, 7, 512);
  g.fillStyle = 'rgba(248, 250, 252, 0.88)';
  for (let y = 18; y < 512; y += 96) {
    g.fillRect(140, y, 6, 48);
    g.fillRect(366, y, 6, 48);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createMedianTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c8c4b8';
  g.fillRect(0, 0, 256, 256);

  g.strokeStyle = '#9ca3af';
  g.lineWidth = 2;
  for (let y = 0; y < 256; y += 32) {
    g.beginPath();
    g.moveTo(28, y);
    g.lineTo(228, y);
    g.stroke();
  }
  for (let x = 28; x <= 228; x += 40) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 256);
    g.stroke();
  }
  // Yellow/Black Yemeni curbs
  for (let y = 0; y < 256; y += 64) {
    g.fillStyle = (y / 64) % 2 === 0 ? '#facc15' : '#1e293b';
    g.fillRect(0, y, 30, 64);
    g.fillRect(226, y, 30, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSanaaFacadeTexture(shopName: string, category: string): THREE.CanvasTexture {
  const key = `${category}_${shopName}`;
  const cached = shopCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;

  // Warm Sana'ani stone upper wall + gypsum horizontal belts
  g.fillStyle = '#cbbba0';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#b49f80';
  g.fillRect(0, 290, 512, 222);

  g.strokeStyle = 'rgba(85, 70, 52, 0.25)';
  g.lineWidth = 2;
  for (let y = 0; y < 300; y += 24) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }
  // Decorative Sana'ani white gypsum belt
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 128, 512, 10);
  g.fillRect(0, 284, 512, 12);

  // Arched Qamariya windows with stained-glass fanlight tint
  for (const rowY of [56, 186]) {
    for (const colX of [70, 194, 318, 442]) {
      g.fillStyle = '#f8fafc';
      g.beginPath();
      g.arc(colX, rowY, 27, Math.PI, 0);
      g.lineTo(colX + 27, rowY + 56);
      g.lineTo(colX - 27, rowY + 56);
      g.closePath();
      g.fill();

      // Fanlight qamariya arch
      g.fillStyle = '#0ea5e9';
      g.beginPath();
      g.arc(colX, rowY + 2, 20, Math.PI, 0);
      g.closePath();
      g.fill();

      g.fillStyle = '#1e293b';
      g.fillRect(colX - 20, rowY + 3, 40, 47);
    }
  }

  // Commercial signboard
  const signColors: Record<string, string> = {
    bakery: '#991b1b',
    restaurant: '#b45309',
    pharmacy: '#047857',
    auto_parts: '#1d4ed8',
    auto_glass: '#0369a1',
    aluminum: '#0f766e',
    grocery: '#4338ca',
    hardware: '#334155',
  };
  const bg = signColors[category] ?? '#1e3a8a';
  g.fillStyle = bg;
  g.fillRect(14, 306, 484, 70);
  g.strokeStyle = '#f8fafc';
  g.lineWidth = 4;
  g.strokeRect(18, 310, 476, 62);
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px Tahoma, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(shopName, 256, 342);

  // Corrugated metal shutter & illuminated shop doorway
  g.fillStyle = '#334155';
  g.fillRect(24, 386, 210, 122);
  g.strokeStyle = '#475569';
  g.lineWidth = 3;
  for (let sy = 396; sy < 504; sy += 12) {
    g.beginPath();
    g.moveTo(26, sy);
    g.lineTo(232, sy);
    g.stroke();
  }

  g.fillStyle = '#fef08a';
  g.fillRect(256, 386, 232, 122);
  g.fillStyle = '#1e293b';
  g.fillRect(268, 398, 208, 98);
  g.fillStyle = 'rgba(253, 224, 71, 0.28)';
  g.fillRect(268, 398, 208, 98);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  shopCache.set(key, tex);
  return tex;
}

export function createBannerTexture(title: string, bg: string, fg = '#ffffff', subtitle = ''): THREE.CanvasTexture {
  const key = `${title}_${bg}_${fg}_${subtitle}`;
  const cached = bannerCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 256);

  // Accent top/bottom gold trim
  g.fillStyle = '#facc15';
  g.fillRect(0, 0, 1024, 16);
  g.fillRect(0, 240, 1024, 16);

  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(14, 24, 996, 208);

  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (subtitle) {
    g.font = 'bold 64px Tahoma, Arial, sans-serif';
    g.fillText(title, 512, 102);
    g.fillStyle = '#fef08a';
    g.font = 'bold 38px Tahoma, Arial, sans-serif';
    g.fillText(subtitle, 512, 178);
  } else {
    g.font = 'bold 72px Tahoma, Arial, sans-serif';
    g.fillText(title, 512, 130);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  bannerCache.set(key, tex);
  return tex;
}

export function createYemeniPlateTexture(): THREE.CanvasTexture {
  const key = '__yemeni_plate__';
  const cached = bannerCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0284c7';
  g.fillRect(0, 0, 256, 96);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 5;
  g.strokeRect(4, 4, 248, 88);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.font = 'bold 36px Tahoma, Arial, sans-serif';
  g.fillText('KHO 2026', 128, 44);
  g.font = 'bold 22px Tahoma, Arial, sans-serif';
  g.fillText('اليمن • صنعاء', 128, 76);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  bannerCache.set(key, tex);
  return tex;
}

export function createTailgateBrandTexture(): THREE.CanvasTexture {
  const key = '__tailgate_brand__';
  const cached = bannerCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 144;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, 384, 144);
  g.strokeStyle = '#b91c1c';
  g.lineWidth = 8;
  g.strokeRect(6, 6, 372, 132);
  g.fillStyle = '#b91c1c';
  g.textAlign = 'center';
  g.font = 'bold 44px Tahoma, Arial, sans-serif';
  g.fillText('KHO DESIGN', 192, 66);
  g.fillStyle = '#0f172a';
  g.font = 'bold 24px Tahoma, Arial, sans-serif';
  g.fillText('صنعاء • حزيز', 192, 110);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  bannerCache.set(key, tex);
  return tex;
}

/**
 * Phase 3A: Procedural Sana'a Highland Basin Terrain Albedo + Bump Maps
 * Replaces flat untextured beige ground plane with authentic dusty ochre earth,
 * basalt pebble scatter, and dry wadi strata streaks.
 */
export function createHighlandTerrainTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bg = b.getContext('2d')!;

  // Base Sana'a warm highland earth
  g.fillStyle = '#b9a382';
  g.fillRect(0, 0, size, size);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, size, size);

  // Deterministic PRNG so terrain tiles identically across builds
  let seed = 20260319;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Large natural ochre / limestone / sandy patches
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 24 + rand() * 68;
    const warm = rand() > 0.45;
    const grad = g.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, warm ? 'rgba(155, 131, 98, 0.34)' : 'rgba(198, 181, 152, 0.32)');
    grad.addColorStop(1, 'rgba(185, 163, 130, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();

    const bGrad = bg.createRadialGradient(x, y, 2, x, y, r);
    bGrad.addColorStop(0, warm ? 'rgba(110, 110, 110, 0.35)' : 'rgba(150, 150, 150, 0.35)');
    bGrad.addColorStop(1, 'rgba(128, 128, 128, 0)');
    bg.fillStyle = bGrad;
    bg.beginPath();
    bg.arc(x, y, r, 0, Math.PI * 2);
    bg.fill();
  }

  // Dry erosion streaks & highland basalt gravel scatter
  for (let i = 0; i < 3800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 3.5;
    const h = 1 + rand() * 2.5;
    const dark = rand() > 0.55;
    g.fillStyle = dark ? 'rgba(84, 70, 54, 0.32)' : 'rgba(222, 206, 178, 0.28)';
    g.fillRect(x, y, w, h);

    bg.fillStyle = dark ? 'rgba(72, 72, 72, 0.45)' : 'rgba(185, 185, 185, 0.45)';
    bg.fillRect(x, y, w, h);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(92, 92);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(92, 92);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}
