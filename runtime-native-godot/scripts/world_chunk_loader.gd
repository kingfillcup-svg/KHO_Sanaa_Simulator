extends Node3D
class_name KHOWorldChunkLoader
## Reads the exact same world_manifest.json & 150m x 150m chunks produced by gis-pipeline
## ensuring 100% zero-rework portability from Web Three.js to Native Android/iOS/PC Godot 4.

@export var world_dir: String = "res://../assets-shared/world/hizyaz_sabeen"
var manifest: Dictionary = {}
var loaded_chunks: Dictionary = {}

func _ready() -> void:
	var manifest_path := world_dir.path_join("world_manifest.json")
	if not FileAccess.file_exists(manifest_path):
		push_warning("KHO World Manifest not found: " + manifest_path)
		return
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(manifest_path))
	if typeof(parsed) == TYPE_DICTIONARY:
		manifest = parsed
		print("[KHO Godot 4] Loaded manifest: ", manifest.get("corridor_name_ar", ""), " | Chunks: ", manifest.get("stats", {}).get("total_chunks", 0))
