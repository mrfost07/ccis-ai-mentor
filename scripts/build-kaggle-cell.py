"""Bundle the Kaggle setup into one pasteable cell and importable notebook."""
from pathlib import Path
import ast, json
root = Path(__file__).resolve().parents[1]
source = "\n\n".join((root/"kaggle"/name).read_text(encoding="utf-8") for name in ["domain_config.py", "credentials.py", "runtime_setup.py", "api_entry.py"])
ast.parse(source)
(root/"kaggle/KAGGLE_API_CELL.py").write_text(source,encoding="utf-8")
intro = """# CCIS Mentor: Kaggle API for Vercel
1. Enable **GPU T4 x2** and **Internet**.
2. Add your saved **Q5_K_M** model variation under **Input**.
3. `PUBLIC_BASE_URL` is set to your account-assigned dev domain:
   `https://nicolas-coagulable-vocatively.ngrok-free.dev`. Keep this value saved.
   Use the **NGROK_AUTHTOKEN** from the same account that owns this dev domain.
4. In **Add-ons > Secrets**, add and enable **NGROK_AUTHTOKEN** (from ngrok)
   and **CCIS_INFERENCE_KEY** (your own random 32+ character API key).
5. Run the code cell, then copy the printed URL into Vercel's
   **INFERENCE_BASE_URL** and use the same shared key for **INFERENCE_API_KEY**.
6. Redeploy Vercel after changing its settings, open the site, and click **Reconnect**.
   Future restarts reuse the configured domain and existing key; no Vercel edit is
   needed while those settings stay the same. Keep Kaggle running during your demo.

This is a session-based demo. It does not bypass Kaggle timeouts or GPU quotas.
No model training runs here. The API key is never printed or saved in outputs.
"""
nb={"cells":[{"cell_type":"markdown","metadata":{},"id":"instructions","source":intro},
    {"cell_type":"code","metadata":{},"id":"api","source":source,"outputs":[],"execution_count":None}],
    "metadata":{"kernelspec":{"display_name":"Python 3","name":"python3","language":"python"},"language_info":{"name":"python"},
    "kaggle":{"isInternetEnabled":True,"isGpuEnabled":True,"accelerator":"gpu"}},"nbformat":4,"nbformat_minor":5}
(root/"kaggle/CCIS_Mentor_API.ipynb").write_text(json.dumps(nb,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
print("Built Kaggle API cell and notebook.")
