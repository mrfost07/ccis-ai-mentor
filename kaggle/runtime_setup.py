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
