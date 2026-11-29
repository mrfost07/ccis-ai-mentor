"""Use ngrok's automatic endpoint unless an account-assigned domain is known."""
from urllib.parse import urlsplit

# The account-assigned dev domain supplied from https://dashboard.ngrok.com/domains.
# Keep this value saved in the notebook to reuse the same public endpoint.
# A previous live tunnel URL is not proof that its hostname can be requested again.
PUBLIC_BASE_URL = "https://nicolas-coagulable-vocatively.ngrok-free.dev"

def endpoint_options(upstream_url, public_url):
    return {
        "upstream": {"url": upstream_url},
        "url": normalize_public_url(public_url) if public_url else "https://",
        "bindings": ["public"],
    }

def normalize_public_url(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Set PUBLIC_BASE_URL at the top of this cell to https:// followed by the exact domain in ngrok Dashboard > Domains.")
    value = value.strip()
    parsed = urlsplit(value)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
        or parsed.password is not None or parsed.path not in ("", "/")
        or parsed.query or parsed.fragment or parsed.port not in (None, 443)
        or any(character.isspace() for character in value) or "*" in parsed.hostname):
        raise ValueError("PUBLIC_BASE_URL must be your exact HTTPS ngrok domain, without credentials, paths, query strings, or a custom port.")
    return "https://" + parsed.hostname.lower()

def check_public_url(expected, actual):
    actual = normalize_public_url(actual)
    if expected and actual != normalize_public_url(expected):
        raise RuntimeError(f"ngrok returned {actual}, but the configured fixed endpoint is {expected}. Setup stopped to prevent an unexpected base URL change.")
    return actual
