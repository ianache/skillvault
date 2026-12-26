"""Ancla el espejo público de skillcatalog al último release aprobado (C04).

Consulta GET <current_url> de skillvault, que responde:
    {"release": {"tag": "vX.Y.Z", "commitSha": "<40 hex>"} | null}

Reglas:
- Sin release aprobado no se cambia nada.
- El tag debe existir en el repositorio y apuntar exactamente al commitSha aprobado.
  Si no coincide, se conserva el ancla anterior.
- Si la consulta o el fetch fallan, se conserva el ancla anterior.
- El ancla es HEAD en modo detached: `git update-ref --no-deref HEAD <sha>`.

Solo usa la biblioteca estándar y el binario git.
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.request

SHA_LEN = 40


def fetch_current(url, opener=urllib.request.urlopen, timeout=10):
    """Devuelve el dict `release` o None. Lanza excepción si la respuesta no es válida."""
    with opener(url, timeout=timeout) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if not isinstance(payload, dict) or "release" not in payload:
        raise ValueError("respuesta sin campo 'release'")
    release = payload["release"]
    if release is None:
        return None
    sha = release.get("commitSha", "")
    tag = release.get("tag", "")
    if not isinstance(tag, str) or not tag.startswith("v"):
        raise ValueError("tag inválido")
    if not isinstance(sha, str) or len(sha) != SHA_LEN or any(c not in "0123456789abcdef" for c in sha):
        raise ValueError("commitSha inválido")
    return {"tag": tag, "commitSha": sha}


def _git(repo, *args):
    return subprocess.run(
        ["git", "--git-dir", repo, *args],
        capture_output=True, text=True, check=False,
    )


def resolve_tag(repo, tag):
    """SHA del commit al que apunta el tag, o None si no existe."""
    result = _git(repo, "rev-parse", "--verify", "-q", f"refs/tags/{tag}^{{commit}}")
    if result.returncode != 0:
        return None
    return result.stdout.strip() or None


def plan(current, tag_sha):
    """Decide la acción. Devuelve ("pin", sha) o ("keep", motivo). Función pura."""
    if current is None:
        return ("keep", "sin release aprobado")
    if tag_sha is None:
        return ("keep", f"el tag {current['tag']} no existe en el repositorio")
    if tag_sha != current["commitSha"]:
        return ("keep", f"el tag {current['tag']} apunta a {tag_sha}, no al commit aprobado {current['commitSha']}")
    return ("pin", tag_sha)


def pin(repo, sha):
    result = _git(repo, "update-ref", "--no-deref", "HEAD", sha)
    if result.returncode != 0:
        raise RuntimeError(f"update-ref falló: {result.stderr.strip()}")


def fetch_tags(serve, source):
    """Trae tags y objetos desde el espejo fuente hacia el repositorio de servicio.

    Se usa un repositorio de servicio separado porque `git fetch` reescribe HEAD
    (lo devuelve a la rama por defecto); en el espejo fuente el ancla se perdería.
    """
    result = _git(serve, "fetch", "-q", source, "+refs/tags/*:refs/tags/*")
    if result.returncode != 0:
        raise RuntimeError(f"fetch falló: {result.stderr.strip()}")


def sync_once(serve, source, current_url, opener=urllib.request.urlopen, log=print):
    """Una sincronización. `serve` es el repositorio que se sirve; `source` el espejo fuente."""
    try:
        current = fetch_current(current_url, opener=opener)
    except Exception as error:  # noqa: BLE001 - cualquier fallo conserva el ancla anterior
        log(f"consulta fallida, ancla sin cambios: {error}")
        return "error"
    try:
        fetch_tags(serve, source)
    except Exception as error:  # noqa: BLE001
        log(f"fetch fallido, ancla sin cambios: {error}")
        return "error"
    tag_sha = resolve_tag(serve, current["tag"]) if current else None
    action, detail = plan(current, tag_sha)
    if action == "pin":
        pin(serve, detail)
        log(f"ancla en {current['tag']} ({detail})")
        return "pinned"
    log(f"sin cambios: {detail}")
    return "kept"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True, help="espejo fuente (clone --mirror de skillcatalog)")
    parser.add_argument("--serve", required=True, help="repositorio bare que se sirve; su HEAD queda anclado")
    parser.add_argument("--current-url", required=True, help="URL de GET /api/marketplace/public/current")
    parser.add_argument("--interval", type=int, default=0, help="segundos entre sincronizaciones; 0 = una vez")
    args = parser.parse_args(argv)
    if args.interval <= 0:
        return 0 if sync_once(args.serve, args.source, args.current_url) != "error" else 1
    while True:
        sync_once(args.serve, args.source, args.current_url)
        time.sleep(args.interval)


if __name__ == "__main__":
    sys.exit(main())
