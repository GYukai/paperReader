export const NOTE_DOC_VERSION = 1
export const NOTE_BLOCK_TYPES = ['paragraph', 'heading', 'list', 'numbered_list', 'quote', 'equation', 'code']
export const LIST_INDENT_UNIT = 2
const LIST_BLOCK_TYPES = new Set(['list', 'numbered_list'])
const RAW_TEXT_BLOCK_TYPES = new Set(['code', 'equation'])

function hashText(value) {
  let hash = 2166136261
  const text = String(value || '')
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)
  }
  return (hash >>> 0).toString(36)
}

function normalizeIndent(value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 0
  return Math.max(0, Math.floor(numeric))
}

function blockIndentString(indent = 0) {
  return ' '.repeat(normalizeIndent(indent) * LIST_INDENT_UNIT)
}

export function blockIndentLevel(block) {
  return normalizeIndent(block?.indent)
}

export function computeListPresentation(blocks) {
  const presentation = {}
  let typeByIndent = []
  let numberedCounts = []

  for (const block of blocks || []) {
    if (!LIST_BLOCK_TYPES.has(block?.type)) {
      typeByIndent = []
      numberedCounts = []
      continue
    }

    const indent = blockIndentLevel(block)
    typeByIndent = typeByIndent.slice(0, indent + 1)
    numberedCounts = numberedCounts.slice(0, indent + 1)

    if (typeByIndent[indent] !== block.type) numberedCounts[indent] = 0
    typeByIndent[indent] = block.type

    let number = null
    if (block.type === 'numbered_list') {
      numberedCounts[indent] = (numberedCounts[indent] ?? 0) + 1
      number = numberedCounts[indent]
    } else {
      numberedCounts[indent] = 0
    }

    presentation[block.id] = { indent, number }
  }

  return presentation
}

export function createBlock(type = 'paragraph', text = '', index = 0, options = {}) {
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const nextType = NOTE_BLOCK_TYPES.includes(type) ? type : 'paragraph'
  return {
    id: `b-${index + 1}-${suffix}`,
    type: nextType,
    text,
    indent: LIST_BLOCK_TYPES.has(nextType) ? normalizeIndent(options.indent) : 0,
  }
}

function legacyBlockId(text, index) {
  return `b-${index + 1}-${hashText(`${index}:${text}`).slice(0, 12)}`
}

