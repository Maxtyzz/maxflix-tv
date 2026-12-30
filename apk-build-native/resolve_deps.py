#!/usr/bin/env python3
"""Resolve e baixa dependencias Maven (google + central) sem Gradle.
Uso: resolve_deps.py <dir-saida> grupo:artefato:versao [...]
Saida: <dir>/deps.txt com um arquivo (aar/jar) por linha."""
import os, sys, urllib.request, xml.etree.ElementTree as ET

REPOS = ["https://dl.google.com/dl/android/maven2",
         "https://repo.maven.apache.org/maven2"]
NS = {"m": "http://maven.apache.org/POM/4.0.0"}
cache = {}

def fetch(path):
    if path in cache: return cache[path]
    for repo in REPOS:
        try:
            with urllib.request.urlopen(f"{repo}/{path}", timeout=30) as r:
                data = r.read(); cache[path] = data; return data
        except Exception:
            continue
    cache[path] = None
    return None

def pom_path(g, a, v):
    return f"{g.replace('.', '/')}/{a}/{v}/{a}-{v}.pom"

def text(el, tag):
    e = el.find(f"m:{tag}", NS)
    return e.text.strip() if e is not None and e.text else None

def load_pom(g, a, v, seen=None):
    """Retorna (props, dep_mgmt, deps) ja com pai aplicado."""
    seen = seen or set()
    if (g, a, v) in seen: return {}, {}, []
    seen.add((g, a, v))
    data = fetch(pom_path(g, a, v))
    if not data: raise SystemExit(f"POM nao encontrado: {g}:{a}:{v}")
    root = ET.fromstring(data)
    props, mgmt, deps = {}, {}, []
    parent = root.find("m:parent", NS)
    if parent is not None:
        pg, pa, pv = text(parent, "groupId"), text(parent, "artifactId"), text(parent, "version")
        props, mgmt, _ = load_pom(pg, pa, pv, seen)
        props = dict(props); mgmt = dict(mgmt)
    props.update({"project.groupId": g, "project.artifactId": a, "project.version": v,
                  "pom.groupId": g, "pom.version": v})
    pel = root.find("m:properties", NS)
    if pel is not None:
        for child in pel:
            tag = child.tag.split("}")[-1]
            if child.text: props[tag] = child.text.strip()

    def sub(s):
        if not s: return s
        for _ in range(5):
            if "${" not in s: break
            for k, val in props.items():
                s = s.replace("${" + k + "}", val)
        return s

    dm = root.find("m:dependencyManagement/m:dependencies", NS)
    if dm is not None:
        for d in dm.findall("m:dependency", NS):
            dg, da = sub(text(d, "groupId")), sub(text(d, "artifactId"))
            dv, dt = sub(text(d, "version")), text(d, "type") or "jar"
            if text(d, "scope") == "import" and dt == "pom" and dv:
                _, sub_mgmt, _ = load_pom(dg, da, dv, set())
                mgmt.update(sub_mgmt)
            elif dv:
                mgmt[(dg, da)] = (dv, dt)
    dl = root.find("m:dependencies", NS)
    if dl is not None:
        for d in dl.findall("m:dependency", NS):
            scope = text(d, "scope") or "compile"
            if scope not in ("compile", "runtime"): continue
            if text(d, "optional") == "true": continue
            dg, da = sub(text(d, "groupId")), sub(text(d, "artifactId"))
            dv, dt = sub(text(d, "version")), text(d, "type")
            if (dg, da) in mgmt:
                mv, mt = mgmt[(dg, da)]
                dv = dv or mv; dt = dt or mt
            if not dv or "${" in dv: continue
            dv = dv.strip("[]()").split(",")[0]
            deps.append((dg, da, dv, dt or "jar"))
    return props, mgmt, deps

def ver_key(v):
    parts = []
    for p in v.replace("-", ".").split("."):
        parts.append((0, int(p)) if p.isdigit() else (1, p))
    return parts

def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    chosen = {}   # (g,a) -> (v,type)
    queue = []
    for seed in sys.argv[2:]:
        g, a, v = seed.split(":")
        queue.append((g, a, v, "aar"))
    while queue:
        g, a, v, t = queue.pop(0)
        cur = chosen.get((g, a))
        if cur and ver_key(cur[0]) >= ver_key(v):
            continue
        chosen[(g, a)] = (v, t)
        _, _, deps = load_pom(g, a, v)
        queue.extend(deps)
    files = []
    for (g, a), (v, t) in sorted(chosen.items()):
        ext = "aar" if t == "aar" else "jar"
        path = f"{g.replace('.', '/')}/{a}/{v}/{a}-{v}.{ext}"
        data = fetch(path)
        if data is None and ext == "jar":
            ext = "aar"; data = fetch(path[:-3] + "aar")
        if data is None:
            print(f"AVISO: nao baixou {g}:{a}:{v} ({t})", file=sys.stderr)
            continue
        dest = os.path.join(out, f"{a}-{v}.{ext}")
        with open(dest, "wb") as f: f.write(data)
        files.append(dest)
        print(f"{g}:{a}:{v} -> {dest} ({len(data)//1024} KB)")
    with open(os.path.join(out, "deps.txt"), "w") as f:
        f.write("\n".join(files) + "\n")

if __name__ == "__main__":
    main()
