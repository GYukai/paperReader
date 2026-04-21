import { useEffect, useRef, useState } from 'react'
import useStore from '../store'

const SLOTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

function hexToHue(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return null
  const d = max - min
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0)
    : max === g ? (b - r) / d + 2
      : (r - g) / d + 4
  return (h / 6) * 360
}

function hslToHex(h, s, l) {
  s /= 100
  l /= 100
  const a = s * Math.min(l, 1 - l)
  const f = (n) => {
    const k = (n + h / 30) % 12
    const color = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * color).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

function pickDistinctColor(existingColors) {
  const hues = existingColors.map(hexToHue).filter((h) => h != null)
  if (!hues.length) return hslToHex(210, 70, 55)
  const sorted = [...hues].sort((a, b) => a - b)
  let bestHue = 0
  let bestGap = 0
  for (let i = 0; i < sorted.length; i += 1) {
    const next = sorted[(i + 1) % sorted.length]
    const gap = (next - sorted[i] + 360) % 360
    if (gap > bestGap) {
      bestGap = gap
      bestHue = (sorted[i] + gap / 2) % 360
    }
  }
  return hslToHex(bestHue, 70, 55)
}

export default function TagOverlay() {
  const {
    tags, tagSlots, papers, selectedId, selectedIds, closeTagOverlay,
    createTag, updatePaper, batchAddTags, showToast,
  } = useStore()
  const ref = useRef(null)
  const inputRef = useRef(null)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    const onMouseDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) closeTagOverlay()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [closeTagOverlay])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const getTag = (digit) => {
    const slotTagId = (tagSlots ?? {})[digit]
    if (slotTagId != null) return tags.find((t) => t.id === slotTagId) ?? null
    const idx = Number.parseInt(digit, 10) - 1
    return tags[idx] ?? null
  }

  const selectedPaper = papers.find((p) => p.id === selectedId) ?? null

  // For multi-select: a tag is "on" if ALL selected papers have it
  const appliedTagIds = (() => {
    const hasMulti = (selectedIds?.length ?? 0) > 1
    if (hasMulti) {
      const selected = papers.filter((p) => selectedIds.includes(p.id))
      if (!selected.length) return new Set()
      return new Set(
        tags
          .filter((t) => selected.every((p) => p.tags?.some((pt) => pt.id === t.id)))
          .map((t) => t.id)
      )
    }
    const paper = papers.find((p) => p.id === selectedId)
    return new Set(paper?.tags?.map((t) => t.id) ?? [])
  })()

  const handleCreateTag = async () => {
    const trimmed = newName.trim()
    if (!trimmed || creating) return
    setCreating(true)
    try {
      const color = pickDistinctColor(tags.map((tag) => tag.color))
      const tag = await createTag(trimmed, color)

      if ((selectedIds?.length ?? 0) > 1) {
        await batchAddTags(selectedIds, [tag.id])
        showToast(`Created and added "${tag.name}" to ${selectedIds.length} papers.`)
      } else if (selectedPaper) {
        const tagIds = Array.from(new Set([...(selectedPaper.tags?.map((item) => item.id) ?? []), tag.id]))
        await updatePaper(selectedPaper.id, { tag_ids: tagIds })
        showToast(`Created and added "${tag.name}".`)
      } else {
        showToast(`Created "${tag.name}".`)
      }

      setNewName('')
    } catch (error) {
      showToast(error.message, true)
    } finally {
      setCreating(false)
      inputRef.current?.focus()
    }
  }

  return (
    <div className="tag-overlay" ref={ref}>
      <div className="tag-overlay-label">Tags</div>
      <div className="tag-overlay-slots">
        {SLOTS.map((digit) => {
          const tag = getTag(digit)
          const on = tag && appliedTagIds.has(tag.id)
          return (
            <div
              key={digit}
              className={`tag-overlay-slot${tag ? '' : ' empty'}${on ? ' on' : ''}`}
              style={on ? { borderColor: tag.color, background: tag.color + '22' } : {}}
            >
              <span className="tag-overlay-digit">{digit}</span>
              {tag ? (
                <>
                  <span className="tag-overlay-dot" style={{ background: tag.color }} />
                  <span className="tag-overlay-name">{tag.name}</span>
                  {on && <span className="tag-overlay-check">✓</span>}
                </>
              ) : (
                <span className="tag-overlay-name muted">—</span>
              )}
            </div>
          )
        })}
      </div>
      <div className="tag-overlay-create">
        <input
          ref={inputRef}
          className="tag-overlay-input"
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleCreateTag()
            }
          }}
          placeholder="Quick add tag..."
          autoComplete="off"
        />
        <button
          className="tag-overlay-create-btn"
          onClick={handleCreateTag}
          disabled={creating || !newName.trim()}
        >
          {creating ? 'Creating…' : 'Create'}
        </button>
      </div>
    </div>
  )
}
