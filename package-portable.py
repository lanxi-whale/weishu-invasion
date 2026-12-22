"""Build or verify the three Windows portable archives using 7-Zip and Python 3.10+."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

PREFIX = "卫戍协议：侵略v"
PORTABLE = "4v4-Portable/"
LIMIT = 2_000_000_000
SEVEN = shutil.which("7z") or str(Path(os.getenv("ProgramFiles", "C:/Program Files")) / "7-Zip/7z.exe")
OPTIONS = ["-mx=3", "-mqs=on", "-md=16m", "-ms=128m", "-mmt=4"]


def run(*args, cwd=None):
    return subprocess.run([SEVEN, *args, "-sccUTF-8", "-bsp0"], cwd=cwd, check=True,
                          stdout=subprocess.PIPE, encoding="utf-8").stdout


def inventory(path):
    if path.suffix == ".zip":
        with ZipFile(path) as archive:
            rows = [(i.filename, (i.file_size, i.CRC)) for i in archive.infolist() if not i.is_dir()]
    else:
        rows = []
        for record in run("l", "-slt", "-ba", path).strip().split("\n\n"):
            fields = dict(line.split(" = ", 1) for line in record.splitlines() if " = " in line)
            if fields.get("Attributes", "").startswith("D"):
                continue
            name = fields["Path"].replace("\\", "/")
            rows.append((name, (int(fields["Size"]), int(fields.get("CRC") or "0", 16))))
    if not rows or len({name.casefold() for name, _ in rows}) != len(rows):
        raise ValueError(f"{path.name} 为空或有重名文件")
    return dict(rows)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify(core, art, full, version):
    if full.stat().st_size >= LIMIT:
        raise ValueError(f"{full.name} 达到或超过 {LIMIT} 字节")
    base, media, combined = map(inventory, (core, art, full))
    with ZipFile(core) as archive:
        actual = json.loads(archive.read(PORTABLE + "package.json")).get("version")
        if actual != version:
            raise ValueError(f"本体版本 {actual} 与目标 {version} 不一致")
        for camp in ("game", "game_ops"):
            prefix = PORTABLE + camp + "/"
            for rel in ("data/local-assets.json", "data/local-fx.json"):
                if prefix + rel not in media:
                    raise ValueError(f"素材缺少 {prefix + rel}")
            manifest = archive.read(prefix + "data/assets.json").decode("utf-8")
            json.loads(manifest)
            refs = set(re.findall(r'"(/(?:assets|fonts)/[^"]+)"', manifest))
            absent = [u for u in refs if prefix + "public" + u not in combined]
            if not refs or absent:
                raise ValueError(f"{camp} 资源清单异常 {absent[:5]}")
    for path in ("start.js", "launch.ps1", "启动游戏.bat", "runtime/x64/node.exe", "runtime/arm64/node.exe"):
        if PORTABLE + path not in base:
            raise ValueError(f"本体缺少 {path}")
    if base.keys() & media.keys():
        raise ValueError("本体和素材存在重名文件")
    expected = base | media
    if "启动游戏.bat" not in base or combined != expected:
        delta = set(combined.items()) ^ set(expected.items())
        raise ValueError(f"整合包未能逐项匹配两份分包 {list(delta)[:4]}")
    report = []
    for path, entries in ((core, base), (art, media), (full, combined)):
        run("t", "-mmt=4", path)
        report.append((path.name, len(entries), path.stat().st_size, sha256(path)))
    return report


def build(body_dir, art_dir, out):
    """Both staging directories contain a 4v4-Portable tree. Only release files belong there."""
    if body_dir.resolve() == art_dir.resolve() or not (body_dir / "启动游戏.bat").is_file():
        raise ValueError("请分别提供带外层启动脚本的本体目录和素材目录")
    manifest = json.loads((body_dir / PORTABLE / "package.json").read_text(encoding="utf-8-sig"))
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("版本号应为三段数字")
    name = PREFIX + version
    out = (out / name).resolve()
    if any(out.is_relative_to(folder.resolve()) for folder in (body_dir, art_dir)):
        raise ValueError("输出目录不能放在待打包目录内")
    out.mkdir(parents=True, exist_ok=True)
    names = [name + ending for ending in ("-本体.zip", "-素材.7z", "-整合包.7z")]
    for filename in [*names, "三包校验.sha256"]:
        if (out / filename).exists():
            raise FileExistsError(out / filename)
    with tempfile.TemporaryDirectory(dir=out, prefix=".pack-") as tmp:
        core, art, full = [Path(tmp) / n for n in names]
        run("a", "-tzip", "-mm=Deflate", "-mx=5", "-mcu=on", core, "*", cwd=body_dir)
        run("a", "-t7z", *OPTIONS, art, "4v4-Portable", cwd=art_dir)
        shutil.copyfile(art, full)
        run("a", "-t7z", *OPTIONS, full, "*", cwd=body_dir)
        report = verify(core, art, full, version)
        for package in (core, art, full):
            package.rename(out / package.name)
    with (out / "三包校验.sha256").open("x", encoding="utf-8") as checks:
        for filename, _, _, digest in report:
            print(f"{digest}  {filename}", file=checks)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="从两个干净的暂存目录生成本体、素材、整合包并校验")
    parser.add_argument("body", type=Path, help="含外层启动游戏.bat 和 4v4-Portable 的本体暂存目录")
    parser.add_argument("assets", type=Path, help="含 4v4-Portable 的素材暂存目录")
    parser.add_argument("output", type=Path, help="版本目录的上级目录")
    args = parser.parse_args()
    for row in build(args.body, args.assets, args.output):
        print(*row)

