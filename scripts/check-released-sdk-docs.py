"""Verify that both public server SDK guides link to the release just published."""

import re
import sys
from urllib.request import Request, urlopen


def check_guide(document, tag):
    link = f"https://github.com/k-otp/sdk/releases/tag/{tag}"
    if not re.search(re.escape(link) + r"(?=[)#\s])", document):
        raise ValueError(f"Published guide must link to {tag}")


def main(tag):
    if not re.fullmatch(r"server-sdk-v\d+\.\d+\.\d+", tag):
        raise ValueError("Invalid native release tag")
    for locale in ("", "ko/"):
        url = f"https://docs.k-otp.dev/{locale}reference/server-sdks.mdx"
        request = Request(url, headers={"User-Agent": "K-OTP SDK release checks"})
        with urlopen(request, timeout=20) as response:
            check_guide(response.read().decode(), tag)
        print(f"{url} references {tag}")


if __name__ == "__main__":
    main(sys.argv[1])
