# Paper Reader — Development Guide

# Paper Reader — 开发文档

---

## 1. Architecture Overview / 架构概览

```
paper_reader/
├── app/                    # Python backend (FastAPI + SQLite)
│   ├── main.py             # All API routes + business logic
│   ├── models.py           # SQLAlchemy ORM models
│   ├── database.py         # DB engine, session, schema migration
│   ├── arxiv_client.py     # arXiv API + Semantic Scholar citation fetch
│   ├── bibtex_parser.py    # BibTeX file parser
│   ├── embeddings.py       # OpenRouter embedding API + cosine similarity
│   └── clustering.py       # Pure-Python K-means + PCA projection
├── frontend/
│   ├── src/
│   │   ├── App.jsx         # Root component, layout, modal routing
│   │   ├── store.js        # Zustand store (all state + actions)
│   │   ├── api.js          # HTTP client for all backend endpoints
│   │   ├── constants.js    # Table column definitions
│   │   ├── style.css       # All styles (single file)
│   │   ├── hooks/
│   │   │   └── useKeyboard.js  # Global keyboard shortcut handler
│   │   └── components/
│   │       ├── CollectionsSidebar.jsx
│   │       ├── Toolbar.jsx
│   │       ├── PaperList.jsx
│   │       ├── PaperDetail.jsx
│   │       ├── BatchDetail.jsx
│   │       ├── TagOverlay.jsx
│   │       └── modals/
│   │           ├── Modal.jsx          # Base modal wrapper
│   │           ├── AddModal.jsx
│   │           ├── TagsModal.jsx
│   │           ├── ImportModal.jsx
│   │           ├── RelatedTypeModal.jsx
│   │           ├── SimilarModal.jsx
│   │           ├── GraphModal.jsx
│   │           ├── ClusterModal.jsx
│   │           ├── RefreshLogModal.jsx
│   │           ├── HelpModal.jsx
│   │           └── SettingsModal.jsx
│   ├── src-tauri/          # Tauri native wrapper (Rust)
│   │   ├── src/lib.rs      # Backend spawning + window lifecycle
│   │   └── tauri.conf.json # Window config, build settings
│   └── vite.config.js      # Dev server (port 5173), proxy to :8765
├── static/                 # Built frontend assets (vite build output)
├── papers.db               # SQLite database (created at runtime)
└── run.py                  # Launch script (uvicorn + browser open)
```

**Tech stack / 技术栈:**
- Backend: FastAPI, SQLAlchemy, SQLite, asyncio
- Frontend: React 18, Zustand, Vite
- Desktop: Tauri 2 (Rust, macOS WebKit webview)
- Embeddings: OpenRouter API (`text-embedding-3-small`)
- Citations: Semantic Scholar API
- Paper metadata: arXiv API (feedparser)

---

## 2. Data Models / 数据模型

### Paper

| Column | Type | Description / 说明 |
|--------|------|-----------|
| `id` | Integer PK | Auto-increment ID |
| `arxiv_id` | String, unique | e.g. `2301.00001` |
| `title` | String | Paper title |
| `authors` | JSON | `["Author A", "Author B"]` |
| `abstract` | Text | Full abstract text |
| `published_date` | String | `"2023-01-15"` |
| `url` | String | arXiv abstract page URL |
| `pdf_url` | String | Direct PDF link |
| `citation_count` | Integer | From Semantic Scholar |
| `citation_last_refreshed` | DateTime | Last refresh timestamp |
| `citation_refresh_error` | Text | Last error message (if any) |
| `citation_source` | Text | `"semantic_scholar"` |
| `abstract_embedding` | Text | JSON-serialized float vector |
| `embedding_model` | String | e.g. `"openai/text-embedding-3-small"` |
| `added_date` | DateTime | When added to library |
| `read` | Boolean | Read/unread status |
| `notes` | Text | User notes (Markdown) |

