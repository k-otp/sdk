"""Return 'present' only when all published JVM coordinates match the staged files."""

import sys
import time
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

BASE = "https://repo.maven.apache.org/maven2/"


def fetch(url):
    request = Request(url, headers={"User-Agent": "K-OTP SDK release verification"})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=30) as response:
                return response.read()
        except HTTPError as error:
            error.close()
            if error.code == 404:
                return None
            if error.code != 429 or attempt:
                raise
            retry_after = error.headers.get("Retry-After", "90").strip()
            try:
                delay = int(retry_after) if retry_after.isdecimal() else (
                    parsedate_to_datetime(retry_after).timestamp() - time.time()
                )
            except (ValueError, TypeError, OverflowError):
                delay = 90
            if delay > 300:
                raise
            delay = max(0, delay)
            print(f"Central rate limit. Waiting {delay:.0f}s before one retry.", file=sys.stderr)
            time.sleep(delay)


def check(root, waiting=False):
    poms, jars = sorted(root.rglob("*.pom")), sorted(root.rglob("*.jar"))
    if len(poms) != 1 or len(jars) != 3:
        raise ValueError("Expected the three JARs and one POM")
    present = 0
    for path in poms + jars:
        url = BASE + path.relative_to(root).as_posix()
        content = fetch(url)
        if content is None:
            if waiting:
                return "pending"
            continue
        if content != path.read_bytes():
            raise ValueError(f"Published bytes differ for {path.name}")
        present += 1
    if present and present != len(poms) + len(jars):
        raise ValueError("Maven Central serves an incomplete release; retry verification later")
    return "present" if present else "absent"


if __name__ == "__main__":
    print(check(Path(sys.argv[1]), waiting="--wait-for-publication" in sys.argv[2:]))
