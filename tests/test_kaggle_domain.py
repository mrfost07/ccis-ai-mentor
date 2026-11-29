"""Fixed-domain checks need no credentials, tunnel, GPU, or model download."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("ccis_domain", Path(__file__).resolve().parents[1]/"kaggle/domain_config.py")
domain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(domain)

class FixedDomainTests(unittest.TestCase):
    def test_normalizes_hostname_case_and_root_slash(self):
        self.assertEqual(domain.normalize_public_url(" https://Assigned-Name.ngrok-free.app/ "), "https://assigned-name.ngrok-free.app")

    def test_empty_setting_requires_account_domain(self):
        with self.assertRaisesRegex(ValueError, "Dashboard > Domains"):
            domain.normalize_public_url("")

    def test_rejects_changed_public_hostname(self):
        with self.assertRaisesRegex(RuntimeError, "unexpected base URL change"):
            domain.check_public_url("https://assigned-name.ngrok-free.app", "https://7420-34-85-203-239.ngrok-free.app")

    def test_rejects_non_origin_or_credential_urls(self):
        for value in ("https://", "http://assigned-name.ngrok-free.app", "https://user:password@host.ngrok-free.app",
            "https://host.ngrok-free.app/v1", "https://host.ngrok-free.app?token=test", "https://host.ngrok-free.app#fragment",
            "https://host.ngrok-free.app:444", "https://*.ngrok-free.app"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                domain.normalize_public_url(value)

if __name__ == "__main__":
    unittest.main()
