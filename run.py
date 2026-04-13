#!/usr/bin/env python3
"""Start the Paper Reader server and open the browser.

Usage:
  python run.py           # production mode — serves built static files
  python run.py --dev     # print instructions for dev mode (Vite + FastAPI)
"""
import os
import sys
import subprocess
import threading
import time
import webbrowser

PORT = 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
VENV_PYTHON = os.path.join(ROOT, ".venv", "bin", "python")
PYTHON = VENV_PYTHON if os.path.exists(VENV_PYTHON) else sys.executable


def open_browser():
    time.sleep(1.2)
    webbrowser.open(f"http://localhost:{PORT}")


if __name__ == "__main__":
    if "--dev" in sys.argv:
        print("Dev mode:")
        print(f"  Terminal 1: {PYTHON} -m uvicorn app.main:app --reload --port {PORT}")
        print("  Terminal 2: cd frontend && npm run dev")
        print("  Open:       http://localhost:5173")
        sys.exit(0)

    threading.Thread(target=open_browser, daemon=True).start()
    subprocess.run(
        [PYTHON, "-m", "uvicorn", "app.main:app",
         "--host", "127.0.0.1", "--port", str(PORT), "--reload"],
        cwd=ROOT,
    )