**Relationships / 关联:**
- `tags` — many-to-many via `paper_tags` / 多对多，通过 `paper_tags`
- `collections` — many-to-many via `paper_collections` / 多对多，通过 `paper_collections`
- `outgoing_relations` — one-to-many `PaperRelation` (this paper → other) / 一对多（本文 → 目标）
- `incoming_relations` — one-to-many `PaperRelation` (other → this paper) / 一对多（来源 → 本文）

### Tag

| Column | Type |
|--------|------|
| `id` | Integer PK |
| `name` | String, unique |
| `color` | String (hex, default `#6366f1`) |

### Collection

| Column | Type | Description |
|--------|------|-------------|
| `id` | Integer PK | |
| `name` | String | |
| `color` | String | Hex color |
| `parent_id` | Integer FK → `collections.id` | For nesting / 用于嵌套 |

### RelationType

| Column | Type |
|--------|------|
| `id` | Integer PK |
| `name` | String, unique |
| `color` | String |
| `created_at` | DateTime |

### PaperRelation

| Column | Type | Description |
|--------|------|-------------|
| `id` | Integer PK | |
| `source_paper_id` | FK → papers | Origin paper / 来源论文 |
| `target_paper_id` | FK → papers | Target paper / 目标论文 |
| `relation_type_id` | FK → relation_types | e.g. "Cites", "Extends" |
| `created_at` | DateTime | |

Relations are **bidirectional** in the UI — both source and target papers see the relation in their detail view.

关系在 UI 中是**双向**的 — 来源和目标论文都能在详情中看到该关系。

### SemanticCacheEntry

| Column | Type | Description |
|--------|------|-------------|
| `key` | String PK | Cache key (e.g. `"similar:5"`) |
| `value` | Text | JSON-serialized response |
| `expires_at` | DateTime | TTL = 120 seconds / 过期时间 120 秒 |

---

## 3. API Endpoints / 接口列表

### Papers / 论文

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/papers?q=&collection_id=&offset=&limit=` | List papers (paginated, searchable) / 列出论文 |
| `POST` | `/api/papers` `{url}` | Add from arXiv URL or ID / 通过 arXiv 链接添加 |
| `GET` | `/api/papers/{id}` | Get single paper / 获取单篇论文 |
| `PATCH` | `/api/papers/{id}` `{read?, notes?, tag_ids?, ...}` | Update paper / 更新论文 |
| `DELETE` | `/api/papers/{id}` | Delete paper / 删除论文 |

### Similar & Graph / 相似度与图谱

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/papers/{id}/similar` | Cosine-similar papers (cached) / 语义相似论文 |
| `GET` | `/api/papers/{id}/graph` | Graph layout for one paper's neighborhood / 单论文图谱 |
| `POST` | `/api/graph` `{paper_ids}` | Graph layout for arbitrary subset / 自定义子集图谱 |
| `POST` | `/api/cluster` `{paper_ids, k?}` | K-means clustering with 2D projection / K-means 聚类 |

### Relations / 论文关系

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/papers/{id}/relations` | List relations (both directions) / 列出关系（双向）|
| `POST` | `/api/papers/{id}/relations` `{relation_type_id, target_paper_id}` | Create relation / 创建关系 |
| `DELETE` | `/api/papers/{id}/relations/{rel_id}` | Delete (works from either end) / 删除（任一端均可）|

### Tags / 标签

| Method | Path |
|--------|------|
| `GET` | `/api/tags` |
| `POST` | `/api/tags` `{name, color}` |
| `PATCH` | `/api/tags/{id}` `{name?, color?}` |
| `DELETE` | `/api/tags/{id}` |

### Collections / 集合

| Method | Path |
|--------|------|
| `GET` | `/api/collections` |
| `POST` | `/api/collections` `{name, color, parent_id?}` |
| `PATCH` | `/api/collections/{id}` `{name?, color?, parent_id?}` |
| `DELETE` | `/api/collections/{id}` |
| `POST` | `/api/papers/{pid}/collections/{cid}` — add paper to collection |
| `DELETE` | `/api/papers/{pid}/collections/{cid}` — remove paper from collection |

### Relation Types / 关系类型

| Method | Path |
|--------|------|
| `GET` | `/api/relation-types` |
| `POST` | `/api/relation-types` `{name, color?}` |
| `PATCH` | `/api/relation-types/{id}` `{name?, color?}` |
| `DELETE` | `/api/relation-types/{id}` |

### Background Jobs / 后台任务

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/papers/import` (multipart `.bib` file) | Start BibTeX import job / 启动 BibTeX 导入 |
| `GET` | `/api/papers/import/{job_id}` | Poll import status / 轮询导入状态 |
| `POST` | `/api/papers/refresh-metadata` `{paper_ids?}` | Start citation+embedding refresh / 刷新引用与嵌入 |
| `GET` | `/api/papers/refresh-metadata/{job_id}` | Poll refresh status / 轮询刷新状态 |

