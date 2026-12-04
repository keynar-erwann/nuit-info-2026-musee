"""Télécharge des modèles 3D low poly depuis Sketchfab pour les stèles du musée.

- Ne retient que des modèles téléchargeables, sous licence CC Attribution ou CC0
  (réutilisables à condition de créditer l'auteur : les crédits sont affichés dans les fiches).
- Écrit les modèles dans frontend/public/models/ et le manifeste models/manifest.json.

Usage (depuis la racine du projet, avec le venv du backend) :
    backend/.venv/Scripts/python tools/fetch_sketchfab.py --dry-run   # aperçu, sans token
    backend/.venv/Scripts/python tools/fetch_sketchfab.py             # téléchargement

Le téléchargement demande un token API Sketchfab (compte gratuit) :
sketchfab.com → Settings → Password & API → API Token, à mettre dans .env :
    SKETCHFAB_API_TOKEN=...
Pour imposer un modèle précis, renseigner son "uid" dans tools/sketchfab_models.json.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import shutil
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = Path(__file__).with_name("sketchfab_models.json")
OUT = ROOT / "frontend" / "public" / "models"
API = "https://api.sketchfab.com/v3"
ALLOWED_LICENSES = {"CC Attribution", "CC0 Public Domain"}


def load_env() -> None:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())


def get_json(url: str, token: str | None = None, retries: int = 4) -> dict:
    headers = {"User-Agent": "musee-2046-nuit-info"}
    if token:
        headers["Authorization"] = f"Token {token}"
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError:
            raise
        except Exception as err:  # réseau instable : on réessaie
            if attempt == retries - 1:
                raise
            print(f"  réseau : {err}, nouvel essai…")
            time.sleep(2 + attempt * 2)
    raise RuntimeError("inaccessible")


def download(url: str, retries: int = 4) -> bytes:
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                return r.read()
        except Exception as err:
            if attempt == retries - 1:
                raise
            print(f"  réseau : {err}, nouvel essai…")
            time.sleep(2 + attempt * 2)
    raise RuntimeError("inaccessible")


def search(query: str, max_faces: int) -> list[dict]:
    params = urllib.parse.urlencode(
        {
            "type": "models",
            "q": query,
            "downloadable": "true",
            "max_face_count": max_faces,
            "sort_by": "-likeCount",
            "count": 24,
        }
    )
    results = get_json(f"{API}/search?{params}")["results"]
    return [r for r in results if (r.get("license") or {}).get("label") in ALLOWED_LICENSES]


def model_info(uid: str) -> dict:
    return get_json(f"{API}/models/{uid}")


def describe(m: dict) -> dict:
    user = m.get("user") or {}
    return {
        "uid": m["uid"],
        "title": m["name"],
        "author": user.get("displayName") or user.get("username", "?"),
        "license": (m.get("license") or {}).get("label", "?"),
        "url": f"https://sketchfab.com/3d-models/{m['uid']}",
        "faces": m.get("faceCount"),
    }


def fetch_model(key: str, uid: str, token: str) -> str:
    """Télécharge le modèle ; renvoie le chemin relatif du fichier à charger."""
    links = get_json(f"{API}/models/{uid}/download", token)
    if "glb" in links:
        data = download(links["glb"]["url"])
        (OUT / f"{key}.glb").write_bytes(data)
        return f"{key}.glb"
    data = download(links["gltf"]["url"])
    target = OUT / key
    shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for member in z.namelist():  # extraction sûre : pas de chemins sortant du dossier
            dest = (target / member).resolve()
            if not str(dest).startswith(str(target.resolve())):
                raise RuntimeError(f"chemin suspect dans l'archive : {member}")
        z.extractall(target)
    gltf = next(target.rglob("*.gltf"))
    return gltf.relative_to(OUT).as_posix()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="afficher les choix sans télécharger")
    parser.add_argument("--only", nargs="*", help="limiter à certains modèles (ex. rocket dna)")
    args = parser.parse_args()

    load_env()
    token = os.environ.get("SKETCHFAB_API_TOKEN")
    if not args.dry_run and not token:
        sys.exit("SKETCHFAB_API_TOKEN manquant dans .env (voir l'aide en tête du script).")

    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}

    for key, spec in config["models"].items():
        if args.only and key not in args.only:
            continue
        print(f"\n== {key} ({spec['query']})")
        try:
            if spec.get("uid"):
                choice = describe(model_info(spec["uid"]))
                if choice["license"] not in ALLOWED_LICENSES:
                    print(f"  ignoré : licence {choice['license']} non autorisée")
                    continue
            else:
                found = search(spec["query"], config.get("max_faces", 8000))
                if not found:
                    print("  aucun modèle CC trouvé, l'objet procédural sera conservé")
                    continue
                for alt in found[:3]:
                    a = describe(alt)
                    print(f"  - {a['title']} · {a['author']} · {a['faces']} faces · {a['license']} · {a['url']}")
                choice = describe(found[0])
            print(f"  → choisi : {choice['title']} par {choice['author']} ({choice['license']})")
            if args.dry_run:
                continue
            file = fetch_model(key, choice["uid"], token)
            manifest[key] = {k: choice[k] for k in ("uid", "title", "author", "license", "url")} | {"file": file}
            if spec.get("rotation"):  # redressement d'un modèle exporté de travers (degrés)
                manifest[key]["rotation"] = spec["rotation"]
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"  ✓ enregistré : models/{file}")
        except Exception as err:
            print(f"  échec ({err}), l'objet procédural sera conservé")

    if not args.dry_run:
        print(f"\nManifeste : {manifest_path} ({len(manifest)} modèles)")


if __name__ == "__main__":
    main()
