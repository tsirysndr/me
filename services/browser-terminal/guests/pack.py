# SPDX-License-Identifier: Apache-2.0
"""Package only public base images. Usage: python3 pack.py BUILD OUTPUT."""
import gzip
import hashlib
import json
import argparse
import uuid
from pathlib import Path

linux_guests = json.loads(Path(__file__).with_name("linux-guests.json").read_text())
parser = argparse.ArgumentParser()
parser.add_argument("build", type=Path)
parser.add_argument("out", type=Path)
selection = parser.add_mutually_exclusive_group()
selection.add_argument("--debian-image", type=Path, help="package only the specified browser Debian image")
selection.add_argument("--nixos", action="store_true", help="package only the NixOS root image")
selection.add_argument("--xnu", action="store_true", help="package the public XNU APFS base and kext collection only")
selection.add_argument("--zircon", action="store_true", help="package the Zircon kernel and Debian boot image only")
selection.add_argument("--linux", nargs="+", choices=linux_guests, help="package the selected Linux images")
args = parser.parse_args()
build, out = args.build, args.out
blobs = out / "blocks"
blobs.mkdir(parents=True, exist_ok=True)
chunk = 1024 * 1024

def store(data):
    digest = hashlib.sha256(data).hexdigest()
    path = blobs / (digest + ".gz")
    if not path.exists():
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(data, compresslevel=4, mtime=0))
        tmp.replace(path)
    return digest

def boot_packs(disk, ranges):
    """Group the measured 4 KiB reads into short, independently verified downloads."""
    result = []
    with disk.open("rb") as fp:
        payload = bytearray()
        offsets = []
        for first, count in ranges:
            while count:
                take = min(count, (chunk - len(payload)) // 4096)
                fp.seek(first * 4096)
                payload.extend(fp.read(take * 4096))
                offsets.append([first, take])
                first += take
                count -= take
                if len(payload) == chunk:
                    result.append([store(payload), offsets])
                    payload, offsets = bytearray(), []
        if payload:
            result.append([store(payload), offsets])
    return result

profiles = json.loads(Path(__file__).with_name("boot-profile.json").read_text())
def pack_disk(disk, legacy_identity=False):
    # Local-file XNU consoles keyed OPFS writes by a digest of 8 MiB digests.
    # Keep that identity so visitors retain their writes to this exact base.
    group = hashlib.sha256()
    groups = []
    hashes = []
    checksum = hashlib.sha256()
    with disk.open("rb") as fp:
        while data := fp.read(chunk):
            checksum.update(data)
            if legacy_identity:
                group.update(data)
                if fp.tell() % (8 * chunk) == 0 or fp.tell() == disk.stat().st_size:
                    groups.append(group.hexdigest())
                    group = hashlib.sha256()
            hashes.append(store(data) if data.count(0) != len(data) else None)
    identity = hashlib.sha256("".join(groups).encode()).hexdigest() if legacy_identity else checksum.hexdigest()
    return dict(size=disk.stat().st_size, identity=identity, chunk=chunk, blocks=hashes,
                bootPacks=boot_packs(disk, profiles.get(checksum.hexdigest(), [])))

guests = (*linux_guests, "freebsd", "netbsd", "openbsd")
if args.linux:
    guests = args.linux
elif args.zircon:
    guests = ("zircon",)
elif args.xnu:
    guests = ("xnu",)
elif args.nixos:
    guests = ("nixos",)
elif args.debian_image:
    guests = ("debian",)
for os in guests:
    linux = os in linux_guests
    if os == "zircon":
        kernel = build / "zircon/zircon.wasm"
        manifest = pack_disk(build / "zircon/debian.zbi")
    elif os == "xnu":
        base = build / os
        kernel = base / "obj/RELEASE_ARM64_WASM/kernel.wasm"
        manifest = pack_disk(base / "root-apfs.img", legacy_identity=True)
        manifest["bootUUID"] = str(uuid.UUID((base / "root-apfs.img.uuid").read_text().strip()))
        manifest["kexts"] = pack_disk(base / "kexts.kwkc")
    else:
        kernel = build / ("bundle/unkernel.wasm" if linux else f"{os}/{os}32.wasm")
        disk = build / (f"distro/{os}.erofs" if linux else f"{os}/{os}.img")
        manifest = pack_disk(args.debian_image or disk)
    wasm = kernel.read_bytes()
    manifest.update(kernel=store(wasm), kernelParts=[store(wasm[i:i+chunk]) for i in range(0, len(wasm), chunk)])
    tmp = out / f"{os}.tmp"
    tmp.write_text(json.dumps(manifest, separators=(",", ":")))
    tmp.replace(out / f"{os}.json")
    print(os, flush=True)
