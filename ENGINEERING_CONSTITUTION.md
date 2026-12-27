# KHO_Sanaa_Simulator — الدستور الهندسي الدائم ومعايير الجودة العالمية
**المالك والهوية:** م. خطاب عبدالرحمن العمري (Khattab Abdulrahman Al-Omari) — **KHO DESIGN**  
**المعمارية المعتمدة:** المسار C الهجين المفصول (**Asset-First Decoupled Architecture**)

---

## 1. سجل الأخطاء الميدانية المتعلَّمة (ممنوع تكرارها نهائياً)
1. **انعكاس أزرار القيادة بسبب RTL (`index.html` + `HudController.ts`)**: استخدام `<html dir="rtl">` عكس ترتيب `flex` في `.steer-pad` و`.pedal-pad`، فانعكس اليمين واليسار والبنزين والفرامل.  
   **القانون:** فرض `dir="ltr"` و`direction: ltr` إجبارياً على `.steer-pad` و`.pedal-pad` مع التحقق الرياضي من إشارة الدوران (`+steer` يسار، `-steer` يمين).
2. **اختفاء الطريق تحت مستوى الأرضية الثابت (`main.ts`)**: تثبيت `ground.position.y = -2.2` أدى لغرق الطريق المنحدر من حزيز (`2310م`) نحو السبعين (`2250م`).  
   **القانون:** تتبع الأرضية ديناميكياً كل إطار (`ground.position.set(tel.x, groundY - 3.5, tel.z)`) أو بناء شبكة تضاريس DEM حقيقية مطابقة لارتفاع الطريق.
3. **التمركز الخاطئ واختراق المباني (`VehiclePhysics.ts`)**: البدء بزاوية `yaw = 0` بدون تصادمات جانبية قاد السيارة مباشرة داخل المحلات.  
   **القانون:** حساب نقطة البداية وزاوية التوجيه من المقطع الأول `p0 → p1` داخل الحارة اليمنى (`+4.8م`) وتفعيل حدود تصادم فيزيائية حقيقية للأرصفة والمباني.
4. **تضخم الـ Draw Calls وذاكرة الخامات (`ChunkStreamer.ts`)**: إنشاء `Mesh` وخامة `CanvasTexture` مستقلة لكل مبنى يرهق معالجات الهواتف.  
   **القانون:** تجميع الخامات في أطلس/ذاكرة مخبأة (Texture Cache) واستخدام `InstancedMesh` / `BatchedMesh` لإبقاء `renderer.info.render.calls < 100` وتقييد `pixelRatio <= 2`.
5. **تعليق التحميل الأولي بحزمة WASM ضخمة (`VehiclePhysics.ts`)**: تحميل `Rapier3D` بشكل متزامن رفع الحزمة إلى `2.59 MB`.  
   **القانون:** التحميل المتأخر غير المتزامن (Lazy Dynamic `import()`) لكل محركات WASM ومفككات `Draco`/`KTX2`.
6. **تداخل واجهة الهاتف العمودية والسيارات الصندوقية (`index.html`, `VehicleBuilder.ts`)**:  
   **القانون:** واجهة متجاوبة منفصلة لـ `@media (orientation: portrait)`، وسياسة **صفر مكعبات (`Zero-Box Policy`)** بدءاً من المرحلة 2.

---

## 2. خريطة الترابطات والتكاملات الإلزامية (Cross-File Contract Matrix)
- **عقد العالم الموحد:** `schemas/world_chunk.schema.json` يربط 4 طبقات معاً:  
  `gis-pipeline/build_sanaa_world.py` ↔ `runtime-web/src/types/world.ts` ↔ `runtime-web/src/world/ChunkStreamer.ts` ↔ `runtime-native-godot/scripts/world_chunk_loader.gd`.  
  أي تعديل في الحقول يُحدَّث في الطبقات الأربع معاً.
- **عقد الأصول:** `assets-shared/asset_manifest.json` ↔ `runtime-web/public/assets/` ↔ `VehicleBuilder.ts` ↔ `ChunkStreamer.ts`.
- **سلسلة التحكم والفيزياء:** `index.html` ↔ `HudController.ts` ↔ `VehiclePhysics.ts` ↔ `main.ts`.
- **سلسلة النشر المستمر (CI/CD):** `.github/workflows/ci.yml` + `deploy-pages.yml` (`Node 22` + `unittest` + `tsc` + `vite build`).

---