export function markdownToNoteDoc(markdown = '') {
  const text = String(markdown || '')
  if (!text.trim()) return { version: NOTE_DOC_VERSION, blocks: [] }
  const chunks = text.split(/\n\s*\n/g).map((chunk) => chunk.replace(/^\n+|\n+$/g, '')).filter((chunk) => chunk.trim())
  const blocks = []
  let nextIndex = 0

  const pushBlock = (type, blockText, indent = 0) => {
    blocks.push({
      id: legacyBlockId(blockText, nextIndex),
      type,
      text: blockText,
      indent: LIST_BLOCK_TYPES.has(type) ? normalizeIndent(indent) : 0,
    })
    nextIndex += 1
  }

  return {
    version: NOTE_DOC_VERSION,
    blocks: (() => {
      for (const chunk of chunks) {
        let type = 'paragraph'
        let blockText = chunk
        if (chunk.startsWith('```')) {
          type = 'code'
          blockText = chunk.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')
        } else if (/^\$\$[\s\S]*\$\$$/.test(chunk)) {
          type = 'equation'
          blockText = chunk.replace(/^\$\$(?:\n)?/, '').replace(/(?:\n)?\$\$$/, '')
        } else if (/^#{1,6}\s+/.test(chunk)) {
          type = 'heading'
          blockText = chunk.replace(/^#{1,6}\s+/, '').trim()
        } else if (chunk.startsWith('>')) {
          type = 'quote'
          blockText = chunk.split('\n').map((line) => line.startsWith('>') ? line.slice(1).trimStart() : line).join('\n').trim()
        } else if (/^\s*\d+\.\s+/.test(chunk)) {
          type = 'numbered_list'
        } else if (/^(\s*[-*+]\s+|\s*\d+\.\s+)/.test(chunk)) {
          type = 'list'
        }

        if (type === 'list' || type === 'numbered_list') {
          const linePattern = type === 'numbered_list'
            ? /^(\s*)\d+\.\s+(.*)$/
            : /^(\s*)[-*+]\s+(.*)$/
          for (const line of chunk.split('\n')) {
            const match = line.match(linePattern)
            if (!match) continue
            const [, leadingSpaces, itemText] = match
            const indent = Math.floor((leadingSpaces?.length ?? 0) / LIST_INDENT_UNIT)
            pushBlock(type, itemText.trim(), indent)
          }
          continue
        }

        pushBlock(type, blockText)
      }
      return blocks
    })(),
  }
}

export function normalizeNoteDoc(noteDoc, fallbackMarkdown = '') {
  if (typeof noteDoc === 'string') {
    const trimmed = noteDoc.trim()
    if (!trimmed) return markdownToNoteDoc(fallbackMarkdown)
    try {
      return normalizeNoteDoc(JSON.parse(trimmed), fallbackMarkdown)
    } catch {
      return markdownToNoteDoc(noteDoc)
    }
  }
  if (noteDoc && Array.isArray(noteDoc.blocks)) {
    const seen = new Set()
    const blocks = noteDoc.blocks.map((block, index) => {
      const text = String(block?.text ?? '')
      const type = NOTE_BLOCK_TYPES.includes(block?.type) ? block.type : 'paragraph'
      let id = String(block?.id || '').trim() || legacyBlockId(text, index)
      if (seen.has(id)) id = legacyBlockId(`${id}:${text}`, index)
      seen.add(id)
      return {
        id,
        type,
        text,
        indent: LIST_BLOCK_TYPES.has(type) ? normalizeIndent(block?.indent) : 0,
      }
    })
    return { version: NOTE_DOC_VERSION, blocks }
  }
  return markdownToNoteDoc(fallbackMarkdown)
}

export function noteDocFromPaper(paper) {
  return normalizeNoteDoc(paper?.note_doc, paper?.notes || '')
}

export function blockToMarkdown(block) {
  const rawText = String(block?.text || '')
  if (!rawText.trim() && !RAW_TEXT_BLOCK_TYPES.has(block?.type)) return ''
  const indent = blockIndentString(block?.indent)
  switch (block?.type) {
    case 'heading':
      return `## ${rawText.trim()}`
    case 'quote':
      return rawText.trim().split('\n').map((line) => `> ${line}`).join('\n')
    case 'list':
      return `${indent}- ${rawText.trim()}`
    case 'numbered_list':
      return `${indent}1. ${rawText.trim()}`
    case 'equation':
      return `$$\n${rawText}\n$$`
    case 'code':
      return `\`\`\`\n${rawText}\n\`\`\``
    default:
      return rawText.trim()
  }
}

export function noteDocToMarkdown(noteDoc) {
  const blocks = normalizeNoteDoc(noteDoc).blocks
  const parts = []
  let previousRenderedList = false
  for (const block of blocks) {
    const markdown = blockToMarkdown(block)
    if (!markdown) continue
    const isList = LIST_BLOCK_TYPES.has(block.type)
    if (isList && previousRenderedList && parts.length > 0) {
      parts[parts.length - 1] = `${parts[parts.length - 1]}\n${markdown}`
    } else {
      parts.push(markdown)
    }
    previousRenderedList = isList
  }
  return parts.join('\n\n')
}

export function noteDocPreviewText(noteDoc, limit = 80) {
  const text = normalizeNoteDoc(noteDoc).blocks
    .map((block) => String(block.text || '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
  return text ? text.slice(0, limit) + (text.length > limit ? '...' : '') : ''
}

export function excerptForBlock(block, limit = 420) {
  const text = String(block?.text || '').replace(/\s+/g, ' ').trim()
  return text.slice(0, limit)
}