Background jobs include automatic 429 rate-limit retry (max 2 passes, 5s cooldown).

后台任务包含自动 429 限流重试机制（最多 2 轮，间隔 5 秒）。

---

## 4. Frontend State / 前端状态

### Persisted (localStorage `pr_view`) / 持久化状态

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `viewMode` | `'list' \| 'table'` | `'list'` | Current view / 当前视图 |
| `visibleCols` | `string[]` | `[index, read, title, ...]` | Visible table columns / 可见列 |
| `columnWidths` | `{colId: number}` | Defaults per column | Column pixel widths / 列宽 |
| `sortCol` | `string` | `'added'` | Sort column / 排序列 |
| `sortDir` | `'asc' \| 'desc'` | `'desc'` | Sort direction / 排序方向 |
| `sidebarWidth` | `number` | `220` | Sidebar width in px / 侧边栏宽度 |
| `listPanelWidth` | `number` | `360` | List panel width / 列表面板宽度 |
| `savedFilters` | `Filter[]` | `[]` | Named filter presets / 保存的过滤器 |
| `tagSlots` | `{digit: tagId\|null}` | `{}` | Tag shortcut 1–9 assignment / 标签快捷键绑定 |
| `recentOpens` | `Entry[]` | `[]` | Last 20 opened PDFs/abstracts / 最近打开记录 |

### Runtime State / 运行时状态

| Field | Description |
|-------|-------------|
| `papers` | Current paper list from API / 当前论文列表 |
| `tags`, `collections`, `relationTypes` | Loaded from API on init / 初始化时从 API 加载 |
| `selectedId`, `selectedIds`, `selectionAnchorId` | Paper selection state / 选择状态 |
| `activeCollectionId` | Collection sidebar filter / 集合过滤 |
| `filterMode` | `'all' \| 'read' \| 'unread'` |
| `filterTagId` | Single tag filter / 标签过滤 |
| `query` | Search text / 搜索文本 |
| `filterYearMin`, `filterYearMax` | Year range filter / 年份范围 |
| `filterCitationMin`, `filterCitationMax` | Citation range filter / 引用范围 |
| `filterSimilarityMin` | Similarity threshold (similar view + graph) / 相似度阈值 |
| `similarView` | Similar/add-related view state / 相似论文视图状态 |
| Modal booleans | `addOpen`, `importOpen`, `helpOpen`, `settingsOpen`, `tagOverlayOpen`, etc. |
| `toastMsg` | Toast notification / 提示消息 |
| `editingNotes` | Notes editor active / 笔记编辑中 |

### Key Helper / 关键辅助函数

```js
filterPapers(papers, {
  filterMode, filterTagId, activeCollectionId,
  filterYearMin, filterYearMax,
  filterCitationMin, filterCitationMax,
  filterSimilarityMin,
})
```

Used by: PaperList, Toolbar (paper count + graph/cluster subset).

用于：论文列表、工具栏（论文计数及图谱/聚类子集）。

---

## 5. Component Layout / 组件布局