## 3. المعايير الهندسية العالمية الملزمة
- **Khronos glTF 2.0 Asset Creation Guidelines 2.0:** محور `+Y` للأعلى، المتر كوحدة قياس، `PBR Metallic-Roughness + Clearcoat`، ضغط خامات `KTX2/Basis Universal` (ربع استهلاك الـ VRAM)، ضغط هندسة `Draco / Meshopt`، ومستويات `LOD0/LOD1/LOD2`.
- **Three.js / WebGL 2:** `ACESFilmicToneMapping` + `SRGBColorSpace` + انعكاسات سماء `PMREMGenerator` + ميزانية `Draw Calls < 100` + `pixelRatio <= 2` + هدف أداء `60 FPS` (كمبيوتر) و`30–60 FPS` (هاتف متوسط).
- **الفيزياء والعالم المفتوح:** إسقاط محلي `ENU` + `Floating Origin` + توجيه `Ackermann` حساس للسرعة + `DynamicRayCastVehicleController` + `Interior Mapping + Portal Streaming` في المرحلة 4.

---

## 4. قاعدة المرحلة 5 الصامتة (Godot 4 Native)
يبقى مجلد `runtime-native-godot/` **أساساً صامتاً (Dormant)** داخل المستودع ومتوافقاً مع `world_chunk.schema.json`، **ولا يُبدأ بتنفيذ أو تحويل التطبيق الأصلي للأندرويد والكمبيوتر إلا بعد وصول نسخة الويب لمستوى رفيع ومتكامل التفاصيل وبموافقة صريحة من م. خطاب العمري**.

---

## 5. بوابة التدقيق الإلزامية قبل كل تسليم (6-Gate Audit)
1. نجاح `python3 -m unittest discover -s tests -v` بنسبة `100%`.
2. نجاح `tsc --noEmit` و`vite build` بدون أخطاء.
3. التدقيق الجنائي للربط (DOM IDs، الاستيرادات، `dir="ltr"` للأزرار، وتطابق العقد).
4. **فحص بصري فعلي** في الوضعين العمودي والأفقي قبل التغليف.
5. التحقق من ميزانية الـ Draw Calls والذاكرة.
6. تغليف ZIP سليم (`CRC=PASS`).

---

## Amendment v3.0 (2026-12-27): 14-Phase Ultra-Strict AAA Roadmap & Gate 7 Visual Sign-Off

Following the live Run #4 mobile screenshot autopsy, this Constitution is permanently amended with:

1. **Mandatory Gate 7 — Live Mobile Screenshot Visual Sign-Off**:
   - Passing build/typecheck/unit tests (Gates 1–6) is **necessary but NOT sufficient** to close any phase.
   - No phase from `3A` through `12` may be marked complete or skipped until deployed live and visually verified against the phase's visual target on the user's phone.
2. **14-Phase Strictly-Gated Master Sequence**:
   - `3A`: Sky, Horizon, Animated Clouds & 3-Layer Sculpted Jabal Nuqum/Ayban Mountains (`camera.far >= 2400m`, `<= 6 DC`).
   - `3B`: 4-Map PBR Asphalt/Curbs (`Albedo+Normal+Roughness+AO`), Road Decals & Soft Chassis Contact Shadows.
   - `4A`: 3D Modular Sana'ani Architecture + Parallax Interiors + 3-Row Urban Depth.
   - `4B`: Instanced Living Street Props (Palms, Lamps, Poles/Wires, Signals, Parked Cars, Awnings).
   - `5A`: Hero Landmarks & Interactive Fuel Stations (Al-Maghrabi, Hatem, Alam Al-Ghaz, Al-Saleh Mosque, Roundabouts, Al-Sabeen).
   - `5B`: AAA Curved Sculpted Vehicles (`15k–25k` tris Subdivision/Blender `.glb` + Draco, 3D Interiors, Seamless Photo-Matched Camry 2005).
   - `6`: Mobile GTA V Post-Processing (Half-Res Selective Bloom, Color Grading, Skid Marks, Exhaust/Dust/Rain, 3 Quality Presets).
   - `7`: Rapier3D `DynamicRayCastVehicleController` 4-Wheel Suspension, Drift & Damage.
   - `8`: Living Sana'a Multi-Lane Traffic AI + Expanded Fleet + Sidewalk Pedestrians.
   - `9`: Multi-Layer RPM Engine Audio, Tire Screech, Horn & Optional Yemeni Radio.
   - `10`: GTA HUD, Live Vector GPS Minimap & 3D Interactive Garage Studio.
   - `11`: Gameplay Loop, Hizyaz–Al-Sabeen Missions, Speed Radars & Economy.
   - `12`: KTX2/Basis + Draco Compression, `LOD0/1/2`, `< 100 DC / 60 FPS` Profiling & Zero-VPN Cloudflare Pages Hosting.
   - `13 (DORMANT / LOCKED)`: Native Godot 4 Android APK & Windows PC build (`runtime-native-godot/` remains strictly silent until explicit user approval after Phase 12).
