# Repository Guidelines

## Project Structure & Module Organization
`app/` contains the FastAPI backend, database models, arXiv ingestion, embeddings, and clustering logic. `frontend/src/` holds the React UI, Zustand store, hooks, and modal/components. `frontend/src-tauri/` is the Rust/Tauri desktop wrapper. `static/` is generated Vite build output served by FastAPI; edit `frontend/src/` instead of patching built assets. `doc/` contains deeper design notes. Runtime files such as `papers.db` and `.venv/` are local-only.

## Build, Test, and Development Commands
Use `make setup` to create `.venv`, install Python deps, and install frontend packages. Use `make build` to compile the frontend into `static/`. Use `python run.py` for the integrated local app on port `8765`. For split development, run `.venv/bin/python -m uvicorn app.main:app --reload --port 8765` and `cd frontend && npm run dev`; `python run.py --dev` prints the same workflow. For desktop work, run `cd frontend && npm run tauri:dev`.

## Coding Style & Naming Conventions
Match the existing style; there is no repo-enforced formatter yet. Python uses 4-space indentation, snake_case, and frequent type hints. Keep backend helpers small and colocated with their domain modules. React code uses function components, camelCase variables/actions, and PascalCase component files such as `PaperDetail.jsx` or `GraphPanel.jsx`. Rust in `src-tauri/` follows standard `rustfmt` conventions and snake_case function names.

## Testing Guidelines
There is no committed automated test suite or coverage gate today. Validate changes by running the backend and Vite app together and exercising the affected flow end to end. At minimum, verify paper listing, detail views, and any touched import, tagging, graph, or desktop behavior. If you introduce automated tests, keep backend tests under `tests/` with `test_*.py` names and colocate frontend tests near the feature they cover.

## Commit & Pull Request Guidelines
Recent commits use short imperative subjects such as `Add persistent job queue for paper tasks` and `Rework graph zoom and axis behavior`. Follow that pattern: one concise subject focused on user-visible change. PRs should include a brief summary, manual verification steps, screenshots or GIFs for UI updates, and notes on schema, API, or config changes.

## Security & Configuration Tips
Set `OPENROUTER_API_KEY` to enable embeddings, similarity, graph, and clustering features; `OPENROUTER_EMBEDDING_MODEL` is optional. Do not commit secrets, `papers.db`, or local build artifacts.
