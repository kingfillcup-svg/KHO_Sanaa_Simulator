export type VehicleId = 'shas_2026' | 'camry_2005' | 'camry_se';
export type TimeMode = 'day' | 'sunset' | 'night' | 'dynamic';
export type WeatherMode = 'partly_cloudy' | 'fog' | 'rain';
export type QualityMode = 'perf' | 'balanced' | 'high';
export type CameraMode = 'chase' | 'cockpit' | 'hood' | 'far';

export interface WorldManifest {
  schema_version: string;
  corridor_id: string;
  corridor_name_ar: string;
  studio: string;
  author: string;
  origin_wgs84: { lat: number; lon: number; elev_m: number };
  chunk_size_m: number;
  corridor_length_m: number;
  floating_origin_threshold_m: number;
  stats: {
    total_chunks: number;
    total_road_segments: number;
    total_buildings: number;
    total_pois: number;
    osm_live_pois_fused: number;
    total_traffic_nodes: number;
  };
  checkpoints: Array<{
    id: string;
    name_ar: string;
    distance_m: number;
    position_enu: [number, number, number];
    chunk: [number, number];
  }>;
  chunks_index: Array<{
    cx: number;
    cz: number;
    file: string;
    road_segments: number;
    buildings: number;
    pois: number;
  }>;
}

export interface RoadSegment {
  id: string;
  p0: [number, number, number];
  p1: [number, number, number];
  width_m: number;
  lanes_per_dir: number;
  median_width_m: number;
  surface: 'asphalt' | 'interlock' | 'dirt';
  is_roundabout: boolean;
}

export interface BuildingRecord {
  id: string;
  source: string;
  footprint_enu: Array<[number, number]>;
  base_y: number;
  height_m: number;
  floors: number;
  facade_yaw_rad: number;
  ground_shop_type: string;
  sign_text: string;
  interior_portal_id: string | null;
}

export interface PoiRecord {
  id: string;
  name_ar: string;
  category: string;
  tier: 1 | 2 | 3;
  position_enu: [number, number, number];
  yaw_rad: number;
  prefab_id: string | null;
  enterable_portal_id: string | null;
}

export interface WorldChunk {
  schema_version: string;
  corridor_id: string;
  cx: number;
  cz: number;
  chunk_size_m: number;
  road_segments: RoadSegment[];
  buildings: BuildingRecord[];
  pois: PoiRecord[];
  traffic_nodes: Array<{ id: string; pos: [number, number, number]; lane_dir: string; speed_limit_kmh: number }>;
  traffic_edges: Array<{ from: string; to: string; length_m: number }>;
  pedestrian_walkways: Array<{ id: string; side: string; p0: [number, number, number]; p1: [number, number, number]; width_m: number }>;
}

export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

export interface VehicleTelemetry {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speedKmh: number;
  gear: string;
  rpmNorm: number;
  steerAngle: number;
  wheelSpin: number;
  damage: number;
  engineBackend: 'rapier3d' | 'kinematic_fallback';
}