```
┌──────────────────────────────────────────────────────────────┐
│ #app (flex row)                                              │
│ ┌──────────┐ ┌─────────────────┐ ┌──────────────────────────┐│
│ │ Sidebar  │ │ Left Panel      │ │ Right Panel              ││
│ │          │ │ ┌─────────────┐ │ │                          ││
│ │Collections│ │ │ Toolbar     │ │ │ PaperDetail              ││
│ │ tree     │ │ │ (search,    │ │ │   or                     ││
│ │          │ │ │  filters,   │ │ │ BatchDetail               ││
│ │          │ │ │  actions)   │ │ │   or                     ││
│ │          │ │ └─────────────┘ │ │ Empty state              ││
│ │ Recent   │ │ ┌─────────────┐ │ │                          ││
│ │ Opens    │ │ │ PaperList   │ │ │                          ││
│ │          │ │ │ (list or    │ │ │                          ││
│ │          │ │ │  table mode)│ │ │                          ││
│ │──────────│ │ └─────────────┘ │ │                          ││
│ │⚙ Settings│ │                 │ │                          ││
│ └──────────┘ └─────────────────┘ └──────────────────────────┘│
└──────────────────────────────────────────────────────────────┘
Panels are resizable via drag handles.
面板可通过拖拽调整宽度。
```

**Modals (rendered over everything) / 模态弹窗：**
AddModal, TagsModal, ImportModal, RelatedTypeModal, GraphModal, ClusterModal, RefreshLogModal, HelpModal, SettingsModal

**Overlays / 浮层：**
TagOverlay (bottom-center, shows tag slots 1–9 with toggle state)
Toast (bottom-right, auto-dismiss 2.5s)

---

## 6. Keyboard Shortcuts / 键盘快捷键

| Key / 按键 | Action / 操作 |
|------------|------------|
| `j` / `↓` | Next paper / 下一篇 |
| `k` / `↑` | Previous paper / 上一篇 |
| `a` | Add paper / 添加论文 |
| `/` | Focus search / 聚焦搜索 |
| `t` | Open tag overlay / 打开标签浮层 |
| `t` → `1-9` | Toggle tag slot / 切换标签 |
| `r` | Toggle read/unread / 切换已读 |
| `p` | Open PDF / 打开 PDF |
| `Enter` | Open abstract page / 打开摘要页 |
| `s` | Show similar papers / 显示相似论文 |
| `g` | Graph view (paper as main node) / 图谱视图 |
| `e` | Edit notes / 编辑笔记 |
| `D` | Delete paper (confirm) / 删除论文 |
| `I` | Import .bib file / 导入 BibTeX |
| `V` | Toggle list/table view / 切换视图 |
| `?` | Help / 帮助 |
| `Esc` | Close overlay/modal / 关闭弹窗 |

**In graph view / 图谱中：** `p` opens selected node's PDF, `Enter` opens its abstract page.

---

## 7. Key Data Flows / 关键数据流

### Adding a Paper / 添加论文

```
User enters URL → extract_arxiv_id(url)
  → fetch_paper(arxiv_id) [arXiv API]
  → populate_paper_embeddings([paper]) [OpenRouter API]
  → DB commit → return paper_to_dict
```

### Similar Papers / 相似论文

```
GET /api/papers/{id}/similar
  → check semantic cache (120s TTL)
  → if miss: embed all papers → cosine similarity → sort → normalize → cache
  → return [{...paper_summary, raw_similarity, normalized_similarity}]
```

Frontend enters "similar view": replaces `papers` array, saves originals for restore.

前端进入"相似视图"：替换 `papers` 数组，保存原始数据以便恢复。

### Graph Rendering / 图谱渲染

```
Backend:
  → PCA 2D layout from embeddings → build_graph_response()
  → Returns: nodes (with coords), similarity_matrix (upper triangle), relation_links

Frontend (GraphModal):
  → plotted: nodes with screen coords + radius (by citation count)
  → selectionData: per-node similarity colors (derived from matrix, no refetch)
  → Click node → instant recolor (client-side only)
  → filteredNodeIds: dim nodes not matching year/citation/similarity filters
```

### Citation Refresh / 引用刷新

```
POST /api/papers/refresh-metadata → spawns background task
  → For each paper: fetch_citation_count from Semantic Scholar
  → 429 errors → retry_queue (max 2 passes, 5s cooldown)
  → Frontend polls GET /api/papers/refresh-metadata/{job_id} every 800ms
  → Progress bar shows processed/total
```

