"""Fixed-domain checks need no credentials, tunnel, GPU, or model download."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("ccis_domain", Path(__file__).resolve().parents[1]/"kaggle/domain_config.py")
domain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(domain)

class FixedDomainTests(unittest.TestCase):
    def test_free_plan_uses_auto_https_without_requesting_old_hostname(self):
        for upstream in ("http://127.0.0.1:39887", "http://127.0.0.1:59241"):
            self.assertEqual(domain.endpoint_options(upstream, ""), {
                "upstream": {"url": upstream}, "url": "https://", "bindings": ["public"]})

    def test_auto_selection_accepts_actual_https_hostname(self):
        self.assertEqual(domain.check_public_url("", "https://new-assigned.ngrok-free.dev"),
            "https://new-assigned.ngrok-free.dev")
        with self.assertRaises(ValueError):
            domain.check_public_url("", "http://new-assigned.ngrok-free.dev")

    def test_explicit_domain_is_passed_as_an_exact_url(self):
        self.assertEqual(domain.endpoint_options("http://127.0.0.1:39887", "https://Assigned.ngrok-free.dev/")["url"],
            "https://assigned.ngrok-free.dev")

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
