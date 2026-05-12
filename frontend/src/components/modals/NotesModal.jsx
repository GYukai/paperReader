import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import useStore from '../../store'
import MarkdownPreview from '../MarkdownPreview'
import { handleMarkdownShortcut } from '../../utils/markdownEditing'
import { clearDraft, loadDraft, storeDraft } from './notes/draftStorage'
import {
  blockIndentLevel,
  buildAnnotationPayload,
  canMergeBlocks,
  clamp,
  computeListPresentation,
  docSignature,
  getInsertionIndex,
  getStructuralBlockIds,
  getStructuralRanges,
  moveStructuralRange,
  rectsOverlap,
  topicMapFromAnnotations,
} from './notes/blockOperations'
import {
  createMarkdownEditorAdapter,
  getEditorMarkdownSelection,
  insertPlainTextAtSelection,
  renderEditableMarkdownHtml,
  serializeEditorMarkdown,
  setEditorMarkdownSelection,
  syncEditableNode,
} from './notes/inlineMarkdown'
import {
  LIST_INDENT_UNIT,
  NOTE_BLOCK_TYPES,
  blockToMarkdown,
  createBlock,
  normalizeNoteDoc,
  noteDocFromPaper,
} from '../../utils/noteBlocks'

const AUTOSAVE_DELAY_MS = 900
const SAVED_BADGE_MS = 1500
const MENU_VIEWPORT_MARGIN = 8

const BLOCK_TYPE_LABELS = {
  paragraph: 'Text',
  heading: 'Heading',
  list: 'Bulleted List',
  numbered_list: 'Numbered List',
  quote: 'Quote',
  equation: 'Equation',
  code: 'Code',
}

const LIST_BLOCK_TYPES = new Set(['list', 'numbered_list'])
const MULTILINE_BLOCK_TYPES = new Set(['code', 'equation'])


function SaveStatus({ saveState, dirty }) {
  const label = (() => {
    if (saveState === 'saving') return 'Saving...'
    if (saveState === 'saved') return 'Autosaved'
    if (saveState === 'error') return 'Autosave failed'
    if (saveState === 'recovered') return 'Recovered draft'
    if (dirty) return 'Unsaved changes'
    return 'Saved'
  })()

  const className = (() => {
    if (saveState === 'error') return 'notes-save-status is-error'
    if (saveState === 'saved') return 'notes-save-status is-saved'
    if (saveState === 'saving') return 'notes-save-status is-saving'
    if (saveState === 'recovered') return 'notes-save-status is-recovered'
    return 'notes-save-status'
  })()

  return <div className={className}>{label}</div>
}

