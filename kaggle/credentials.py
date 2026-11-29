"""Run only in Kaggle. Secrets are never printed or saved as notebook outputs."""
from pathlib import Path
import sys, subprocess
from kaggle_secrets import UserSecretsClient

QUANT = "Q5_K_M"  # Change to Q4_K_M only if you also update INFERENCE_MODEL_LABEL in Vercel.
PUBLIC_BASE_URL = normalize_public_url(PUBLIC_BASE_URL) if PUBLIC_BASE_URL else ""
try:
    _secrets = UserSecretsClient()
    _ccis_api_key = _secrets.get_secret("CCIS_INFERENCE_KEY").strip()
    _ccis_ngrok_token = _secrets.get_secret("NGROK_AUTHTOKEN").strip()
except Exception:
    raise RuntimeError("Add and enable CCIS_INFERENCE_KEY and NGROK_AUTHTOKEN in Kaggle Add-ons > Secrets, then rerun this cell.") from None
if len(_ccis_api_key) < 32 or any(char.isspace() for char in _ccis_api_key):
    raise ValueError("CCIS_INFERENCE_KEY must contain at least 32 random characters, without spaces.")
if not _ccis_ngrok_token:
    raise ValueError("NGROK_AUTHTOKEN is empty. Use your token from the ngrok dashboard.")

if globals().get("ccis_chat_app") is not None:
    ccis_chat_app.close()  # Free the GPU used by the old in-notebook UI.
if callable(globals().get("stop_ccis_api")):
    stop_ccis_api()

try:
    from pyngrok import ngrok, conf
except ImportError:
    subprocess.run([sys.executable, "-m", "pip", "install", "pyngrok==9.1.4", "requests"], check=True)
    from pyngrok import ngrok, conf
