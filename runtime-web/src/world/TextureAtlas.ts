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
