#!/usr/bin/env python3
"""
KHO DESIGN — Live GIS Fetcher for Sana'a (Hizyaz -> Al-Sabeen Corridor)
Fetches live OpenStreetMap roads/POIs/buildings via Overpass API and caches them
locally in raw_cache/ for deterministic offline baking by build_sanaa_world.py.
"""
import json
import os
import sys
import requests

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)"

# Bounding box covering Hizyaz -> Dar Salm -> Jawlat 45 -> Al-Sabeen Square
SANA_BBOX = (15.240, 44.195, 15.335, 44.265)  # (south, west, north, east)

def fetch_overpass_corridor(cache_dir: str) -> str:
    os.makedirs(cache_dir, exist_ok=True)
    out_path = os.path.join(cache_dir, "osm_hizyaz_sabeen.json")
    s, w, n, e = SANA_BBOX
    query = f"""
    [out:json][timeout:60];
    (
      way["highway"~"trunk|primary|secondary|tertiary|residential"]({s},{w},{n},{e});
      way["building"]({s},{w},{n},{e});
      node["amenity"~"fuel|pharmacy|restaurant|place_of_worship|hospital"]({s},{w},{n},{e});
      node["shop"]({s},{w},{n},{e});
    );
    out body;
    >;
    out skel qt;
    """
    resp = requests.post(
        OVERPASS_URL,
        data={"data": query},
        headers={"User-Agent": USER_AGENT},
        timeout=75,
    )
    resp.raise_for_status()
    data = resp.json()
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    print(f"[fetch_live_gis] Saved {len(data.get('elements', []))} OSM elements -> {out_path}")
    return out_path

if __name__ == "__main__":
    cache = os.path.join(os.path.dirname(__file__), "raw_cache")
    try:
        fetch_overpass_corridor(cache)
    except Exception as exc:
        print(f"[fetch_live_gis] Live fetch unavailable ({exc}). Use offline verified mode in build_sanaa_world.py.", file=sys.stderr)
        sys.exit(1)
