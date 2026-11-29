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


"""Fresh Kaggle notebook: discover attached GGUFs and install only the native runtime."""
from pathlib import Path
import importlib.util
import os, shutil, site, subprocess, sys, tarfile, urllib.request

if not Path("/kaggle/input").is_dir():
    raise RuntimeError("Run this cell in Kaggle with your saved model attached under Input.")

INPUT_MODELS = {}
all_ggufs = sorted(Path("/kaggle/input").rglob("*.gguf"))
for quant in (QUANT,):
    matches = [path for path in all_ggufs if quant in path.name.upper()]
    if len(matches)>1:
        raise RuntimeError(f"Multiple {quant} inputs are attached. Keep one version attached: {matches}")
    if matches:
        with matches[0].open("rb") as handle:
            assert handle.read(4)==b"GGUF", f"Invalid model header: {matches[0]}"
        INPUT_MODELS[quant] = matches[0]
        print(f"Attached: {quant} · {matches[0].stat().st_size/2**30:.2f} GiB\n{matches[0]}",flush=True)
if not INPUT_MODELS:
    raise RuntimeError("No Q4/Q5 GGUF found. Use Add Input → Models and attach your saved variation.")

RELEASE = "b12832"
DEMO_ROOT = Path("/kaggle/working/ccis-mentor-demo")
DEMO_ROOT.mkdir(parents=True,exist_ok=True)
DEMO_RUNTIME = Path("/kaggle/working/ccis-demo-runtime")/RELEASE
DEMO_RUNTIME.mkdir(parents=True,exist_ok=True)

def _demo_download(filename):
    if shutil.disk_usage(DEMO_RUNTIME).free < 2*2**30:
        raise RuntimeError("At least 2 GiB free disk is needed for the runtime.")
    url = f"https://github.com/ggml-org/llama.cpp/releases/download/{RELEASE}/{filename}"
    archive = DEMO_RUNTIME/filename
    print("Downloading GPU runtime:",filename,flush=True)
    urllib.request.urlretrieve(url,archive)
    with tarfile.open(archive) as source:
        source.extractall(DEMO_RUNTIME,filter="data")
    archive.unlink()  # Temporary runtime archive only, never your model files.

if not list(DEMO_RUNTIME.rglob("llama-server")):
    _demo_download(f"llama-{RELEASE}-bin-ubuntu-cuda-12.8-x64.tar.gz")
probes = list(DEMO_RUNTIME.rglob("llama-bench"))
assert len(probes)==1,"The downloaded runtime is incomplete."
probe = probes[0]
probe.chmod(probe.stat().st_mode|0o111)

def _demo_env():
    env = os.environ.copy()
    env["CUDA_VISIBLE_DEVICES"] = "0"
    env.pop("GGML_BACKEND_PATH",None)
    libs = {str(path.parent) for path in DEMO_RUNTIME.rglob("*.so*")}
    for package_dir in site.getsitepackages():
        libs.update(str(path) for path in Path(package_dir).glob("nvidia/*/lib") if path.is_dir())
        if (Path(package_dir)/"torch/lib").is_dir():
            libs.add(str(Path(package_dir)/"torch/lib"))
    env["LD_LIBRARY_PATH"] = ":".join(sorted(libs))+":"+env.get("LD_LIBRARY_PATH","")
    return env

gpu = subprocess.run([str(probe),"--list-devices"],env=_demo_env(),capture_output=True,text=True)
if gpu.returncode or "CUDA0" not in gpu.stdout+gpu.stderr:
    _demo_download(f"cudart-llama-{RELEASE}-bin-ubuntu-cuda-12.8-x64.tar.gz")
    gpu = subprocess.run([str(probe),"--list-devices"],env=_demo_env(),capture_output=True,text=True)
(DEMO_ROOT/"runtime-check.txt").write_text(gpu.stdout+gpu.stderr)
if gpu.returncode or "CUDA0" not in gpu.stdout+gpu.stderr:
    raise RuntimeError("CUDA is unavailable. Enable GPU T4 x2 in Settings.\n"+(gpu.stdout+gpu.stderr)[-2500:])
print("CUDA0 is available.",flush=True)


"""Authenticated, session-based API for the separate Vercel demonstration."""
import atexit, os, socket, tempfile, time
import requests
from urllib.parse import urlsplit

if QUANT not in INPUT_MODELS:
    raise RuntimeError(f"Attach your saved {QUANT} GGUF variation under Input first.")
_servers = list(DEMO_RUNTIME.rglob("llama-server"))
if len(_servers) != 1:
    raise RuntimeError("Expected one llama-server in the runtime.")
_api_server = _servers[0]
_api_server.chmod(_api_server.stat().st_mode | 0o111)
_key_handle = tempfile.NamedTemporaryFile(mode="w", prefix="ccis-api-key-", delete=False)
_key_path = Path(_key_handle.name)
os.chmod(_key_path, 0o600)
_key_handle.write(_ccis_api_key + "\n")
_key_handle.close()
with socket.socket() as _port_socket:
    _port_socket.bind(("127.0.0.1", 0))
    _api_port = _port_socket.getsockname()[1]
