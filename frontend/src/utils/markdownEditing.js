function updateTextarea(textarea, setValue, transform) {
  if (!textarea) return false

  const value = textarea.value
  const start = textarea.selectionStart ?? 0
  const end = textarea.selectionEnd ?? start
  const selected = value.slice(start, end)
  const next = transform({ value, start, end, selected })

  if (!next) return false

  setValue(next.value)
  requestAnimationFrame(() => {
    textarea.focus()
    textarea.setSelectionRange(next.selectionStart, next.selectionEnd)
  })
  return true
}

function toggleWrap(textarea, setValue, open, close = open, placeholder = '') {
  return updateTextarea(textarea, setValue, ({ value, start, end, selected }) => {
    const beforeSelection = value.slice(Math.max(0, start - open.length), start)
    const afterSelection = value.slice(end, end + close.length)

    if (beforeSelection === open && afterSelection === close) {
      return {
        value: value.slice(0, start - open.length) + selected + value.slice(end + close.length),
        selectionStart: start - open.length,
        selectionEnd: start - open.length + selected.length,
      }
    }

    if (selected.startsWith(open) && selected.endsWith(close) && selected.length >= open.length + close.length) {
      const inner = selected.slice(open.length, selected.length - close.length)
      return {
        value: value.slice(0, start) + inner + value.slice(end),
        selectionStart: start,
        selectionEnd: start + inner.length,
      }
    }

    const content = selected || placeholder
    const insert = `${open}${content}${close}`
    const nextStart = start + open.length
    const nextEnd = nextStart + content.length

    return {
      value: value.slice(0, start) + insert + value.slice(end),
      selectionStart: nextStart,
      selectionEnd: nextEnd,
    }
  })
}

function toggleLinePrefix(textarea, setValue, prefix) {
  return updateTextarea(textarea, setValue, ({ value, start, end }) => {
    const blockStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const nextBreak = value.indexOf('\n', end)
    const blockEnd = nextBreak === -1 ? value.length : nextBreak
    const block = value.slice(blockStart, blockEnd)
    const lines = block.split('\n')
    const nonEmptyLines = lines.filter((line) => line.length > 0)
    const shouldUnwrap = nonEmptyLines.length > 0 && nonEmptyLines.every((line) => line.startsWith(prefix))
    const nextBlock = lines.map((line) => {
      if (!line) return line
      return shouldUnwrap ? line.slice(prefix.length) : `${prefix}${line}`
    }).join('\n')
    const delta = nextBlock.length - block.length

    return {
      value: value.slice(0, blockStart) + nextBlock + value.slice(blockEnd),
      selectionStart: blockStart,
      selectionEnd: blockEnd + delta,
    }
  })
}

function insertBlock(textarea, setValue, blockPrefix, blockSuffix, placeholder) {
  return updateTextarea(textarea, setValue, ({ value, start, end, selected }) => {
    const needsLeadingBreak = start > 0 && value[start - 1] !== '\n'
    const needsTrailingBreak = end < value.length && value[end] !== '\n'
    const leading = needsLeadingBreak ? '\n' : ''
    const trailing = needsTrailingBreak ? '\n' : ''
    const content = selected || placeholder
    const insert = `${leading}${blockPrefix}${content}${blockSuffix}${trailing}`
    const selectionStart = start + leading.length + blockPrefix.length
    const selectionEnd = selectionStart + content.length

    return {
      value: value.slice(0, start) + insert + value.slice(end),
      selectionStart,
      selectionEnd,
    }
  })
}

const LIST_INDENT = '  '
const LIST_ITEM_RE = /^(\s*)-\s/

export function handleMarkdownListEditing(event, textarea, setValue) {
  if (!textarea) return false
  if (event.metaKey || event.ctrlKey || event.altKey) return false

  if (event.key === 'Tab') {
    const handled = updateTextarea(textarea, setValue, ({ value, start, end }) => {
      const blockStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
      const nextBreak = value.indexOf('\n', end)
      const blockEnd = nextBreak === -1 ? value.length : nextBreak
      const block = value.slice(blockStart, blockEnd)
      const lines = block.split('\n')
      const nonEmptyLines = lines.filter((line) => line.length > 0)

      if (!nonEmptyLines.length || !nonEmptyLines.every((line) => LIST_ITEM_RE.test(line))) return false

      const nextLines = lines.map((line) => {
        if (!line) return line
        if (!event.shiftKey) return `${LIST_INDENT}${line}`

        const match = line.match(LIST_ITEM_RE)
        if (!match) return line
        const removeCount = Math.min(LIST_INDENT.length, match[1].length)
        return `${match[1].slice(removeCount)}${line.slice(match[1].length)}`
      })
      const nextBlock = nextLines.join('\n')
      const firstDelta = nextLines[0].length - lines[0].length
      const totalDelta = nextBlock.length - block.length

      return {
        value: value.slice(0, blockStart) + nextBlock + value.slice(blockEnd),
        selectionStart: start + firstDelta,
        selectionEnd: end + totalDelta,
      }
    })

    if (handled) event.preventDefault()
    return handled
  }

  if (event.shiftKey || event.key !== 'Enter') return false

  const handled = updateTextarea(textarea, setValue, ({ value, start, end }) => {
    const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const nextBreak = value.indexOf('\n', start)
    const lineEnd = nextBreak === -1 ? value.length : nextBreak
    const line = value.slice(lineStart, lineEnd)
    const match = line.match(LIST_ITEM_RE)

    if (!match) return false

    const insert = `\n${match[1]}- `
    const caret = start + insert.length

    return {
      value: value.slice(0, start) + insert + value.slice(end),
      selectionStart: caret,
      selectionEnd: caret,
    }
  })

  if (handled) event.preventDefault()
  return handled
}

export function handleMarkdownShortcut(event, textarea, setValue) {
  const hasPrimaryModifier = event.metaKey || event.ctrlKey
  if (!hasPrimaryModifier) return false

  if (event.altKey && event.key !== 'm') return false

  const key = event.key.toLowerCase()

  switch (key) {
    case 'b':
      event.preventDefault()
      return toggleWrap(textarea, setValue, '**', '**', 'bold text')
    case 'i':
      event.preventDefault()
      return toggleWrap(textarea, setValue, '*', '*', 'italic text')
    case 'k':
      event.preventDefault()
      return toggleWrap(textarea, setValue, '[', '](https://example.com)', 'link text')
    case 'q':
      if (!event.shiftKey) return false
      event.preventDefault()
      return toggleLinePrefix(textarea, setValue, '> ')
    case 'e':
      if (!event.shiftKey) return false
      event.preventDefault()
      return insertBlock(textarea, setValue, '$$\n', '\n$$', 'E = mc^2')
    case 'm':
      if (!event.altKey) return false
      event.preventDefault()
      return toggleWrap(textarea, setValue, '$', '$', 'x^2')
    default:
      return false
  }
}
