.PHONY: setup build dev run

setup:
	python3 -m venv .venv
	.venv/bin/pip install -r requirements.txt
	cd frontend && /opt/homebrew/bin/npm install

build:
	cd frontend && /opt/homebrew/bin/npm run build

dev:
	@echo "Start FastAPI:  .venv/bin/python -m uvicorn app.main:app --reload --port 8765"
	@echo "Start Vite:     cd frontend && npm run dev"
	@echo "Open browser:   http://localhost:5173"

run: build
	python run.py
