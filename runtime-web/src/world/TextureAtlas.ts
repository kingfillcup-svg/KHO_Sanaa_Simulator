import * as THREE from 'three';

const shopCache = new Map<string, THREE.CanvasTexture>();

export function createAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3b424c';
  g.fillRect(0, 0, 512, 512);

  // Subtle aggregate grain + tire wear tracks
  for (let i = 0; i < 6500; i++) {
    const v = 48 + Math.floor(Math.random() * 28);
    g.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Darker tire wear corridors
  g.fillStyle = 'rgba(22, 26, 32, 0.28)';
  for (const x of [95, 165, 345, 415]) {
    g.fillRect(x, 0, 32, 512);
  }
  // Shoulder dust tint
  const gradL = g.createLinearGradient(0, 0, 40, 0);
  gradL.addColorStop(0, 'rgba(180, 160, 128, 0.48)');
  gradL.addColorStop(1, 'rgba(180, 160, 128, 0)');
  g.fillStyle = gradL;
  g.fillRect(0, 0, 40, 512);

  const gradR = g.createLinearGradient(512, 0, 472, 0);
  gradR.addColorStop(0, 'rgba(180, 160, 128, 0.48)');
  gradR.addColorStop(1, 'rgba(180, 160, 128, 0)');
  g.fillStyle = gradR;
  g.fillRect(472, 0, 40, 512);

  // Solid edge lines + dashed lane dividers
  g.fillStyle = '#e2e8f0';
  g.fillRect(26, 0, 6, 512);
  g.fillRect(480, 0, 6, 512);
  g.fillStyle = 'rgba(241, 245, 249, 0.85)';
  for (let y = 20; y < 512; y += 96) {
    g.fillRect(140, y, 6, 48);
    g.fillRect(366, y, 6, 48);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createMedianTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c8c4b8';
  g.fillRect(0, 0, 256, 256);

  // Interlock tile lines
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
  // Yellow/Black Yemeni curbs on both sides
  for (let y = 0; y < 256; y += 64) {
    g.fillStyle = (y / 64) % 2 === 0 ? '#facc15' : '#1e293b';
    g.fillRect(0, y, 28, 64);
    g.fillRect(228, y, 28, 64);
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

  // Sana'ani stone upper wall
  g.fillStyle = '#c5b8a2';
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(92, 78, 60, 0.25)';
  g.lineWidth = 2;
  for (let y = 0; y < 340; y += 26) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }

  // Arched qamariya windows on upper floors
  for (const rowY of [58, 178]) {
    for (const colX of [68, 192, 316, 440]) {
      g.fillStyle = '#f8fafc';
      g.beginPath();
      g.arc(colX, rowY, 26, Math.PI, 0);
      g.lineTo(colX + 26, rowY + 58);
      g.lineTo(colX - 26, rowY + 58);
      g.closePath();
      g.fill();

      g.fillStyle = '#1e293b';
      g.beginPath();
      g.arc(colX, rowY + 2, 20, Math.PI, 0);
      g.lineTo(colX + 20, rowY + 52);
      g.lineTo(colX - 20, rowY + 52);
      g.closePath();
      g.fill();
    }
  }

  // Ground-floor commercial signboard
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
  g.fillRect(14, 310, 484, 68);
  g.strokeStyle = '#f8fafc';
  g.lineWidth = 4;
  g.strokeRect(18, 314, 476, 60);
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px Tahoma, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(shopName, 256, 344);

  // Corrugated shop shutter & warm open interior bay
  g.fillStyle = '#334155';
  g.fillRect(24, 386, 210, 122);
  g.fillStyle = '#fef08a';
  g.fillRect(256, 386, 232, 122);
  g.fillStyle = '#1e293b';
  g.fillRect(268, 398, 208, 98);
  g.fillStyle = 'rgba(253, 224, 71, 0.25)';
  g.fillRect(268, 398, 208, 98);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  shopCache.set(key, tex);
  return tex;
}

export function createBannerTexture(title: string, bg: string, fg = '#ffffff'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(6, 6, 500, 116);
  g.fillStyle = fg;
  g.font = 'bold 42px Tahoma, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(title, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createYemeniPlateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 192;
  c.height = 72;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0284c7';
  g.fillRect(0, 0, 192, 72);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 4;
  g.strokeRect(3, 3, 186, 66);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.font = 'bold 26px Tahoma, Arial, sans-serif';
  g.fillText('KHO 2026', 96, 34);
  g.font = 'bold 16px Tahoma, Arial, sans-serif';
  g.fillText('اليمن • صنعاء', 96, 58);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTailgateBrandTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 120;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, 320, 120);
  g.strokeStyle = '#b91c1c';
  g.lineWidth = 8;
  g.strokeRect(6, 6, 308, 108);
  g.fillStyle = '#b91c1c';
  g.textAlign = 'center';
  g.font = 'bold 38px Tahoma, Arial, sans-serif';
  g.fillText('KHO DESIGN', 160, 56);
  g.fillStyle = '#0f172a';
  g.font = 'bold 20px Tahoma, Arial, sans-serif';
  g.fillText('صنعاء • حزيز', 160, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
