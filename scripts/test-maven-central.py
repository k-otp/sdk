import io
import unittest
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import HTTPError

central = import_module("check-central-maven")


class CentralChecks(unittest.TestCase):
    def test_honors_rate_limit_before_retry(self):
        error = HTTPError("https://example.com", 429, "Rate limited", {"Retry-After": "37"}, None)
        with patch.object(central, "urlopen", side_effect=[error, io.BytesIO(b"pom")]), \
                patch.object(central.time, "sleep") as sleep:
            self.assertEqual(central.fetch(error.url), b"pom")
            sleep.assert_called_once_with(37)

    def test_persistent_limit_is_an_error(self):
        error = HTTPError("https://example.com", 429, "Rate limited", {}, None)
        with patch.object(central, "urlopen", side_effect=error) as request, \
                patch.object(central.time, "sleep"), self.assertRaises(HTTPError):
            central.fetch(error.url)
        self.assertEqual(request.call_count, 2)

    def test_waiting_checks_pom_first_and_preflight_rejects_partial_uploads(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ["sdk.pom", "sdk.jar", "sdk-sources.jar", "sdk-javadoc.jar"]:
                (root / name).write_bytes(b"expected")
            with patch.object(central, "fetch", return_value=None) as request:
                self.assertEqual(central.check(root, waiting=True), "pending")
                request.assert_called_once_with(central.BASE + "sdk.pom")
            with patch.object(central, "fetch", side_effect=[None, b"expected", None, None]):
                with self.assertRaisesRegex(ValueError, "incomplete release"):
                    central.check(root)
            with patch.object(central, "fetch", return_value=b"unexpected"):
                with self.assertRaisesRegex(ValueError, "bytes differ"):
                    central.check(root, waiting=True)
            with patch.object(central, "fetch", return_value=b"expected") as request:
                self.assertEqual(central.check(root, waiting=True), "present")
                self.assertEqual(request.call_count, 4)


if __name__ == "__main__":
    unittest.main()
