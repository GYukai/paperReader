import katex from 'katex'

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function isEscapedMarkdown(text, index) {
  let slashCount = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashCount += 1
  return slashCount % 2 === 1
}

export function findMarkdownToken(text, token, start) {
  let index = text.indexOf(token, start)
  while (index >= 0) {
    if (!isEscapedMarkdown(text, index)) return index
    index = text.indexOf(token, index + token.length)
  }
  return -1
}

export function sanitizeMarkdownHref(value) {
  const href = String(value || '').trim()
  if (!href) return ''
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) return href
  if (/^(https?:|mailto:|doi:|arxiv:)/i.test(href)) return href
  return ''
}

export function renderInlineMathHtml(formula) {
  const source = `$${formula}$`
  try {
    return `<span class="notion-inline-math" data-markdown-source="${escapeHtml(source)}" contenteditable="false">${katex.renderToString(formula, {
      displayMode: false,
      throwOnError: false,
      strict: 'ignore',
    })}</span>`
  } catch {
    return `<span class="notion-inline-math is-error" data-markdown-source="${escapeHtml(source)}" contenteditable="false">${escapeHtml(source)}</span>`
  }
}

export function renderInlineMarkdownHtml(value) {
  const text = String(value ?? '')
  let html = ''
  let index = 0

  while (index < text.length) {
    if (text[index] === '\n') {
      html += '<br>'
      index += 1
      continue
    }

    const twoCharToken = text.slice(index, index + 2)
    if (twoCharToken === '**' || twoCharToken === '__' || twoCharToken === '~~') {
      const closeIndex = findMarkdownToken(text, twoCharToken, index + 2)
      if (closeIndex > index + 2) {
        const tag = twoCharToken === '~~' ? 'del' : 'strong'
        html += `<${tag}>${renderInlineMarkdownHtml(text.slice(index + 2, closeIndex))}</${tag}>`
        index = closeIndex + 2
        continue
      }
    }

    if (text[index] === '`') {
      const closeIndex = findMarkdownToken(text, '`', index + 1)
      if (closeIndex > index + 1) {
        html += `<code>${escapeHtml(text.slice(index + 1, closeIndex))}</code>`
        index = closeIndex + 1
        continue
      }
    }

    if (text[index] === '$' && text[index + 1] !== '$') {
      const closeIndex = findMarkdownToken(text, '$', index + 1)
      if (closeIndex > index + 1) {
        const formula = text.slice(index + 1, closeIndex)
        if (formula && !formula.includes('\n')) {
          html += renderInlineMathHtml(formula)
          index = closeIndex + 1
          continue
        }
      }
    }

    if (text[index] === '[') {
      const labelEnd = findMarkdownToken(text, ']', index + 1)
      if (labelEnd > index + 1 && text[labelEnd + 1] === '(') {
        const hrefEnd = findMarkdownToken(text, ')', labelEnd + 2)
        if (hrefEnd > labelEnd + 2) {
          const href = sanitizeMarkdownHref(text.slice(labelEnd + 2, hrefEnd))
          const label = renderInlineMarkdownHtml(text.slice(index + 1, labelEnd))
          if (href) {
            html += `<a href="${escapeHtml(href)}" data-markdown-href="${escapeHtml(href)}">${label}</a>`
            index = hrefEnd + 1
            continue
          }
        }
      }
    }

    if ((text[index] === '*' || text[index] === '_') && text[index + 1] !== text[index]) {
      const token = text[index]
      const closeIndex = findMarkdownToken(text, token, index + 1)
      if (closeIndex > index + 1) {
        html += `<em>${renderInlineMarkdownHtml(text.slice(index + 1, closeIndex))}</em>`
        index = closeIndex + 1
        continue
      }
    }

    html += escapeHtml(text[index])
    index += 1
  }

  return html
}

export function usesPlainEditableText(type) {
  return type === 'code' || type === 'equation'
}

export function renderEditableMarkdownHtml(block) {
  const text = String(block?.text ?? '')
  if (usesPlainEditableText(block?.type)) return escapeHtml(text).replace(/\n/g, '<br>')
  return renderInlineMarkdownHtml(text)
}

export function markdownWrapperForElement(element) {
  const tagName = element.tagName
  if (tagName === 'STRONG' || tagName === 'B') return ['**', '**']
  if (tagName === 'EM' || tagName === 'I') return ['*', '*']
  if (tagName === 'DEL' || tagName === 'S' || tagName === 'STRIKE') return ['~~', '~~']
  if (tagName === 'CODE') return ['`', '`']
  if (tagName === 'A') {
    const href = sanitizeMarkdownHref(element.getAttribute('data-markdown-href') || element.getAttribute('href') || '')
    return href ? ['[', `](${href})`] : ['', '']
  }
  return ['', '']
}

export function markdownTextValue(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ')
}

export function serializeNodeToMarkdown(node) {
  if (node.nodeType === Node.TEXT_NODE) return markdownTextValue(node.nodeValue)
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const element = node
  if (element.dataset?.markdownSource) return markdownTextValue(element.dataset.markdownSource)
  if (element.tagName === 'BR') return '\n'

  const [open, close] = markdownWrapperForElement(element)
  const content = Array.from(element.childNodes).map(serializeNodeToMarkdown).join('')
  return `${open}${content}${close}`
}

export function serializeEditorMarkdown(node) {
  return Array.from(node.childNodes)
    .map((child, index, children) => {
      const value = serializeNodeToMarkdown(child)
      const needsBreak = child.nodeType === Node.ELEMENT_NODE
        && ['DIV', 'P'].includes(child.tagName)
        && index < children.length - 1
        && !value.endsWith('\n')
      return needsBreak ? `${value}\n` : value
    })
    .join('')
    .replace(/\u200b/g, '')
    .replace(/\n$/, '')
}

