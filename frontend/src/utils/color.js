export function hexToHue(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return null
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

export function hslToHex(h, s, l) {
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

export function pickDistinctColor(existingColors) {
  const hues = existingColors.map(hexToHue).filter((h) => h != null)
  if (!hues.length) return hslToHex(158, 39, 43)
  const sorted = [...hues].sort((a, b) => a - b)
  let bestHue = 0
  let bestGap = 0
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length]
    const gap = (next - sorted[i] + 360) % 360
    if (gap > bestGap) {
      bestGap = gap
      bestHue = (sorted[i] + gap / 2) % 360
    }
  }
  return hslToHex(bestHue, 64, 45)
}
