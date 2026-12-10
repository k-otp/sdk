"""Stage the verified GitHub release under the organization's Central coordinates."""

import hashlib
import json
import re
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

GROUP = "dev.k-otp"
ARTIFACT = "kotp-sdk"
BOOTSTRAP_TAG = "server-sdk-v0.2.1"
BOOTSTRAP_INDEX = "f3c2dd141b9bc58f0f725f5ecfc6269b7c95cee89d3cb113305c313dcc6447b2"
POM = "{http://maven.apache.org/POM/4.0.0}"


def stage(source, destination, tag, expected):
    match = re.fullmatch(r"server-sdk-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))", tag)
    if not match:
        raise ValueError("Invalid release tag")
    version = match[1]
    if tag == BOOTSTRAP_TAG:
        if expected and expected != BOOTSTRAP_INDEX:
            raise ValueError("Unexpected first release index digest")
        expected = BOOTSTRAP_INDEX
    raw = (source / "index.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Release index digest mismatch")
    index = json.loads(raw)
    if (index["tag"], index["version"]) != (tag, version):
        raise ValueError("Release version mismatch")
    [java] = [item for item in index["packages"] if item["target"] == "Java"]
    [kotlin] = [item for item in index["packages"] if item["target"] == "Kotlin"]
    # The historical GitHub release used dev.kotp; verify its original provenance.
    source_group = java["package"].split(":")[0]
    if source_group not in ("dev.kotp", GROUP):
        raise ValueError("Unexpected Java group")
    for item in (java, kotlin):
        if (item["version"], item["package"]) != (version, f"{source_group}:{ARTIFACT}"):
            raise ValueError("Unexpected JVM release coordinates")
    prefix = f"{ARTIFACT}-{version}"
    files = [prefix + suffix for suffix in (".pom", ".jar", "-sources.jar", "-javadoc.jar")]
    if sorted(java["artifacts"]) != sorted(files):
        raise ValueError("Unexpected Java release contents")
    sums = {name: digest for digest, name in (line.split() for line in (source / "SHA256SUMS").read_text().splitlines())}
    for filename in files:
        digest = hashlib.sha256((source / filename).read_bytes()).hexdigest()
        if digest != index["assets"][filename] or digest != sums[filename]:
            raise ValueError(f"Checksum mismatch for {filename}")

    pom_file = files[0]
    raw_pom = (source / pom_file).read_bytes()
    pom = ET.fromstring(raw_pom)
    if [pom.findtext(POM + key) for key in ("groupId", "artifactId", "version")] != [source_group, ARTIFACT, version]:
        raise ValueError("POM coordinates differ from release index")
    if source_group != GROUP:
        # Only the published coordinate changes. All signed JARs use the exact release bytes.
        ET.register_namespace("", POM[1:-1])
        ET.register_namespace("xsi", "http://www.w3.org/2001/XMLSchema-instance")
        pom.find(POM + "groupId").text = GROUP
        raw_pom = ET.tostring(pom, encoding="utf-8", xml_declaration=True) + b"\n"
    folder = destination / Path(*GROUP.split(".")) / ARTIFACT / version
    folder.mkdir(parents=True, exist_ok=False)
    (folder / pom_file).write_bytes(raw_pom)
    for name in files[1:]:
        shutil.copyfile(source / name, folder / name)
    print(folder)


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4])