### Tag Shortcut Flow / 标签快捷键流程

```
Press T → overlay shows slots 1-9 with current tags (✓ if already applied)
Press digit → toggle: if paper has tag → remove, else → add
  → Multi-select: all have tag → remove from all, else → add to all missing
```

---

## 8. Tauri Desktop Integration / Tauri 桌面集成

The app runs natively via Tauri 2 (macOS WebKit webview).

应用通过 Tauri 2 以原生方式运行（macOS WebKit webview）。

**Startup sequence / 启动流程:**
1. Rust `setup()` checks if port 8765 is already open / 检查端口是否已打开
2. If not → spawns `python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8765 [--reload]`
3. Polls TCP port every 150ms, waits up to 30s / 每 150ms 轮询端口
4. Window opens pointing to `http://localhost:8765` / 窗口打开指向该地址
5. On exit → kills Python process / 退出时终止 Python 进程

**Dev mode / 开发模式:** `cd frontend && npm run tauri:dev`
- First build compiles ~370 Rust crates (~4 min); subsequent builds ~2s.
- 首次构建编译 ~370 个 Rust crate（~4 分钟），后续 ~2 秒。

---

## 9. Filtering System / 过滤系统

Filters apply across **all scopes**: main list, similar view, and graph.

过滤器在**所有场景**中生效：主列表、相似视图和图谱。

| Filter | UI Location | Scope |
|--------|-------------|-------|
| Read/Unread | Toolbar filter bar | Main list + similar |
| Tag | Toolbar tag buttons | Main list + similar |
| Year range | Toolbar "Filters" panel | All |
| Citation range | Toolbar "Filters" panel | All |
| Similarity ≥ | Toolbar "Filters" panel + graph controls slider | Similar view + graph |
| Collection | Sidebar selection | Main list (API-level filter) |
| Text search | Toolbar search input | Main list (API-level filter) |

**In graph view / 图谱中：**
- Year + citation filters **dim** non-matching nodes (opacity 15%, non-interactive)
- Similarity slider in graph controls filters by similarity to selected node
- 年份和引用过滤器使不匹配的节点**变暗**
- 图谱控制栏中的相似度滑块按与选中节点的相似度过滤

**Saved filters / 保存的过滤器** include year + citation range alongside query, mode, tag, and collection.

---

## 10. Settings / 设置

Accessed via ⚙ button at sidebar bottom. Three tabs:

通过侧边栏底部 ⚙ 按钮打开。三个标签页：

**Shortcuts / 快捷键** — assign tags to slots 1–9 for the tag overlay / 为标签浮层分配 1–9 快捷键

**Tags / 标签** — create, rename (inline edit on blur), recolor, delete tags. New tags auto-pick a visually distinct color (hue-gap algorithm). / 创建、重命名、改色、删除标签。新标签自动选择视觉上最不同的颜色。

**Relations / 关系** — create, rename, recolor, delete relation types. / 创建、重命名、改色、删除关系类型。

---

## 11. Environment Variables / 环境变量

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENROUTER_API_KEY` | For embeddings | OpenRouter API key for text embeddings / 嵌入向量 API 密钥 |
| `OPENROUTER_EMBEDDING_MODEL` | No | Override model (default: `openai/text-embedding-3-small`) |

Without `OPENROUTER_API_KEY`, similarity/graph/cluster features are disabled.

未设置 `OPENROUTER_API_KEY` 时，相似度/图谱/聚类功能不可用。

---

## 12. Running / 运行方式

**Web mode (browser) / 浏览器模式:**
```bash
python run.py                          # Starts on http://localhost:8765
```

**Dev mode (hot reload) / 开发模式:**
```bash
# Terminal 1:
python -m uvicorn app.main:app --reload --port 8765
# Terminal 2:
cd frontend && npm run dev             # Vite on http://localhost:5173
```

**Native mode (Tauri) / 原生模式:**
```bash
cd frontend && npm run tauri:dev       # Spawns backend automatically
```

**Build frontend / 构建前端:**
```bash
cd frontend && npm run build           # Output → ../static/
```
