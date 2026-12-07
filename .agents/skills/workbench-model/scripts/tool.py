"""Run a packaged forge or character tool in the caller's project directory."""
import os
from pathlib import Path
import subprocess
import sys

runtime = Path(__file__).resolve().parents[1] / "runtime"
roots = {"forge": runtime / "forge", "character": runtime / "plugins/character/tools"}
if len(sys.argv) < 3 or sys.argv[1] not in roots:
    sys.exit("Usage: python tool.py {forge|character} relative/tool.py [arguments...]")
root = roots[sys.argv[1]]
tool = (root / sys.argv[2]).resolve()
if not tool.is_relative_to(root) or tool.suffix != ".py" or not tool.is_file():
    sys.exit(f"Unknown packaged tool: {sys.argv[2]}")
env = dict(os.environ, IMG2_HOME=str(runtime), PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1")
sys.exit(subprocess.call([sys.executable, str(tool), *sys.argv[3:]], env=env))