_api_base = f"http://127.0.0.1:{_api_port}"
_api_headers = {"Authorization": "Bearer " + _ccis_api_key}
_api_log = DEMO_ROOT / "ccis-api-server.log"
_api_command = [str(_api_server), "-m", str(INPUT_MODELS[QUANT]), "-ngl", "99",
    "-dev", "CUDA0", "-sm", "none", "-mg", "0", "-c", "2048", "-np", "1",
    "-b", "512", "-ub", "128", "-t", "2", "--jinja", "--reasoning-format", "none",
    "--alias", "ccis-mentor", "--host", "127.0.0.1", "--port", str(_api_port),
    "--api-key-file", str(_key_path)]
with _api_log.open("w") as _log:
    _api_process = subprocess.Popen(_api_command, env=_demo_env(), stdout=_log,
        stderr=subprocess.STDOUT, start_new_session=True)
_api_tunnel = None
_api_session = requests.Session()
_api_session.trust_env = False
_ngrok_config = conf.PyngrokConfig(
    auth_token=_ccis_ngrok_token,
    config_path="/tmp/ccis-ngrok.yml",
    config_version="3",
)

def stop_ccis_api():
    global _api_tunnel
    if _api_tunnel is not None:
        try: ngrok.disconnect(_api_tunnel.public_url, pyngrok_config=_ngrok_config)
        except Exception: pass
        _api_tunnel = None
    if _api_process.poll() is None:
        _api_process.terminate()
        try: _api_process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            _api_process.kill()
            _api_process.wait(timeout=3)
    _api_session.close()
    _key_path.unlink(missing_ok=True)

atexit.register(stop_ccis_api)
try:
    _began = time.monotonic()
    _next_status = 0
    while True:
        _elapsed = time.monotonic() - _began
        if _api_process.poll() is not None:
            raise RuntimeError("Model server exited. Read the server log shown below.")
        if _elapsed > 120:
            raise TimeoutError("Model startup exceeded 120 seconds.")
        if _elapsed >= _next_status:
            print(f"Loading {QUANT}: {int(_elapsed)}s", flush=True)
            _next_status += 5
        try:
            with _api_session.get(_api_base + "/health", headers=_api_headers, timeout=2) as _response:
                if _response.ok and _response.json().get("status") == "ok": break
        except requests.RequestException: pass
        time.sleep(0.5)

    # Refuse to expose the server unless inference endpoints require the API key.
    with _api_session.get(_api_base + "/v1/models", timeout=5) as _response:
        if _response.status_code != 401:
            raise RuntimeError("API-key protection was not enabled. The tunnel was not opened.")
    print("Testing a short reply on the GPU…", flush=True)
    with _api_session.post(_api_base + "/v1/chat/completions", headers=_api_headers,
        json={"model":"ccis-mentor", "messages":[{"role":"user","content":"Say hello in one short sentence."}],
              "max_tokens":16, "temperature":0, "stream":False, "reasoning_format":"none"}, timeout=(5,90)) as _response:
        _response.raise_for_status()
        _answer = _response.json()["choices"][0]["message"].get("content", "")
        if not _answer.strip(): raise RuntimeError("The local inference test returned no text.")
    print("Local inference and API authentication passed. Opening the HTTPS tunnel…", flush=True)
    # v3 endpoints use url/upstream, not v2 bind_tls/schemes/inspect options.
    # Blank PUBLIC_BASE_URL lets ngrok select an endpoint allowed by the account.
    _api_tunnel = ngrok.connect(
        **endpoint_options(_api_base, PUBLIC_BASE_URL),
        pyngrok_config=_ngrok_config,
    )
    _public_url = check_public_url(PUBLIC_BASE_URL, _api_tunnel.public_url)
    if urlsplit(_public_url).scheme != "https":
        raise RuntimeError("An HTTPS tunnel is required.")
    with requests.get(_public_url + "/health", headers={**_api_headers,"ngrok-skip-browser-warning":"1"}, timeout=20) as _response:
        _response.raise_for_status()
        if _response.json().get("status") != "ok": raise RuntimeError("The public tunnel did not reach the model.")
    print("\nAPI ready. In the Vercel project's Environment Variables, set:")
    print("INFERENCE_BASE_URL=" + _public_url)
    if PUBLIC_BASE_URL:
        print("Configured domain verified. Keep this same URL in Vercel when restarting the notebook.")
    else:
        print("Automatic HTTPS endpoint selected. Compare this URL with Vercel's INFERENCE_BASE_URL.")
        print("If the URL changed, update only INFERENCE_BASE_URL and redeploy; keep the existing API key.")
    print("INFERENCE_MODEL_LABEL=" + QUANT)
    print("INFERENCE_API_KEY = the same value you saved as CCIS_INFERENCE_KEY in Kaggle Secrets.")
    print("The API key is intentionally not printed. Redeploy Vercel after changing environment variables.")
    print("\nKeep this Kaggle GPU session running during the demo. Closing/stopping the session takes inference offline.")
    print("To stop this API, run: stop_ccis_api()")
    print("Server log:", _api_log)
except BaseException as _setup_error:
    stop_ccis_api()
    print("API setup stopped. Recent server log (API key redacted):")
    print(_api_log.read_text(errors="replace")[-4000:].replace(_ccis_api_key,"[REDACTED]").replace(_ccis_ngrok_token,"[REDACTED]"))
    if isinstance(_setup_error, KeyboardInterrupt):
        raise
    # Some ngrok authentication errors include the submitted token. Never leave
    # it in a saved notebook traceback.
    _safe_error = str(_setup_error).replace(_ccis_api_key,"[REDACTED]").replace(_ccis_ngrok_token,"[REDACTED]")
    raise RuntimeError("API setup failed: " + _safe_error) from None
