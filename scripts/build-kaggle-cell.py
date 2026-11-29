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
3. Open **ngrok Dashboard > Domains**. Set `PUBLIC_BASE_URL` at the top of the
   code cell to `https://` followed by your exact assigned domain, then save the notebook.
   This public domain is configuration, not a secret. Automatic URL selection is disabled.
4. In **Add-ons > Secrets**, add and enable **NGROK_AUTHTOKEN** (from ngrok)
   and **CCIS_INFERENCE_KEY** (your own random 32+ character API key).
5. Run the code cell, then copy the verified fixed URL into Vercel's
   **INFERENCE_BASE_URL** and use the same shared key for **INFERENCE_API_KEY**.
6. Redeploy Vercel after setting the URL/key once, open the site, and click **Reconnect**.
   Later notebook restarts reuse that same domain and key.

This is a session-based demo. It does not bypass Kaggle timeouts or GPU quotas.
No model training runs here. The API key is never printed or saved in outputs.
"""
nb={"cells":[{"cell_type":"markdown","metadata":{},"id":"instructions","source":intro},
    {"cell_type":"code","metadata":{},"id":"api","source":source,"outputs":[],"execution_count":None}],
    "metadata":{"kernelspec":{"display_name":"Python 3","name":"python3","language":"python"},"language_info":{"name":"python"},
    "kaggle":{"isInternetEnabled":True,"isGpuEnabled":True,"accelerator":"gpu"}},"nbformat":4,"nbformat_minor":5}
(root/"kaggle/CCIS_Mentor_API.ipynb").write_text(json.dumps(nb,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
print("Built Kaggle API cell and notebook.")
