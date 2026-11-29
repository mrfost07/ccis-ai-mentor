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