export function markdownLengthOfNode(node) {
  return serializeNodeToMarkdown(node).length
}

export function markdownOffsetForPoint(root, targetNode, targetOffset) {
  let offset = 0
  let found = false

  const walk = (node) => {
    if (found) return

    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += Math.max(0, Math.min(targetOffset, markdownTextValue(node.nodeValue).length))
        found = true
        return
      }

      if (node.nodeType === Node.ELEMENT_NODE) {
        const [open] = node === root ? ['', ''] : markdownWrapperForElement(node)
        offset += open.length
        const children = Array.from(node.childNodes).slice(0, targetOffset)
        for (const child of children) offset += markdownLengthOfNode(child)
        found = true
      }
      return
    }

    if (node.nodeType === Node.TEXT_NODE) {
      offset += markdownTextValue(node.nodeValue).length
      return
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return
    if (node.tagName === 'BR') {
      offset += 1
      return
    }

    const [open, close] = node === root ? ['', ''] : markdownWrapperForElement(node)
    offset += open.length
    for (const child of node.childNodes) {
      walk(child)
      if (found) return
    }
    offset += close.length
  }

  walk(root)
  return offset
}

export function getEditorMarkdownSelection(node) {
  const selection = window.getSelection?.()
  if (!selection || selection.rangeCount === 0) {
    const length = serializeEditorMarkdown(node).length
    return { start: length, end: length }
  }

  const range = selection.getRangeAt(0)
  if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) {
    const length = serializeEditorMarkdown(node).length
    return { start: length, end: length }
  }

  const start = markdownOffsetForPoint(node, range.startContainer, range.startOffset)
  const end = markdownOffsetForPoint(node, range.endContainer, range.endOffset)
  return { start: Math.min(start, end), end: Math.max(start, end) }
}

export function childIndex(node) {
  if (!node.parentNode) return 0
  return Array.from(node.parentNode.childNodes).indexOf(node)
}

export function firstEditablePosition(node) {
  if (node.nodeType === Node.TEXT_NODE) return { node, offset: 0 }
  for (const child of node.childNodes || []) {
    const position = firstEditablePosition(child)
    if (position) return position
  }
  return { node, offset: 0 }
}

export function lastEditablePosition(node) {
  if (node.nodeType === Node.TEXT_NODE) return { node, offset: markdownTextValue(node.nodeValue).length }
  const children = Array.from(node.childNodes || [])
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const position = lastEditablePosition(children[index])
    if (position) return position
  }
  return { node, offset: children.length }
}

export function domPointForMarkdownOffset(root, targetOffset) {
  let remaining = Math.max(0, targetOffset)

  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const textLength = markdownTextValue(node.nodeValue).length
      if (remaining <= textLength) return { node, offset: remaining }
      remaining -= textLength
      return null
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null
    if (node !== root && node.dataset?.markdownSource) {
      const sourceLength = markdownTextValue(node.dataset.markdownSource).length
      if (remaining <= sourceLength) {
        const offset = childIndex(node) + (remaining > 0 ? 1 : 0)
        return { node: node.parentNode, offset }
      }
      remaining -= sourceLength
      return null
    }
    if (node.tagName === 'BR') {
      if (remaining <= 1) return { node: node.parentNode, offset: childIndex(node) + 1 }
      remaining -= 1
      return null
    }

    const [open, close] = node === root ? ['', ''] : markdownWrapperForElement(node)
    if (open.length) {
      if (remaining <= open.length) return firstEditablePosition(node)
      remaining -= open.length
    }

    for (const child of node.childNodes) {
      const position = walk(child)
      if (position) return position
    }

    if (close.length) {
      if (remaining <= close.length) return lastEditablePosition(node)
      remaining -= close.length
    }

    return null
  }

  return walk(root) || lastEditablePosition(root)
}

export function setEditorMarkdownSelection(node, start, end = start) {
  const selection = window.getSelection?.()
  if (!selection) return
  const range = document.createRange()
  const startPoint = domPointForMarkdownOffset(node, start)
  const endPoint = domPointForMarkdownOffset(node, end)
  range.setStart(startPoint.node, startPoint.offset)
  range.setEnd(endPoint.node, endPoint.offset)
  selection.removeAllRanges()
  selection.addRange(range)
}

export function syncEditableNode(node, block, selection = null) {
  const markdown = String(block?.text ?? '')
  const html = renderEditableMarkdownHtml(block)
  if (node.innerHTML !== html) node.innerHTML = html
  node.dataset.markdown = markdown
  node.dataset.blockType = block?.type ?? 'paragraph'
  if (selection) setEditorMarkdownSelection(node, selection.start, selection.end)
}

export function createMarkdownEditorAdapter(node, value) {
  let currentValue = String(value ?? '')
  return {
    get value() {
      return currentValue
    },
    set value(nextValue) {
      currentValue = String(nextValue ?? '')
    },
    get selectionStart() {
      return getEditorMarkdownSelection(node).start
    },
    get selectionEnd() {
      return getEditorMarkdownSelection(node).end
    },
    focus() {
      node.focus()
    },
    setSelectionRange(start, end = start) {
      setEditorMarkdownSelection(node, start, end)
    },
  }
}

export function insertPlainTextAtSelection(node, text) {
  const selection = window.getSelection?.()
  if (!selection || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return
  range.deleteContents()
  const textNode = document.createTextNode(text)
  range.insertNode(textNode)
  range.setStartAfter(textNode)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}
