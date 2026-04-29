const ROOT_ID = 'paper-reader-connector-root'
const SUCCESS_DISMISS_MS = 1600

function runtimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message))
        return
      }
      if (!response || !response.ok) {
        reject(new Error(response && response.error ? response.error : 'Request failed'))
        return
      }
      resolve(response)
    })
  })
}

function extractArxivId(url) {
  const raw = String(url || '').trim()
  const patterns = [
    /arxiv\.org\/abs\/([^\s/?#]+)/i,
    /arxiv\.org\/pdf\/([^\s/?#]+?)(?:\.pdf)?(?:[?#]|$)/i,
    /arxiv\.org\/html\/([^\s/?#]+)/i,
    /arxiv\.org\/format\/([^\s/?#]+)/i,
  ]
  for (const pattern of patterns) {
    const match = raw.match(pattern)
    if (match) return match[1].replace(/v\d+$/i, '')
  }
  return null
}

function pageTitle() {
  const metaTitle = document.querySelector('meta[name="citation_title"]')
  if (metaTitle && metaTitle.content) return metaTitle.content.trim()
  return document.title.replace(/\s*\|\s*arXiv.*$/i, '').trim()
}

function normalizeCollectionId(value) {
  if (value === '' || value == null) return null
  const collectionId = Number.parseInt(value, 10)
  return Number.isNaN(collectionId) || collectionId <= 0 ? null : collectionId
}

function buildUi() {
  if (document.getElementById(ROOT_ID)) return null

  const root = document.createElement('div')
  root.id = ROOT_ID
  root.innerHTML = `
    <div class="prc-card">
      <button class="prc-close" type="button" aria-label="Close Paper Reader card">×</button>
      <div class="prc-body">
        <p class="prc-eyebrow">Paper Reader</p>
        <h2 class="prc-title">Save this paper</h2>
        <p class="prc-meta"></p>
        <div class="prc-field">
          <div class="prc-field-label">Collection</div>
          <select class="prc-select">
            <option value="">None</option>
          </select>
        </div>
        <div class="prc-actions">
          <button class="prc-button" type="button">Save to Paper Reader</button>
          <button class="prc-link" type="button">Open app</button>
        </div>
        <div class="prc-status is-idle">Ready to save.</div>
        <div class="prc-detail"></div>
      </div>
    </div>
  `
  document.documentElement.appendChild(root)

  return {
    root,
    meta: root.querySelector('.prc-meta'),
    collection: root.querySelector('.prc-select'),
    button: root.querySelector('.prc-button'),
    closeButton: root.querySelector('.prc-close'),
    openApp: root.querySelector('.prc-link'),
    status: root.querySelector('.prc-status'),
    detail: root.querySelector('.prc-detail'),
  }
}

function renderCollections(ui, collections, selectedCollectionId) {
  ui.collection.innerHTML = '<option value="">None</option>'
  for (const collection of collections || []) {
    const option = document.createElement('option')
    option.value = String(collection.id)
    option.textContent = collection.name
    ui.collection.appendChild(option)
  }
  ui.collection.value = selectedCollectionId == null ? '' : String(selectedCollectionId)
}

function renderState(ui, state, arxivId) {
  const phase = state && state.phase ? state.phase : 'idle'
  ui.status.textContent = state && state.message ? state.message : 'Ready to save.'
  ui.status.className = `prc-status is-${phase}`

  const details = []
  if (arxivId) details.push(`arXiv:${arxivId}`)
  if (state && state.jobId) details.push(`job #${state.jobId}`)
  if (state && state.result && state.result.title) details.push(state.result.title)
  ui.detail.textContent = details.join(' · ')

  ui.button.disabled = phase === 'saving'
  ui.button.textContent = phase === 'saving' ? 'Saving...' : 'Save to Paper Reader'

  return phase
}

async function saveCurrentPage(ui, arxivId, scheduleDismissIfDone) {
  scheduleDismissIfDone(renderState(ui, { phase: 'saving', message: 'Submitting paper to Paper Reader...' }, arxivId))
  try {
    const response = await runtimeMessage({
      type: 'savePage',
      url: window.location.href,
      collectionId: normalizeCollectionId(ui.collection.value),
    })
    scheduleDismissIfDone(renderState(ui, response.state || {}, arxivId))
  } catch (error) {
    scheduleDismissIfDone(renderState(ui, { phase: 'error', message: error.message }, arxivId))
  }
}

async function init() {
  const arxivId = extractArxivId(window.location.href)
  if (!arxivId) return

  try {
    const savedResponse = await runtimeMessage({ type: 'checkSavedPaper', arxivId })
    if (savedResponse.saved) return
  } catch (_error) {
    // If the local backend is unavailable, keep the save card visible.
  }

  const ui = buildUi()
  if (!ui) return
  let syncTimer = null
  let dismissTimer = null
  let closeOnOutsideClick = true
  let suspendOutsideCloseUntil = 0

  const suspendOutsideClose = (durationMs = 600) => {
    suspendOutsideCloseUntil = Math.max(suspendOutsideCloseUntil, Date.now() + durationMs)
  }

  const stop = () => {
    if (syncTimer != null) {
      window.clearInterval(syncTimer)
      syncTimer = null
    }
    if (dismissTimer != null) {
      window.clearTimeout(dismissTimer)
      dismissTimer = null
    }
    document.removeEventListener('keydown', handleKeyDown, true)
    document.removeEventListener('pointerdown', handlePointerDown, true)
  }

  const scheduleDismissIfDone = (phase) => {
    if (phase !== 'done') {
      if (dismissTimer != null) {
        window.clearTimeout(dismissTimer)
        dismissTimer = null
      }
      return
    }
    if (dismissTimer != null) return
    dismissTimer = window.setTimeout(() => {
      ui.root.remove()
      stop()
    }, SUCCESS_DISMISS_MS)
  }

  const handleKeyDown = (event) => {
    if (event.defaultPrevented) return
    if (event.key.toLowerCase() !== 's' || !event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    if (!ui.button.disabled) {
      void saveCurrentPage(ui, arxivId, scheduleDismissIfDone)
    }
  }

  const handlePointerDown = (event) => {
    if (!closeOnOutsideClick) return
    if (Date.now() < suspendOutsideCloseUntil) return
    if (event.target && ui.root.contains(event.target)) return
    ui.root.remove()
    stop()
  }

  ui.meta.textContent = `${arxivId} · ${pageTitle()}`

  try {
    const collectionResponse = await runtimeMessage({ type: 'getCollections' })
    renderCollections(ui, collectionResponse.collections || [], collectionResponse.collectionId)
  } catch (_error) {
    renderCollections(ui, [], null)
  }

  ui.collection.addEventListener('change', () => {
    suspendOutsideClose()
    const collectionId = normalizeCollectionId(ui.collection.value)
    runtimeMessage({ type: 'setCollectionId', collectionId }).catch((error) => {
      scheduleDismissIfDone(renderState(ui, { phase: 'error', message: error.message }, arxivId))
    })
  })

  ui.collection.addEventListener('pointerdown', () => {
    suspendOutsideClose()
  })

  ui.collection.addEventListener('click', () => {
    suspendOutsideClose()
  })

  ui.collection.addEventListener('focus', () => {
    suspendOutsideClose(1500)
  })

  ui.collection.addEventListener('blur', () => {
    window.setTimeout(() => suspendOutsideClose(), 0)
  })

  ui.openApp.addEventListener('click', () => {
    runtimeMessage({ type: 'openApp' }).catch((error) => {
      scheduleDismissIfDone(renderState(ui, { phase: 'error', message: error.message }, arxivId))
    })
  })

  ui.closeButton.addEventListener('click', () => {
    ui.root.remove()
    stop()
  })

  ui.button.addEventListener('click', () => {
    void saveCurrentPage(ui, arxivId, scheduleDismissIfDone)
  })

  const sync = async () => {
    try {
      const response = await runtimeMessage({ type: 'getState' })
      const state = response.state || {}
      closeOnOutsideClick = response.closeOnOutsideClick !== false
      if (state.arxivId && state.arxivId !== arxivId) {
        scheduleDismissIfDone(renderState(ui, { phase: 'idle', message: 'Ready to save.' }, arxivId))
        return
      }
      scheduleDismissIfDone(renderState(ui, state, arxivId))
    } catch (_error) {
      // Ignore periodic sync failures and keep the last visible state.
    }
  }

  await sync()
  syncTimer = window.setInterval(sync, 1500)
  document.addEventListener('keydown', handleKeyDown, true)
  document.addEventListener('pointerdown', handlePointerDown, true)
}

init().catch(() => {})