function EditableBlock({
  block,
  isEditing,
  focusRequest,
  listNumber,
  onActivate,
  onBeginEdit,
  onBlur,
  onChange,
  onContextMenu,
  onKeyDown,
}) {
  const editorRef = useRef(null)
  const compositionRef = useRef(false)
  const blurTimeoutRef = useRef(null)
  const appliedFocusTokenRef = useRef(null)
  const renderedMarkdown = blockToMarkdown(block)
  const isListBlock = LIST_BLOCK_TYPES.has(block.type)
  const listMarker = block.type === 'numbered_list' ? `${listNumber ?? 1}.` : '•'
  const listStyle = { '--list-indent-level': blockIndentLevel(block) }

  const flushEditorChange = useCallback((shouldFormat = true) => {
    const node = editorRef.current
    if (!node) return
    const selection = getEditorMarkdownSelection(node)
    const nextText = serializeEditorMarkdown(node)
    onChange(block.id, nextText)
    if (!shouldFormat) {
      node.dataset.markdown = nextText
      node.dataset.blockType = block.type
      return
    }
    syncEditableNode(node, { ...block, text: nextText }, selection)
  }, [block, onChange])

  useEffect(() => () => {
    window.clearTimeout(blurTimeoutRef.current)
  }, [])

  useLayoutEffect(() => {
    if (!isEditing) return
    const node = editorRef.current
    if (!node) return
    const expectedHtml = renderEditableMarkdownHtml(block)
    if (
      node.dataset.markdown === String(block.text ?? '')
      && node.dataset.blockType === block.type
      && (document.activeElement === node || node.innerHTML === expectedHtml)
    ) return
    syncEditableNode(node, block)
  }, [block, isEditing])

  useLayoutEffect(() => {
    if (!isEditing || focusRequest?.id !== block.id) return
    if (appliedFocusTokenRef.current === focusRequest.token) return
    const node = editorRef.current
    if (!node) return
    appliedFocusTokenRef.current = focusRequest.token
    syncEditableNode(node, block)
    node.focus()
    const fallbackCaret = String(block.text ?? '').length
    const requestedCaret = focusRequest.caret
    const numericCaret = Number(requestedCaret)
    const caret = requestedCaret === 'start'
      ? 0
      : requestedCaret === 'end'
        ? fallbackCaret
        : Number.isFinite(numericCaret)
          ? clamp(numericCaret, 0, fallbackCaret)
          : fallbackCaret
    setEditorMarkdownSelection(node, caret, caret)
  }, [block, focusRequest, isEditing])

  const editor = (
    <div
      key={`edit-${block.id}-${block.type}`}
      ref={editorRef}
      className={`notion-block-input notion-wysiwyg-editor markdown-body type-${block.type}${MULTILINE_BLOCK_TYPES.has(block.type) ? ' is-multiline' : ''}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={MULTILINE_BLOCK_TYPES.has(block.type)}
      data-placeholder="Type here"
      spellCheck
      onBlur={(event) => {
        const selection = getEditorMarkdownSelection(event.currentTarget)
        flushEditorChange(false)
        window.clearTimeout(blurTimeoutRef.current)
        blurTimeoutRef.current = window.setTimeout(() => {
          onBlur(block.id, {
            caret: selection.end,
            leftDocument: !document.hasFocus(),
          })
        }, 0)
      }}
      onCompositionStart={() => {
        compositionRef.current = true
      }}
      onCompositionEnd={() => {
        compositionRef.current = false
        flushEditorChange(true)
      }}
      onContextMenu={(event) => onContextMenu(event, block.id)}
      onInput={() => flushEditorChange(!compositionRef.current)}
      onKeyDown={(event) => onKeyDown(event, block)}
      onPaste={(event) => {
        const text = event.clipboardData?.getData('text/plain')
        if (text == null) return
        event.preventDefault()
        insertPlainTextAtSelection(event.currentTarget, text)
        flushEditorChange(true)
      }}
    />
  )

  if (isEditing) {
    if (isListBlock) {
      return (
        <div key={`edit-list-${block.id}-${block.type}`} className="notion-list-shell is-editing" style={listStyle}>
          <span className="notion-list-marker" aria-hidden="true">{listMarker}</span>
          {editor}
        </div>
      )
    }

    return editor
  }

  if (isListBlock) {
    return (
      <div
        key={`view-list-${block.id}-${block.type}`}
        className={`notion-list-shell${renderedMarkdown ? '' : ' is-empty'}`}
        style={listStyle}
        onClick={(event) => onActivate(event, block.id)}
        onDoubleClick={(event) => onBeginEdit(event, block.id)}
        onContextMenu={(event) => onContextMenu(event, block.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          onBeginEdit(event, block.id)
        }}
      >
        <span className="notion-list-marker" aria-hidden="true">{listMarker}</span>
        <div className="notion-list-content markdown-body">
          {block.text.trim() ? <MarkdownPreview>{block.text.trim()}</MarkdownPreview> : null}
        </div>
      </div>
    )
  }

  return (
    <div
      key={`view-${block.id}-${block.type}`}
      className={`notion-block-render markdown-body type-${block.type}${renderedMarkdown ? '' : ' is-empty'}`}
      onClick={(event) => onActivate(event, block.id)}
      onDoubleClick={(event) => onBeginEdit(event, block.id)}
      onContextMenu={(event) => onContextMenu(event, block.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        onBeginEdit(event, block.id)
      }}
    >
      {renderedMarkdown ? <MarkdownPreview>{renderedMarkdown}</MarkdownPreview> : null}
    </div>
  )
}

export default function NotesModal({ paper }) {
  const {
    closeNotesModal,
    updatePaper,
    showToast,
    activeCollectionId,
    collections,
    surveyTopics,
    loadNoteTopicAnnotations,
    replaceNoteTopicAnnotations,
  } = useStore()
  const [blocks, setBlocks] = useState([])
  const [saveState, setSaveState] = useState('idle')
  const [topicIdsByBlock, setTopicIdsByBlock] = useState({})
  const [annotationState, setAnnotationState] = useState('idle')
  const [contextMenu, setContextMenu] = useState(null)
  const [editingBlockId, setEditingBlockId] = useState(null)
  const [focusRequest, setFocusRequest] = useState(null)
  const [selectedBlockIds, setSelectedBlockIds] = useState([])
  const [selectionBox, setSelectionBox] = useState(null)
  const [insertionIndicator, setInsertionIndicator] = useState(null)
  const paperIdRef = useRef(paper.id)
  const latestBlocksRef = useRef([])
  const lastSavedSignatureRef = useRef('')
  const saveChainRef = useRef(Promise.resolve(true))
  const annotationChainRef = useRef(Promise.resolve(true))
  const savedStateTimerRef = useRef(null)
  const noteBodyRef = useRef(null)
  const contextMenuRef = useRef(null)
  const blockNodesRef = useRef({})
  const editingBlockIdRef = useRef(null)
  const pendingEditorRefocusRef = useRef(null)
  const marqueeRef = useRef({ active: false, moved: false, originX: 0, originY: 0, suppressClick: false })

  const activeCollection = collections.find((collection) => collection.id === activeCollectionId) ?? null
  const paperInActiveCollection = activeCollectionId != null && paper.collections?.some((collection) => collection.id === activeCollectionId)
  const topicsById = useMemo(() => Object.fromEntries(surveyTopics.map((topic) => [topic.id, topic])), [surveyTopics])
  const listPresentation = useMemo(() => computeListPresentation(blocks), [blocks])
  const dirty = docSignature(blocks) !== lastSavedSignatureRef.current
  const contextBlock = blocks.find((block) => block.id === contextMenu?.blockId) ?? null
  const contextTargetIds = contextMenu?.targetIds?.length ? contextMenu.targetIds : (contextBlock ? [contextBlock.id] : [])
  const contextTargetRanges = useMemo(() => getStructuralRanges(blocks, contextTargetIds), [blocks, contextTargetIds])
  const canMoveContextUp = contextTargetRanges.length === 1
    ? Boolean(findPreviousMoveRange(blocks, contextTargetRanges[0]))
    : !contextTargetIds.includes(blocks[0]?.id)
  const canMoveContextDown = contextTargetRanges.length === 1
    ? Boolean(findNextMoveRange(blocks, contextTargetRanges[0]))
    : !contextTargetIds.includes(blocks[blocks.length - 1]?.id)
  const noteStatusText = [
    activeCollection ? `Survey scope: ${activeCollection.name}` : '',
    paperInActiveCollection && surveyTopics.length > 0 ? '⌥1–⌥9 quick topics' : '',
    annotationState === 'saving' ? 'saving topics...' : '',
    annotationState === 'loading' ? 'loading topics...' : '',
  ].filter(Boolean).join(' · ')
  const shortcutTargetIds = selectedBlockIds.length
    ? selectedBlockIds
    : (editingBlockId ? [editingBlockId] : [])

  const requestFocus = useCallback((blockId, caret = 'end') => {
    if (!blockId) return
    editingBlockIdRef.current = blockId
    setEditingBlockId(blockId)
    setFocusRequest({
      id: blockId,
      caret,
      token: `${blockId}:${Date.now()}:${Math.random()}`,
    })
  }, [])

  useEffect(() => {
    editingBlockIdRef.current = editingBlockId
  }, [editingBlockId])

  useEffect(() => {
    const restoreEditorFocus = () => {
      const pending = pendingEditorRefocusRef.current
      if (!pending) return
      pendingEditorRefocusRef.current = null
      if (editingBlockIdRef.current !== pending.blockId) return
      if (!latestBlocksRef.current.some((block) => block.id === pending.blockId)) return
      requestFocus(pending.blockId, pending.caret)
    }

    window.addEventListener('focus', restoreEditorFocus)
    return () => window.removeEventListener('focus', restoreEditorFocus)
  }, [requestFocus])

  const handleEditorBlur = useCallback((blockId, details = {}) => {
    if (details.leftDocument) {
      if (editingBlockIdRef.current === blockId) {
        pendingEditorRefocusRef.current = {
          blockId,
          caret: Number.isFinite(details.caret) ? details.caret : 'end',
        }
      }
      return
    }

    pendingEditorRefocusRef.current = null
    if (editingBlockIdRef.current === blockId) {
      editingBlockIdRef.current = null
      setEditingBlockId(null)
    }
  }, [])

  const registerBlockNode = useCallback((blockId, node) => {
    if (node) blockNodesRef.current[blockId] = node
    else delete blockNodesRef.current[blockId]
  }, [])

  useEffect(() => {
    const savedDoc = noteDocFromPaper(paper)
    const restoredDraft = loadDraft(paper.id)
    const initialDoc = normalizeNoteDoc(restoredDraft ?? savedDoc, paper.notes || '')
    const initialBlocks = initialDoc.blocks.length ? initialDoc.blocks : [createBlock('paragraph', '', 0)]
    const shouldFocusInitialBlock = initialBlocks.length === 1 && !initialBlocks[0]?.text?.trim()
    paperIdRef.current = paper.id
    latestBlocksRef.current = initialBlocks
    lastSavedSignatureRef.current = docSignature(savedDoc.blocks)
    saveChainRef.current = Promise.resolve(true)
    annotationChainRef.current = Promise.resolve(true)
    blockNodesRef.current = {}
    editingBlockIdRef.current = shouldFocusInitialBlock ? initialBlocks[0]?.id ?? null : null
    pendingEditorRefocusRef.current = null
    window.clearTimeout(savedStateTimerRef.current)
    setSaveState(restoredDraft != null && docSignature(restoredDraft.blocks) !== docSignature(savedDoc.blocks) ? 'recovered' : 'idle')
    setBlocks(initialBlocks)
    setEditingBlockId(shouldFocusInitialBlock ? initialBlocks[0]?.id ?? null : null)
    setFocusRequest(shouldFocusInitialBlock ? {
      id: initialBlocks[0]?.id,
      caret: 'end',
      token: `${initialBlocks[0]?.id}:${Date.now()}`,
    } : null)
    setSelectedBlockIds([])
    setTopicIdsByBlock({})
    setContextMenu(null)
    setSelectionBox(null)
    setInsertionIndicator(null)
  }, [paper.id])

  useEffect(() => {
    let cancelled = false
    async function loadAnnotations() {
      if (!paperInActiveCollection) {
        setTopicIdsByBlock({})
        return
      }
      setAnnotationState('loading')
      try {
        const annotations = await loadNoteTopicAnnotations(paper.id, activeCollectionId)
        if (!cancelled) {
          setTopicIdsByBlock(topicMapFromAnnotations(annotations))
          setAnnotationState('idle')
        }
      } catch (error) {
        if (!cancelled) {
          setTopicIdsByBlock({})
          setAnnotationState('error')
          showToast(error.message, true)
        }
      }
    }
    loadAnnotations()
    return () => { cancelled = true }
  }, [paper.id, activeCollectionId, paperInActiveCollection, loadNoteTopicAnnotations, showToast])

  useEffect(() => {
    latestBlocksRef.current = blocks
    const signature = docSignature(blocks)
    if (signature === lastSavedSignatureRef.current) {
      clearDraft(paper.id)
      if (saveState === 'recovered') setSaveState('idle')
      return
    }
    storeDraft(paper.id, { version: 1, blocks })
  }, [paper.id, blocks, saveState])

  useEffect(() => {
    if (!contextMenu) return undefined
    const close = () => setContextMenu(null)
    const closeOnScroll = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return
      close()
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return
    const rect = contextMenuRef.current.getBoundingClientRect()
    const maxLeft = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - rect.width - MENU_VIEWPORT_MARGIN)
    const maxTop = Math.max(MENU_VIEWPORT_MARGIN, window.innerHeight - rect.height - MENU_VIEWPORT_MARGIN)
    const nextX = clamp(contextMenu.x, MENU_VIEWPORT_MARGIN, maxLeft)
    const nextY = clamp(contextMenu.y, MENU_VIEWPORT_MARGIN, maxTop)
    if (nextX === contextMenu.x && nextY === contextMenu.y) return
    setContextMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : prev))
  }, [contextMenu, surveyTopics.length])

  const updateMarqueeSelection = useCallback((clientX, clientY) => {
    const body = noteBodyRef.current
    if (!body) return
    const bodyRect = body.getBoundingClientRect()
    const originX = clamp(marqueeRef.current.originX, bodyRect.left, bodyRect.right)
    const originY = clamp(marqueeRef.current.originY, bodyRect.top, bodyRect.bottom)
    const currentX = clamp(clientX, bodyRect.left, bodyRect.right)
    const currentY = clamp(clientY, bodyRect.top, bodyRect.bottom)
    const left = Math.min(originX, currentX)
    const top = Math.min(originY, currentY)
    const right = Math.max(originX, currentX)
    const bottom = Math.max(originY, currentY)
    const selectionRect = { left, top, right, bottom }

    setSelectionBox({
      left: left - bodyRect.left + body.scrollLeft,
      top: top - bodyRect.top + body.scrollTop,
      width: right - left,
      height: bottom - top,
    })
    setInsertionIndicator(null)

    const nextSelectedIds = blocks
      .filter((block) => {
        const node = blockNodesRef.current[block.id]
        if (!node) return false
        return rectsOverlap(node.getBoundingClientRect(), selectionRect)
      })
      .map((block) => block.id)

    setSelectedBlockIds(nextSelectedIds)
  }, [blocks])

  useEffect(() => {
    const handleMouseMove = (event) => {
      const marquee = marqueeRef.current
      if (!marquee.active) return
      const distance = Math.hypot(event.clientX - marquee.originX, event.clientY - marquee.originY)
      if (distance > 4) marquee.moved = true
      if (marquee.moved) updateMarqueeSelection(event.clientX, event.clientY)
    }

    const stopMarquee = (event) => {
      const marquee = marqueeRef.current
      if (!marquee.active) return
      if (marquee.moved && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
        updateMarqueeSelection(event.clientX, event.clientY)
      }
      marqueeRef.current = {
        active: false,
        moved: false,
        originX: 0,
        originY: 0,
        suppressClick: marquee.moved,
      }
      setSelectionBox(null)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', stopMarquee)
    window.addEventListener('blur', stopMarquee)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', stopMarquee)
      window.removeEventListener('blur', stopMarquee)
    }
  }, [updateMarqueeSelection])

  const queueSave = useCallback((forcedBlocks = null) => {
    const currentPaperId = paper.id
    const nextBlocks = forcedBlocks ?? latestBlocksRef.current
    const nextDoc = { version: 1, blocks: nextBlocks }
    const nextSignature = docSignature(nextBlocks)
    if (nextSignature === lastSavedSignatureRef.current) return Promise.resolve(true)

    const runSave = async () => {
      if (paperIdRef.current !== currentPaperId) return false
      const targetBlocks = forcedBlocks ?? latestBlocksRef.current
      const targetSignature = docSignature(targetBlocks)
      if (targetSignature === lastSavedSignatureRef.current) return true

      setSaveState('saving')
      try {
        await updatePaper(currentPaperId, { note_doc: { version: 1, blocks: targetBlocks } })
        if (paperIdRef.current !== currentPaperId) return false
        lastSavedSignatureRef.current = targetSignature
        if (docSignature(latestBlocksRef.current) === targetSignature) {
          clearDraft(currentPaperId)
          setSaveState('saved')
          window.clearTimeout(savedStateTimerRef.current)
          savedStateTimerRef.current = window.setTimeout(() => {
            if (paperIdRef.current === currentPaperId && docSignature(latestBlocksRef.current) === lastSavedSignatureRef.current) {
              setSaveState('idle')
            }
          }, SAVED_BADGE_MS)
        }
        return true
      } catch {
        if (paperIdRef.current === currentPaperId) setSaveState('error')
        storeDraft(currentPaperId, nextDoc)
        return false
      }
    }

    saveChainRef.current = saveChainRef.current.then(runSave, runSave)
    return saveChainRef.current
  }, [paper.id, updatePaper])

  useEffect(() => {
    if (paperIdRef.current !== paper.id) return undefined
    if (docSignature(blocks) === lastSavedSignatureRef.current) return undefined
    const timer = window.setTimeout(() => {
      void queueSave()
    }, AUTOSAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [paper.id, blocks, queueSave])

  useEffect(() => () => {
    window.clearTimeout(savedStateTimerRef.current)
  }, [])

  const saveAnnotations = useCallback((nextMap, nextBlocks = latestBlocksRef.current) => {
    if (!paperInActiveCollection) return Promise.resolve([])
    const payload = buildAnnotationPayload(nextMap, nextBlocks)
    const runSave = async () => {
      setAnnotationState('saving')
      try {
        const annotations = await replaceNoteTopicAnnotations(paper.id, activeCollectionId, payload)
        if (paperIdRef.current === paper.id) {
          setTopicIdsByBlock(topicMapFromAnnotations(annotations))
          setAnnotationState('idle')
        }
        return annotations
      } catch (error) {
        setAnnotationState('error')
        showToast(error.message, true)
        return []
      }
    }
    annotationChainRef.current = annotationChainRef.current.then(runSave, runSave)
    return annotationChainRef.current
  }, [activeCollectionId, paper.id, paperInActiveCollection, replaceNoteTopicAnnotations, showToast])

  const updateBlock = (blockId, patch) => {
    setBlocks((prev) => prev.map((block) => (block.id === blockId ? { ...block, ...patch } : block)))
  }

  const applyAutoBlockType = (block, nextText) => {
    if (!block || block.type !== 'paragraph') {
      return {
        type: block?.type ?? 'paragraph',
        text: nextText,
        indent: LIST_BLOCK_TYPES.has(block?.type) ? blockIndentLevel(block) : 0,
      }
    }

    const bulletedMatch = nextText.match(/^(\s*)[-*+]\s$/)
    if (bulletedMatch) {
      return {
        type: 'list',
        text: '',
        indent: Math.floor((bulletedMatch[1]?.length ?? 0) / LIST_INDENT_UNIT),
      }
    }
    const numberedMatch = nextText.match(/^(\s*)\d+\.\s$/)
    if (numberedMatch) {
      return {
        type: 'numbered_list',
        text: '',
        indent: Math.floor((numberedMatch[1]?.length ?? 0) / LIST_INDENT_UNIT),
      }
    }
    return { type: block.type, text: nextText, indent: 0 }
  }

  const handleBlockChange = (blockId, nextText) => {
    const block = blocks.find((item) => item.id === blockId)
    if (!block) return
    const nextPatch = applyAutoBlockType(block, nextText)
    updateBlock(blockId, nextPatch)
    if (nextPatch.type !== block.type) requestFocus(blockId, nextPatch.text ? 'end' : 0)
  }

  const updateBlockWithSelection = (blockId, text, editor, selectionStart, selectionEnd = selectionStart) => {
    const block = blocks.find((item) => item.id === blockId)
    const nextPatch = applyAutoBlockType(block, text)
    updateBlock(blockId, nextPatch)
    if (!editor || nextPatch.type !== block?.type) {
      requestFocus(blockId, nextPatch.text ? selectionEnd : 0)
      return
    }
    requestAnimationFrame(() => {
      editor.focus()
      const nextCaretStart = nextPatch.text ? selectionStart : 0
      const nextCaretEnd = nextPatch.text ? selectionEnd : 0
      editor.setSelectionRange(nextCaretStart, nextCaretEnd)
    })
  }

  const blockRangeIds = (startId, endId) => {
    const start = blocks.findIndex((block) => block.id === startId)
    const end = blocks.findIndex((block) => block.id === endId)
    if (start < 0 || end < 0) return endId ? [endId] : []
    const from = Math.min(start, end)
    const to = Math.max(start, end)
    return blocks.slice(from, to + 1).map((block) => block.id)
  }

  const beginMarqueeSelection = (event) => {
    if (event.button !== 0) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (target.closest('.notion-block')) return
    if (target.closest('.notion-context-menu')) return
    if (target.closest('.notion-topic-legend')) return
    event.preventDefault()
    document.getSelection?.()?.removeAllRanges()
    marqueeRef.current = {
      active: true,
      moved: false,
      originX: event.clientX,
      originY: event.clientY,
      suppressClick: false,
    }
    setContextMenu(null)
    setEditingBlockId(null)
    setFocusRequest(null)
    setSelectedBlockIds([])
    setSelectionBox(null)
    setInsertionIndicator(null)
  }

  const activateBlock = (event, blockId) => {
    event.stopPropagation()
    setContextMenu(null)
    if (event.shiftKey && selectedBlockIds.length > 0) {
      setSelectedBlockIds(blockRangeIds(selectedBlockIds[0], blockId))
      setEditingBlockId(null)
      setFocusRequest(null)
      return
    }
    if (event.metaKey || event.ctrlKey) {
      setSelectedBlockIds((prev) => (
        prev.includes(blockId)
          ? prev.filter((id) => id !== blockId)
          : [...prev, blockId]
      ))
      setEditingBlockId(null)
      setFocusRequest(null)
      return
    }
    setSelectedBlockIds([blockId])
    requestFocus(blockId, 'end')
  }

  const beginEditBlock = (event, blockId) => {
    event.stopPropagation()
    setContextMenu(null)
    setSelectedBlockIds([blockId])
    requestFocus(blockId, 'end')
  }

  const insertBlock = (blockIds, placement = 'after', type = 'paragraph', text = '', options = {}) => {
    const anchorIndex = getInsertionIndex(blocks, blockIds, placement)
    const nextBlock = createBlock(type, text, anchorIndex, options)
    const next = [...blocks]
    next.splice(anchorIndex, 0, nextBlock)
    setBlocks(next)
    setSelectedBlockIds([nextBlock.id])
    requestFocus(nextBlock.id, text ? 'end' : 0)
  }

  const getBlankAreaInsertTarget = (clientY) => {
    const body = noteBodyRef.current
    const page = body?.querySelector('.notion-page')
    if (!body || !page) return null
    const bodyRect = body.getBoundingClientRect()
    const pageRect = page.getBoundingClientRect()
    const pageStyle = window.getComputedStyle(page)
    const pagePaddingLeft = Number.parseFloat(pageStyle.paddingLeft) || 0
    const pagePaddingRight = Number.parseFloat(pageStyle.paddingRight) || 0
    const pagePaddingTop = Number.parseFloat(pageStyle.paddingTop) || 0
    const indicatorLeft = pageRect.left - bodyRect.left + body.scrollLeft + pagePaddingLeft
    const indicatorWidth = Math.max(120, pageRect.width - pagePaddingLeft - pagePaddingRight)
    const positionedBlocks = blocks
      .map((block) => {
        const node = blockNodesRef.current[block.id]
        if (!node) return null
        const rect = node.getBoundingClientRect()
        return {
          id: block.id,
          rect,
        }
      })
      .filter(Boolean)

    if (!positionedBlocks.length) {
      return {
        blockIds: [],
        placement: 'after',
        line: {
          left: indicatorLeft,
          top: pageRect.top - bodyRect.top + body.scrollTop + pagePaddingTop,
          width: indicatorWidth,
        },
      }
    }

    const target = positionedBlocks[positionedBlocks.length - 1]
    if (clientY < target.rect.bottom) return null

    return {
      blockIds: [target.id],
      placement: 'after',
      line: {
        left: indicatorLeft,
        top: target.rect.bottom - bodyRect.top + body.scrollTop,
        width: indicatorWidth,
      },
    }
  }

  const shouldUseBlankAreaInsert = (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return false
    if (target.closest('.notion-block')) return false
    if (target.closest('.notion-context-menu')) return false
    if (target.closest('.notion-topic-legend')) return false
    if (target.closest('.notion-scope-note')) return false
    return true
  }

  const updateBlankAreaIndicator = (event) => {
    if (marqueeRef.current.active || marqueeRef.current.suppressClick) return
    if (!shouldUseBlankAreaInsert(event)) {
      setInsertionIndicator(null)
      return
    }
    const target = getBlankAreaInsertTarget(event.clientY)
    setInsertionIndicator(target?.line ?? null)
  }

  const hideBlankAreaIndicator = () => {
    if (!marqueeRef.current.active) setInsertionIndicator(null)
  }

  const insertBlockFromBlankArea = (event) => {
    if (marqueeRef.current.suppressClick) {
      marqueeRef.current.suppressClick = false
      return
    }
    if (!shouldUseBlankAreaInsert(event)) return

    const target = getBlankAreaInsertTarget(event.clientY)
    if (!target) return
    setInsertionIndicator(null)
    insertBlock(target.blockIds, target.placement)
  }

  const removeBlocks = (blockIds, options = {}) => {
    const structuralIds = options.expandStructure === false
      ? (Array.isArray(blockIds) ? blockIds : [blockIds])
      : getStructuralBlockIds(blocks, blockIds)
    const idSet = new Set(structuralIds)
    const removedIndexes = blocks.map((block, index) => (idSet.has(block.id) ? index : -1)).filter((index) => index >= 0)
    const remaining = blocks.filter((block) => !idSet.has(block.id))
    const nextBlocks = remaining.length ? remaining : [createBlock('paragraph', '', 0)]
    const focusPrevious = options.focus === 'previous'
    const shouldFocusFallback = remaining.length === 0
    let nextFocusId = null
    if (focusPrevious || shouldFocusFallback) {
      const anchorIndex = removedIndexes.length ? Math.min(...removedIndexes) : 0
      const focusIndex = focusPrevious ? Math.max(0, Math.min(anchorIndex - 1, nextBlocks.length - 1)) : 0
      nextFocusId = nextBlocks[focusIndex]?.id ?? null
    }
    setBlocks(nextBlocks)
    if (nextFocusId) {
      setSelectedBlockIds([nextFocusId])
      requestFocus(nextFocusId, 'end')
    } else {
      setSelectedBlockIds([])
      setEditingBlockId(null)
      setFocusRequest(null)
    }
    setTopicIdsByBlock((prev) => {
      const next = { ...prev }
      for (const blockId of idSet) delete next[blockId]
      void saveAnnotations(next, nextBlocks)
      return next
    })
  }

  const mergeBlockIntoPrevious = (block) => {
    const blockIndex = blocks.findIndex((item) => item.id === block.id)
    if (blockIndex <= 0) return false

    const previousBlock = blocks[blockIndex - 1]
    const previousText = previousBlock.text || ''
    const currentText = block.text || ''
    const separator = previousBlock.type === 'quote' && block.type === 'quote' && previousText ? '\n' : ''
    const nextBlocks = [...blocks]
    nextBlocks[blockIndex - 1] = {
      ...previousBlock,
      text: `${previousText}${separator}${currentText}`,
    }
    nextBlocks.splice(blockIndex, 1)

    setBlocks(nextBlocks)
    setSelectedBlockIds([previousBlock.id])
    requestFocus(previousBlock.id, previousText.length + separator.length)
    setTopicIdsByBlock((prev) => {
      const next = { ...prev }
      const mergedTopicIds = Array.from(new Set([
        ...(next[previousBlock.id] ?? []),
        ...(next[block.id] ?? []),
      ]))
      if (mergedTopicIds.length) next[previousBlock.id] = mergedTopicIds
      delete next[block.id]
      void saveAnnotations(next, nextBlocks)
      return next
    })
    return true
  }

  useEffect(() => {
    const handleSelectedBlocksDelete = (event) => {
      if (editingBlockId != null) return
      if (selectedBlockIds.length < 1) return
      if (event.key !== 'Backspace' && event.key !== 'Delete') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      removeBlocks(selectedBlockIds, { focus: 'previous' })
    }

    window.addEventListener('keydown', handleSelectedBlocksDelete)
    return () => window.removeEventListener('keydown', handleSelectedBlocksDelete)
  }, [editingBlockId, removeBlocks, selectedBlockIds])

  const moveBlocks = (blockIds, direction) => {
    const structuralRanges = getStructuralRanges(blocks, blockIds)
    const selectedIds = Array.isArray(blockIds) ? blockIds : [blockIds]
    const next = structuralRanges.length === 1
      ? moveStructuralRange(blocks, structuralRanges[0], direction)
      : (() => {
        const idSet = new Set(getStructuralBlockIds(blocks, blockIds))
        const reordered = [...blocks]
        if (direction < 0) {
          for (let index = 1; index < reordered.length; index += 1) {
            if (idSet.has(reordered[index].id) && !idSet.has(reordered[index - 1].id)) {
              const tmp = reordered[index - 1]
              reordered[index - 1] = reordered[index]
              reordered[index] = tmp
            }
          }
        } else {
          for (let index = reordered.length - 2; index >= 0; index -= 1) {
            if (idSet.has(reordered[index].id) && !idSet.has(reordered[index + 1].id)) {
              const tmp = reordered[index + 1]
              reordered[index + 1] = reordered[index]
              reordered[index] = tmp
            }
          }
        }
        return reordered
      })()
    setBlocks(next)
    setSelectedBlockIds(selectedIds.filter((id) => next.some((block) => block.id === id)))
    setEditingBlockId(null)
    setFocusRequest(null)
  }

  const applyTypeToBlocks = (blockIds, type) => {
    const idSet = new Set(Array.isArray(blockIds) ? blockIds : [blockIds])
    setBlocks((prev) => prev.map((block) => {
      if (!idSet.has(block.id)) return block
      return {
        ...block,
        type,
        indent: LIST_BLOCK_TYPES.has(type) ? blockIndentLevel(block) : 0,
      }
    }))
  }

  const toggleTopicForBlocks = (blockIds, topicId) => {
    if (!paperInActiveCollection) return
    const ids = Array.isArray(blockIds) ? blockIds : [blockIds]
    setTopicIdsByBlock((prev) => {
      const allHaveTopic = ids.length > 0 && ids.every((blockId) => prev[blockId]?.includes(topicId))
      const next = { ...prev }
      for (const blockId of ids) {
        const current = new Set(next[blockId] ?? [])
        if (allHaveTopic) current.delete(topicId)
        else current.add(topicId)
        if (current.size) next[blockId] = Array.from(current)
        else delete next[blockId]
      }
      void saveAnnotations(next)
      return next
    })
  }

  const applyTopicShortcut = useCallback((digit) => {
    if (!paperInActiveCollection) {
      showToast('Select a collection before assigning survey topics.', true)
      return
    }
    const index = Number.parseInt(digit, 10) - 1
    const topic = surveyTopics[index]
    if (!topic) {
      showToast(`No survey topic in slot ${digit}.`, true)
      return
    }
    const targetIds = selectedBlockIds.length
      ? selectedBlockIds
      : (editingBlockId ? [editingBlockId] : [])
    if (!targetIds.length) {
      showToast('Select one or more note blocks first.', true)
      return
    }
    const allHaveTopic = targetIds.every((blockId) => topicIdsByBlock[blockId]?.includes(topic.id))
    toggleTopicForBlocks(targetIds, topic.id)
    setContextMenu(null)
    showToast(
      allHaveTopic
        ? `Removed topic "${topic.name}" from ${targetIds.length} block${targetIds.length === 1 ? '' : 's'}.`
        : `Assigned topic "${topic.name}" to ${targetIds.length} block${targetIds.length === 1 ? '' : 's'}.`
    )
  }, [editingBlockId, paperInActiveCollection, selectedBlockIds, showToast, surveyTopics, toggleTopicForBlocks, topicIdsByBlock])

  useEffect(() => {
    const handleTopicShortcut = (event) => {
      if (event.defaultPrevented || event.isComposing) return
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
      const match = event.code.match(/^Digit([1-9])$/)
      if (!match) return
      event.preventDefault()
      event.stopPropagation()
      applyTopicShortcut(match[1])
    }
    window.addEventListener('keydown', handleTopicShortcut, true)
    return () => window.removeEventListener('keydown', handleTopicShortcut, true)
  }, [applyTopicShortcut])

  const closeWithSave = async () => {
    const ok = await queueSave(blocks)
    await annotationChainRef.current
    if (ok || docSignature(latestBlocksRef.current) === lastSavedSignatureRef.current) {
      closeNotesModal()
      return
    }
    showToast('Could not save notes. Draft kept locally.', true)
  }

  useEffect(() => {
    const handleOverlayKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return
      if (event.key !== 'Escape' || contextMenu) return
      event.preventDefault()
      event.stopPropagation()
      void closeWithSave()
    }
    window.addEventListener('keydown', handleOverlayKeyDown, true)
    return () => window.removeEventListener('keydown', handleOverlayKeyDown, true)
  }, [closeWithSave, contextMenu])

  const openBlockMenuAt = (blockId, targetIds, x, y) => {
    setSelectedBlockIds(targetIds)
    setContextMenu({ x, y, blockId, targetIds })
  }

  const openBlockMenu = (event, blockId) => {
    event.preventDefault()
    event.stopPropagation()
    const targetIds = selectedBlockIds.includes(blockId) ? selectedBlockIds : [blockId]
    openBlockMenuAt(blockId, targetIds, event.clientX, event.clientY)
  }

  const openBlockMenuFromControl = (event, blockId) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const targetIds = selectedBlockIds.includes(blockId) ? selectedBlockIds : [blockId]
    openBlockMenuAt(blockId, targetIds, rect.left, rect.bottom + 6)
  }

  const runContextAction = (action) => {
    setContextMenu(null)
    action()
  }

  const exitListBlock = (blockId) => {
    updateBlock(blockId, { type: 'paragraph', indent: 0 })
    setSelectedBlockIds([blockId])
    requestFocus(blockId, 0)
  }

  const handleBlockBackspace = (event, block, editor) => {
    if (event.key !== 'Backspace') return false
    if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return false

    const value = block.text || ''
    const start = editor.selectionStart ?? value.length
    const end = editor.selectionEnd ?? start
    if (start !== end) return false

    if (LIST_BLOCK_TYPES.has(block.type) && start === 0 && !value.trim()) {
      event.preventDefault()
      if (blockIndentLevel(block) > 0) {
        updateBlock(block.id, { indent: blockIndentLevel(block) - 1 })
        requestFocus(block.id, 0)
      } else {
        exitListBlock(block.id)
      }
      return true
    }

    if (LIST_BLOCK_TYPES.has(block.type)) {
      const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      const beforeCaret = value.slice(lineStart, start)
      if (beforeCaret && !beforeCaret.trim()) {
        event.preventDefault()
        const removeCount = Math.min(LIST_INDENT_UNIT, beforeCaret.length)
        const nextText = `${value.slice(0, start - removeCount)}${value.slice(start)}`
        updateBlockWithSelection(block.id, nextText, editor, start - removeCount)
        return true
      }
    }

    if (start !== 0) return false

    const blockIndex = blocks.findIndex((item) => item.id === block.id)
    if (blockIndex < 0) return false

    if (blockIndex === 0) {
      if (!value && blocks.length > 1) {
        event.preventDefault()
        removeBlocks([block.id], { focus: 'previous' })
        return true
      }
      if (LIST_BLOCK_TYPES.has(block.type)) {
        event.preventDefault()
        if (blockIndentLevel(block) > 0) updateBlock(block.id, { indent: blockIndentLevel(block) - 1 })
        else exitListBlock(block.id)
        return true
      }
      if (block.type !== 'paragraph') {
        event.preventDefault()
        applyTypeToBlocks([block.id], 'paragraph')
        setSelectedBlockIds([block.id])
        requestFocus(block.id, 0)
        return true
      }
      if (!value && blocks.length === 1) {
        event.preventDefault()
        return true
      }
      return false
    }

    if (!value) {
      event.preventDefault()
      removeBlocks([block.id], { focus: 'previous' })
      return true
    }

    const previousBlock = blocks[blockIndex - 1]
    if (
      block.type === 'heading'
      || (block.type === 'quote' && !canMergeBlocks(previousBlock, block))
    ) {
      event.preventDefault()
      applyTypeToBlocks([block.id], 'paragraph')
      setSelectedBlockIds([block.id])
      requestFocus(block.id, 0)
      return true
    }

    if (!canMergeBlocks(previousBlock, block)) return false

    event.preventDefault()
    return mergeBlockIntoPrevious(block)
  }

  const handleBlockKeyDown = (event, block) => {
    const editor = createMarkdownEditorAdapter(event.currentTarget, block.text)
    if (handleMarkdownShortcut(
      event,
      editor,
      (text) => {
        editor.value = text
        updateBlock(block.id, { text })
      },
    )) {
      return
    }

    if (LIST_BLOCK_TYPES.has(block.type) && event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      const blockIndex = blocks.findIndex((item) => item.id === block.id)
      const subtreeEnd = blockIndex >= 0 ? getListSubtreeEndIndex(blocks, blockIndex) : blockIndex
      const delta = event.shiftKey ? -1 : 1
      setBlocks((prev) => prev.map((item, index) => {
        if (index < blockIndex || index > subtreeEnd || !LIST_BLOCK_TYPES.has(item.type)) return item
        return {
          ...item,
          indent: Math.max(0, blockIndentLevel(item) + delta),
        }
      }))
      requestFocus(block.id, editor.selectionStart ?? (block.text || '').length)
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      closeWithSave()
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      insertBlock([block.id], 'after')
      return
    }
    if (handleBlockBackspace(event, block, editor)) return
    if (event.key !== 'Enter' || event.shiftKey || event.altKey) return

    if (block.type === 'code' || block.type === 'equation') return

    const value = block.text || ''
    const start = editor.selectionStart ?? value.length
    const end = editor.selectionEnd ?? start

    if (LIST_BLOCK_TYPES.has(block.type)) {
      event.preventDefault()

      const before = value.slice(0, start)
      const after = value.slice(end)
      const blockIndex = blocks.findIndex((item) => item.id === block.id)
      const insertIndex = blockIndex >= 0 ? getListSubtreeEndIndex(blocks, blockIndex) + 1 : blockIndex + 1
      const nextBlock = createBlock(block.type, after, insertIndex, { indent: blockIndentLevel(block) })
      setBlocks((prev) => {
        const index = prev.findIndex((item) => item.id === block.id)
        if (index < 0) return prev
        const nextInsertIndex = getListSubtreeEndIndex(prev, index) + 1
        const next = [...prev]
        next[index] = { ...next[index], text: before }
        next.splice(nextInsertIndex, 0, nextBlock)
        return next
      })
      setSelectedBlockIds([nextBlock.id])
      requestFocus(nextBlock.id, 0)
      return
    }

    event.preventDefault()
    const before = value.slice(0, start)
    const after = value.slice(end)
    const blockIndex = blocks.findIndex((item) => item.id === block.id)
    const nextType = block.type === 'heading' ? 'paragraph' : block.type
    const nextBlock = createBlock(nextType, after, blockIndex + 1)

    setBlocks((prev) => {
      const index = prev.findIndex((item) => item.id === block.id)
      if (index < 0) return prev
      const next = [...prev]
      next[index] = { ...next[index], text: before }
      next.splice(index + 1, 0, nextBlock)
      return next
    })
    setSelectedBlockIds([nextBlock.id])
    requestFocus(nextBlock.id, 0)
  }

  return (
    <div className="notes-overlay">
      <div className="notes-overlay-box notion-notes-box" onClick={(event) => event.stopPropagation()}>
        <div className="notes-overlay-header">
          <div>
            <div className="modal-title">Notes</div>
            <div className="modal-subtitle">{paper.title}</div>
            {noteStatusText && <div className="notes-overlay-shortcuts">{noteStatusText}</div>}
          </div>
          <div className="notes-overlay-actions">
            <SaveStatus saveState={saveState} dirty={dirty} />
            <button className="btn-secondary" onClick={closeWithSave}>
              {saveState === 'saving' ? 'Saving...' : 'Close'}
            </button>
          </div>
        </div>

        <div
          ref={noteBodyRef}
          className="notion-note-body"
          onMouseDown={beginMarqueeSelection}
          onMouseMove={updateBlankAreaIndicator}
          onMouseLeave={hideBlankAreaIndicator}
          onClick={insertBlockFromBlankArea}
        >
          {selectionBox && (selectionBox.width > 0 || selectionBox.height > 0) && (
            <div
              className="notion-selection-marquee"
              style={{
                left: selectionBox.left,
                top: selectionBox.top,
                width: selectionBox.width,
                height: selectionBox.height,
              }}
            />
          )}
          {insertionIndicator && (
            <div
              className="notion-insertion-indicator"
              style={{
                left: insertionIndicator.left,
                top: insertionIndicator.top,
                width: insertionIndicator.width,
              }}
            />
          )}

          <div className="notion-note-layout">
            {paperInActiveCollection && surveyTopics.length > 0 && (
              <aside className="notion-topic-legend" aria-label="Survey topic shortcuts">
                <div className="notion-topic-legend-title">Topics</div>
                <div className="notion-topic-legend-hint">⌥1–⌥9 assigns the selected block</div>
                <div className="notion-topic-legend-list">
                  {surveyTopics.map((topic, index) => {
                    const shortcut = index < 9 ? String(index + 1) : '·'
                    const allActive = shortcutTargetIds.length > 0 && shortcutTargetIds.every((blockId) => topicIdsByBlock[blockId]?.includes(topic.id))
                    const partialActive = !allActive && shortcutTargetIds.some((blockId) => topicIdsByBlock[blockId]?.includes(topic.id))
                    return (
                      <div
                        key={topic.id}
                        className={`notion-topic-legend-item${allActive ? ' is-active' : ''}${partialActive ? ' is-partial' : ''}`}
                      >
                        <span className="notion-topic-legend-key">{shortcut}</span>
                        <span className="context-topic-dot notion-topic-legend-dot" style={{ background: topic.color }} />
                        <span className="notion-topic-legend-name">{topic.name}</span>
                      </div>
                    )
                  })}
                </div>
              </aside>
            )}

            <div className="notion-page">
              {activeCollectionId != null && !paperInActiveCollection && (
                <div className="notion-scope-note">This paper is not in the active collection.</div>
              )}
              {paperInActiveCollection && surveyTopics.length === 0 && (
                <div className="notion-scope-note">Create a survey topic in the toolbar to annotate blocks.</div>
              )}

              {blocks.map((block) => {
                const topicIds = topicIdsByBlock[block.id] ?? []
                const selected = selectedBlockIds.includes(block.id)
                const isEditing = editingBlockId === block.id
                const isListBlock = LIST_BLOCK_TYPES.has(block.type)
                const listMeta = listPresentation[block.id] ?? { indent: 0, number: null }
                return (
                  <div
                    key={block.id}
                    ref={(node) => registerBlockNode(block.id, node)}
                    className={`notion-block type-${block.type}${isListBlock ? ' is-list-item' : ''}${topicIds.length ? ' has-topics' : ''}${selected ? ' is-selected' : ''}${isEditing ? ' is-editing' : ''}`}
                    style={isListBlock ? { '--list-indent-level': listMeta.indent } : undefined}
                    onContextMenu={(event) => openBlockMenu(event, block.id)}
                  >
                    <div className="notion-block-controls">
                      <button
                        className="notion-block-control"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          insertBlock([block.id], 'after')
                        }}
                        title="Add block below"
                      >
                        +
                      </button>
                      <button
                        className="notion-block-control is-handle"
                        type="button"
                        onClick={(event) => openBlockMenuFromControl(event, block.id)}
                        title="Block actions"
                      >
                        ⋮⋮
                      </button>
                    </div>

                    {topicIds.length > 0 && (
                      <div className="notion-topic-bars" aria-hidden="true">
                        {topicIds.map((topicId) => {
                          const topic = topicsById[topicId]
                          if (!topic) return null
                          return <span key={topic.id} style={{ background: topic.color }} />
                        })}
                      </div>
                    )}

                    <div className="notion-block-main">
                      <EditableBlock
                        block={block}
                        isEditing={isEditing}
                        focusRequest={focusRequest}
                        listNumber={listMeta.number}
                        onActivate={activateBlock}
                        onBeginEdit={beginEditBlock}
                        onBlur={handleEditorBlur}
                        onChange={handleBlockChange}
                        onContextMenu={openBlockMenu}
                        onKeyDown={handleBlockKeyDown}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {contextMenu && contextBlock && (
          <div
            ref={contextMenuRef}
            className="notion-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="context-menu-title">Turn Into</div>
            {contextTargetIds.length > 1 && (
              <div className="context-menu-title selected-count">{contextTargetIds.length} blocks selected</div>
            )}
            {NOTE_BLOCK_TYPES.map((type) => (
              <button
                key={type}
                className={contextBlock.type === type ? 'active' : ''}
                onClick={() => runContextAction(() => applyTypeToBlocks(contextTargetIds, type))}
              >
                <span className="context-menu-check">{contextBlock.type === type ? '✓' : ''}</span>
                <span>{BLOCK_TYPE_LABELS[type] ?? type}</span>
              </button>
            ))}
            <div className="context-menu-separator" />
            <button onClick={() => runContextAction(() => insertBlock(contextTargetIds, 'after'))}>
              <span className="context-menu-check" />
              <span>Add block below</span>
            </button>
            <button disabled={!canMoveContextUp} onClick={() => runContextAction(() => moveBlocks(contextTargetIds, -1))}>
              <span className="context-menu-check" />
              <span>Move up</span>
            </button>
            <button disabled={!canMoveContextDown} onClick={() => runContextAction(() => moveBlocks(contextTargetIds, 1))}>
              <span className="context-menu-check" />
              <span>Move down</span>
            </button>
            <button className="danger" onClick={() => runContextAction(() => removeBlocks(contextTargetIds))}>
              <span className="context-menu-check" />
              <span>{contextTargetIds.length > 1 ? 'Delete blocks' : 'Delete block'}</span>
            </button>

            {paperInActiveCollection && surveyTopics.length > 0 && (
              <>
                <div className="context-menu-separator" />
                <div className="context-menu-title">Survey Topics</div>
                {surveyTopics.map((topic, index) => {
                  const active = contextTargetIds.length > 0 && contextTargetIds.every((blockId) => topicIdsByBlock[blockId]?.includes(topic.id))
                  const shortcut = index < 9 ? `⌥${index + 1}` : ''
                  return (
                    <button
                      key={topic.id}
                      title={shortcut ? `${shortcut} · ${topic.name}` : topic.name}
                      onClick={() => runContextAction(() => toggleTopicForBlocks(contextTargetIds, topic.id))}
                    >
                      <span className="context-menu-check">{active ? '✓' : ''}</span>
                      <span className="context-topic-dot" style={{ background: topic.color }} />
                      <span>{topic.name}</span>
                      {shortcut && <span className="context-menu-shortcut">{shortcut}</span>}
                    </button>
                  )
                })}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
