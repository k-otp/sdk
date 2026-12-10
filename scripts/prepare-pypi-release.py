"""Stage the verified GitHub release distributions that are missing from PyPI."""

import hashlib
import json
import shutil
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen


def main(source: Path, destination: Path) -> None:
    # This release predates immutable GitHub releases. Pin its reviewed index.
    index_bytes = (source / "index.json").read_bytes()
    if (
        hashlib.sha256(index_bytes).hexdigest()
        != "972da96d1d0739096f187c2b28d7aec907787501c798cf6a9881202985a7b96d"
    ):
        raise ValueError("Unexpected release index")
    index = json.loads(index_bytes)
    package = next(item for item in index["packages"] if item["target"] == "Python")
    if (index["tag"], package["package"], package["version"]) != (
        "server-sdk-v0.2.0",
        "kotp-sdk",
        "0.2.0",
    ):
        raise ValueError("Unexpected Python release")
    checksums = {}
    for line in (source / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split()
        checksums[name] = digest

    try:
        with urlopen(
            "https://pypi.org/pypi/kotp-sdk/0.2.0/json", timeout=30
        ) as response:
            published = {item["filename"]: item for item in json.load(response)["urls"]}
    except HTTPError as error:
        if error.code != 404:
            raise
        published = {}

    files = package["artifacts"]
    if set(published) - set(files):
        raise ValueError("PyPI contains an unexpected distribution for this version")
    missing = []
    for name in files:
        digest = hashlib.sha256((source / name).read_bytes()).hexdigest()
        if digest != index["assets"][name] or digest != checksums[name]:
            raise ValueError(f"Release checksum mismatch for {name}")
        if name in published:
            if (
                published[name]["yanked"]
                or published[name]["digests"]["sha256"] != digest
            ):
                raise ValueError(f"PyPI already has a different or yanked {name}")
        else:
            missing.append(name)

    destination.mkdir()
    for name in missing:
        shutil.copyfile(source / name, destination / name)
    print(f"Verified {len(files)} release files. Staged {len(missing)} for upload.")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
