"""Return 'present' only when all published JVM coordinates match the staged files."""

import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

BASE = "https://repo.maven.apache.org/maven2/"


def check(root):
    files = sorted(root.rglob("*.jar")) + sorted(root.rglob("*.pom"))
    if len(files) != 4:
        raise ValueError("Expected the three JARs and one POM")
    present = 0
    for path in files:
        url = BASE + path.relative_to(root).as_posix()
        try:
            with urlopen(url, timeout=30) as response:
                if response.read() != path.read_bytes():
                    raise ValueError(f"Published bytes differ for {path.name}")
        except HTTPError as error:
            if error.code == 404:
                continue
            raise
        present += 1
    if present and present != len(files):
        raise ValueError("Maven Central serves an incomplete release; retry verification later")
    print("present" if present else "absent")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
