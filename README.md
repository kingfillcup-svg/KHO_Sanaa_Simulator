# KHO Sana'a 3D Simulator — محاكي صنعاء 3D (حزيز ← ميدان السبعين)

**المؤلف والملكية:** م. خطاب عبدالرحمن العمري (Khattab Abdulrahman Al-Omari) — **KHO DESIGN**  
**المعمارية المعتمدة:** المسار C الهجين المفصول (**Asset-First Decoupled Architecture**)  
**المرحلة الحالية:** **المرحلة 0 (Phase 0)** — تأسيس المستودع الموحد، عقد البيانات المشترك (`JSON Schema`)، خط تحويل الخرائط الحقيقية (`GIS-to-3D Baker`)، نواة محرك الويب (`Vite + TypeScript + Three.js + Rapier3D`)، وعقد النقل لمحرك `Godot 4`.

## هيكل المستودع
- `schemas/world_chunk.schema.json`: العقد الهندسي الموحد لملفات المقاطع والفهرس (مصدر الحقيقة الوحيد للويب وGodot 4).
- `gis-pipeline/`: خط معالجة خرائط صنعاء (`OpenStreetMap + Copernicus DEM GLO-30 + Microsoft Footprints + sanaa_real_pois.json`) لتحويلها إلى مقاطع `150m × 150m` بإحداثيات محلية `ENU` خالية من ارتجاف `Float32`.
- `assets-shared/`: فهرس الأصول العابرة للمنصات (`glTF 2.0 + Draco + KTX2`) ومخرجات العالم المخبوزة (`world/hizyaz_sabeen/`).
- `runtime-web/`: نواة محرك الويب (`TypeScript + Three.js + Rapier3D`) مع قارئ المقاطع والبث المكاني `ChunkStreamer`.
- `runtime-native-godot/`: نواة الربط الأصلية لمحرك `Godot 4` لقراءة نفس ملفات العالم دون أي تحويل إضافي.
- `.github/workflows/ci.yml`: بوابة جودة تلقائية تتحقق من خط GIS واختبارات السلامة وبناء TypeScript.

## التشغيل السريع (GitHub Codespaces / Local)
```bash
# 1. بناء مقاطع عالم صنعاء من البيانات الحقيقية (أو مع --fetch-live لجلب OSM الحي)
cd gis-pipeline
python3 build_sanaa_world.py
python3 -m unittest discover -s tests -v

# 2. تشغيل نواة الويب
cd ../runtime-web
npm install
npm run dev
```
