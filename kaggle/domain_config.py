"""A fixed public endpoint is notebook configuration, not an API secret."""
from urllib.parse import urlsplit

# Copy the exact domain from https://dashboard.ngrok.com/domains once.
# Keep this line saved in your notebook; do not use a newly generated tunnel URL.
PUBLIC_BASE_URL = "https://7420-34-85-203-239.ngrok-free.app"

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
    expected = normalize_public_url(expected)
    actual = normalize_public_url(actual)
    if actual != expected:
        raise RuntimeError(f"ngrok returned {actual}, but the configured fixed endpoint is {expected}. Setup stopped to prevent an unexpected base URL change.")
    return actual
