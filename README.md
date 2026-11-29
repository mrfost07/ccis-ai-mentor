# CCIS AI Mentor

A standalone Next.js chat and coding workspace for the CCIS CodeHub mentor model.
Created by Mark Renier B. Fostanes. The UI uses the user's supplied TUFFUI screens
and the upstream MIT components; see [TUFFUI-LICENSE](TUFFUI-LICENSE).

## Architecture

```text
Browser → Vercel /api/chat → authenticated HTTPS ngrok tunnel → Kaggle llama-server → GGUF on T4
```

Vercel runs the web interface and streaming proxy. The GGUF weights stay on Kaggle.
API credentials are server-only and never sent to the browser. The model runs only
while the Kaggle GPU session and tunnel are active. This is a temporary demo,
not an always-on inference service. It does not bypass notebook idle limits or quotas.

## Run locally

Use Node.js 22.9+ (Node 24 recommended).

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. Without inference settings, the app shows the model
as offline. It does not substitute fabricated replies.

## Start the Kaggle inference API

1. Create or open a Kaggle notebook. Enable **Internet** and **GPU T4 x2**.
2. Add your saved **Q5_K_M** model variation under **Input**:
   `markrenierfostanes/ccis-codehub-mentor-v2/gguf/q5-k-m`.
3. Create a free ngrok account and get your **authtoken** from
   [the ngrok dashboard](https://dashboard.ngrok.com/get-started/your-authtoken).
4. In Kaggle **Add-ons → Secrets**, add and enable:
   - `NGROK_AUTHTOKEN`: your ngrok authtoken.
   - `CCIS_INFERENCE_KEY`: your own random secret of at least 32 characters.
     Save that same value in a password manager; you will also use it in Vercel.
5. Import [kaggle/CCIS_Mentor_API.ipynb](kaggle/CCIS_Mentor_API.ipynb), or copy all
   of [kaggle/KAGGLE_API_CELL.py](kaggle/KAGGLE_API_CELL.py) into one code cell.
   `PUBLIC_BASE_URL` is configured as
   `https://nicolas-coagulable-vocatively.ngrok-free.dev`, the dev domain supplied
   from [ngrok Dashboard → Domains](https://dashboard.ngrok.com/domains).
   Save this setting in the notebook and use the authtoken from its owning account.
6. Run the cell. It finds the Input GGUF, installs the native CUDA runtime,
   verifies local inference and API authentication, and opens an HTTPS tunnel.
   If a domain is explicitly configured, it refuses a different returned hostname.
   It prints the endpoint URL, **never your key**. The first load can take longer.
7. Keep the GPU session active during your demo. To release it, run
   `stop_ccis_api()` and stop the Kaggle session. Never publish secret values
   in notebook code or output.

No training, Torch reinstall, or local model download is required. Do not run the
old notebook chat and this API simultaneously on the same GPU. The API cell closes
the known old chat instance first and stops its own prior instance when rerun.

## Connect Vercel

The project name is **ccis-ai-mentor**. In Vercel Project → Settings → Environment
Variables, set the following for Production (and Preview if needed):

| Name | Value |
| --- | --- |
| `INFERENCE_BASE_URL` | The HTTPS URL printed by Kaggle, with no `/v1` suffix |
| `INFERENCE_API_KEY` | The same value as Kaggle's `CCIS_INFERENCE_KEY` |
| `INFERENCE_MODEL_LABEL` | `Q5_K_M` |
| `DEMO_ACCESS_CODE` | Optional shared passphrase to restrict demo access |

**Redeploy after changing variables.** Open the website and click **Reconnect**.
Set `INFERENCE_BASE_URL` to `https://nicolas-coagulable-vocatively.ngrok-free.dev`.
Keep the same notebook domain and saved secrets on restarts. With those settings
unchanged, a Kaggle restart needs no Vercel variable update or redeploy. The cell
requests this exact domain and stops if ngrok returns a different hostname.

The dev domain must belong to the account owning `NGROK_AUTHTOKEN`.
`ERR_NGROK_313` means ngrok rejected a requested custom subdomain; verify the
account/domain pairing instead of reusing an arbitrary previous tunnel URL.
Ngrok provides an assigned static dev domain on free accounts; see
[ngrok's domain rules](https://ngrok.com/docs/gateway/domains).
The model remains offline whenever the Kaggle GPU session is stopped.

Vercel hides saved Secret values, including `INFERENCE_API_KEY`, in its editor.
A hidden value does not mean it was deleted. Keep the existing key unless you
intentionally rotate it in both services. Kaggle secrets must also be enabled
for the notebook you run. A `Stopping forwarder` / `Listener closed` message
while rerunning the cell is expected when it closes its previous tunnel.

When importing the GitHub repo into Vercel, select **Next.js** and leave Root
Directory at the repository root. The app uses Node route handlers with a
180-second execution limit and a shorter upstream timeout. Keep Fluid Compute
enabled if your Vercel plan requires it for this duration. No model binaries
belong in the GitHub repo or Vercel deployment.

The proxy adds basic per-instance throttling, body validation, bounded output,
and an optional signed access cookie. Per-instance throttling is not a distributed
quota. For a private demonstration, set `DEMO_ACCESS_CODE`; for a public site,
configure Vercel Firewall/rate rules for `/api/chat` as appropriate to your plan.
These prevent the public website from becoming an unrestricted consumer of your
GPU session. ngrok must permit the outgoing tunnel in your Kaggle runtime; if the
platform blocks it, use a supported inference host instead of bypassing restrictions.

## Chat

### First-visit verification

Cloudflare Turnstile checks visitors before either Chat or Coding Agent opens.
The server validates the token through Cloudflare Siteverify, including its
hostname and `visitor-entry` action. Chat, status and demo-access APIs also require
the signed visitor cookie, so hiding the challenge in the browser does not bypass it.

Configure these Vercel **Production** variables, then redeploy:

| Name | Value |
| --- | --- |
| `TURNSTILE_SITE_KEY` | Public site key from a Managed Turnstile widget |
| `TURNSTILE_SECRET_KEY` | Matching Cloudflare secret; save as a hidden Secret |
| `TURNSTILE_SESSION_SECRET` | Separate random 32+ character signing secret; save as a hidden Secret |

Allow `ccis-ai-mentor.vercel.app` in the widget's hostname settings. Add another
hostname only when you intend to run this widget there. The site key is delivered
through `/api/verification`; it needs no `NEXT_PUBLIC_` variable. Secret keys never
leave the server. Production rejects Cloudflare's dummy testing credentials.

Verified browsers receive a host-only, Secure, HttpOnly, SameSite=Strict cookie
valid for eight hours. Refreshing and changing screens reuse it. An expired
session reopens the check while preserving the mounted workspace and drafts.
Missing widget configuration, invalid tokens and Cloudflare outages cannot grant
access when Turnstile is enabled. The placeholder secret must be replaced before
deployment. Vercel Production fails closed even if widget keys are removed.
Local development intentionally disables the gate only when both
site and secret keys are absent. For automated UI checks use mocked widget and
verification responses; server tests separately verify token and cookie rejection.

Turnstile adds bot resistance; existing rate limits and resource bounds still
apply. It does not provide user accounts or a distributed usage quota.

See [Cloudflare server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).

- The interface displays **AI Mentor**, uses the official CodeHub C mark, and
  defaults to dark mode. The sun/moon button switches themes and remembers the choice.
- Streams model output, supports Stop, retry, Markdown and code copying.
- History stays in this browser's local storage, with Markdown export.
- The **Thinking** switch inside the message composer requests an optional model-generated summary. It is not a
  promise of verified internal reasoning or a change to the model's training.
- The model has a 2,048-token context. Old complete turns are trimmed when needed;
  a single oversized message is rejected rather than silently truncating code.
- The 512-token answer cap keeps demo responses bounded. Ask for a continuation
  when a long explanation reaches the cap.

## Coding agent

The second TUFFUI screen is at `/agent`, accessible from the navigation panel.

- **Ask** explains files. **Plan** produces a plan. **Act** requests structured
  file replacements, displayed as a diff for the user to review and apply.
- Changes affect a small **browser workspace**, not the GitHub repository or
  the Vercel server. The agent has no shell, credentials, or filesystem tools.
- Import up to four small text files or the downloaded `ccis-workspace.json`.
  Save manual edits before asking for a change.
- Applied changes create restorable session checkpoints. Download the workspace
  to preserve it; only the current saved files persist in local storage.
- **Run JavaScript** executes saved `.js` files in a worker inside an opaque-origin
  sandboxed iframe, with network access blocked by CSP and a two-second limit.
  Console output is real output from this run. This is not Node.js or a shell;
  package imports, Python, DOM scripts, and frameworks need a separate runtime.
- **Preview** renders static HTML/CSS in an isolated iframe. Scripts, navigation,
  external resources, forms, and remote frames are disabled.
- Invalid or truncated model proposals are rejected. No file is changed on an
  inference error. Ask for one small change at a time: the 3B model and short
  context/output budgets are a real constraint.

## Verify

```powershell
npm run typecheck
npm test
npm run build
```

Tests cover streamed chunks, prompt boundaries, context trimming, credential
handling, access cookies, cancellation, and coding proposal validation. UI checks
use a local stub response; they are not a benchmark of the actual Kaggle model.

## Sources

- [Kaggle notebook documentation](https://www.kaggle.com/docs/notebooks)
- [llama.cpp server API at the pinned runtime](https://github.com/ggml-org/llama.cpp/blob/b12832/tools/server/README.md)
- [pyngrok documentation](https://pyngrok.readthedocs.io/en/latest/)
- [Vercel streaming functions](https://vercel.com/docs/functions/streaming-functions)
- [TUFFUI source](https://github.com/yurigok/tuffui)
