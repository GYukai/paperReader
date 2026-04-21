import { useCallback, useEffect, useRef, useState } from 'react'
import useStore from '../../store'
import MarkdownPreview from '../MarkdownPreview'
import { handleMarkdownListEditing, handleMarkdownShortcut } from '../../utils/markdownEditing'
import useTextHistory from '../../hooks/useTextHistory'

const AUTOSAVE_DELAY_MS = 1000
const SAVED_BADGE_MS = 1500

function draftStorageKey(paperId) {
  return `paper_reader:notes_draft:${paperId}`
}

function loadDraft(paperId) {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(paperId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return typeof parsed?.value === 'string' ? parsed.value : null
  } catch {
    return null
  }
}

function storeDraft(paperId, value) {
  try {
    window.localStorage.setItem(draftStorageKey(paperId), JSON.stringify({
      value,
      updatedAt: Date.now(),
    }))
  } catch {
    // Ignore draft persistence failures.
  }
}

function clearDraft(paperId) {
  try {
    window.localStorage.removeItem(draftStorageKey(paperId))
  } catch {
    // Ignore draft persistence failures.
  }
}

export default function NotesModal({ paper }) {
  const { closeNotesModal, updatePaper, showToast } = useStore()
  const [saveState, setSaveState] = useState('idle')
  const editorRef = useRef(null)
  const paperIdRef = useRef(paper.id)
  const lastSavedRef = useRef(paper.notes || '')
  const latestDraftRef = useRef(paper.notes || '')
  const saveChainRef = useRef(Promise.resolve(true))
  const savedStateTimerRef = useRef(null)
  const {
    value: notesVal,
    setValue: setNotesVal,
    resetValue: resetNotesVal,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useTextHistory(paper.notes || '')

  useEffect(() => {
    const savedValue = paper.notes || ''
    const restoredDraft = loadDraft(paper.id)
    const initialValue = restoredDraft ?? savedValue
    paperIdRef.current = paper.id
    lastSavedRef.current = savedValue
    latestDraftRef.current = initialValue
    saveChainRef.current = Promise.resolve(true)
    window.clearTimeout(savedStateTimerRef.current)
    setSaveState(restoredDraft != null && restoredDraft !== savedValue ? 'recovered' : 'idle')
    resetNotesVal(initialValue)
  }, [paper.id, resetNotesVal])

  useEffect(() => {
    editorRef.current?.focus()
  }, [paper.id])

  useEffect(() => {
    latestDraftRef.current = notesVal
    if (notesVal === lastSavedRef.current) {
      clearDraft(paper.id)
      if (saveState === 'recovered') setSaveState('idle')
      return
    }
    storeDraft(paper.id, notesVal)
  }, [paper.id, notesVal, saveState])

  const queueSave = useCallback((forcedValue = null) => {
    const currentPaperId = paper.id
    const nextValue = forcedValue ?? latestDraftRef.current
    if (nextValue === lastSavedRef.current) return Promise.resolve(true)

    const runSave = async () => {
      if (paperIdRef.current !== currentPaperId) return false
      const targetValue = forcedValue ?? latestDraftRef.current
      if (targetValue === lastSavedRef.current) return true

      setSaveState('saving')
      try {
        await updatePaper(currentPaperId, { notes: targetValue })
        if (paperIdRef.current !== currentPaperId) return false

        lastSavedRef.current = targetValue
        if (latestDraftRef.current === targetValue) {
          clearDraft(currentPaperId)
          setSaveState('saved')
          window.clearTimeout(savedStateTimerRef.current)
          savedStateTimerRef.current = window.setTimeout(() => {
            if (paperIdRef.current === currentPaperId && latestDraftRef.current === lastSavedRef.current) {
              setSaveState('idle')
            }
          }, SAVED_BADGE_MS)
        }
        return true
      } catch {
        if (paperIdRef.current === currentPaperId) {
          setSaveState('error')
        }
        return false
      }
    }

    saveChainRef.current = saveChainRef.current.then(runSave, runSave)
    return saveChainRef.current
  }, [paper.id, updatePaper])

  useEffect(() => {
    if (paperIdRef.current !== paper.id) return undefined
    if (notesVal === lastSavedRef.current) return undefined

    const timer = window.setTimeout(() => {
      void queueSave()
    }, AUTOSAVE_DELAY_MS)

    return () => window.clearTimeout(timer)
  }, [paper.id, notesVal, queueSave])

  useEffect(() => () => {
    window.clearTimeout(savedStateTimerRef.current)
  }, [])

  const closeWithSave = async () => {
    if (notesVal === lastSavedRef.current) {
      closeNotesModal()
      return
    }

    const ok = await queueSave(notesVal)
    if (ok || latestDraftRef.current === lastSavedRef.current) {
      closeNotesModal()
      return
    }

    showToast('Could not save notes. Draft kept locally.', true)
  }

  const handleEditorKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) {
        if (canRedo) redo()
      } else if (canUndo) {
        undo()
      }
      return
    }

    if (handleMarkdownListEditing(e, editorRef.current, setNotesVal)) return
    if (handleMarkdownShortcut(e, editorRef.current, setNotesVal)) return
    if (e.key === 'Escape') closeWithSave()
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) closeWithSave()
  }

  const saveStatusLabel = (() => {
    if (saveState === 'saving') return 'Saving...'
    if (saveState === 'saved') return 'Autosaved'
    if (saveState === 'error') return 'Autosave failed'
    if (saveState === 'recovered') return 'Recovered draft'
    if (notesVal !== lastSavedRef.current) return 'Unsaved changes'
    return 'Saved'
  })()

  const saveStatusClass = (() => {
    if (saveState === 'error') return 'notes-save-status is-error'
    if (saveState === 'saved') return 'notes-save-status is-saved'
    if (saveState === 'saving') return 'notes-save-status is-saving'
    if (saveState === 'recovered') return 'notes-save-status is-recovered'
    return 'notes-save-status'
  })()

  return (
    <div className="notes-overlay">
      <div className="notes-overlay-box" onClick={(e) => e.stopPropagation()}>
        <div className="notes-overlay-header">
          <div>
            <div className="modal-title">Notes</div>
            <div className="modal-subtitle">{paper.title}</div>
            <div className="notes-overlay-shortcuts">
              <kbd>Tab</kbd> indent list · <kbd>Shift+Tab</kbd> outdent · <kbd>Enter</kbd> continue list · <kbd>Cmd/Ctrl+Z</kbd> undo · <kbd>Cmd/Ctrl+Shift+Z</kbd> redo · <kbd>Cmd/Ctrl+B</kbd> bold · <kbd>Cmd/Ctrl+I</kbd> italic · <kbd>Cmd/Ctrl+K</kbd> link · <kbd>Cmd/Ctrl+Shift+Q</kbd> quote · <kbd>Cmd/Ctrl+Shift+E</kbd> block equation
            </div>
          </div>
          <div className="notes-overlay-actions">
            <div className={saveStatusClass}>{saveStatusLabel}</div>
            <button className="btn-secondary" onClick={closeWithSave}>
              {saveState === 'saving' ? 'Saving…' : 'Close'}
            </button>
          </div>
        </div>
        <div className="notes-overlay-body">
          <textarea
            ref={editorRef}
            className="notes-overlay-editor"
            value={notesVal}
            onChange={(e) => setNotesVal(e.target.value)}
            onKeyDown={handleEditorKeyDown}
            placeholder="Add notes..."
            autoFocus
          />
          <div className="notes-overlay-preview markdown-body">
            {notesVal
              ? <MarkdownPreview>{notesVal}</MarkdownPreview>
              : <span style={{ color: 'var(--text3)' }}>Preview appears here...</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
