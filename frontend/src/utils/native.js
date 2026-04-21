function getTauriInvoke() {
  if (typeof window === 'undefined') return null
  return window.__TAURI_INTERNALS__?.invoke ?? window.__TAURI__?.core?.invoke ?? null
}

export function isNativeApp() {
  return Boolean(getTauriInvoke())
}

export async function openInDefaultApp(target) {
  if (!target) return

  const invoke = getTauriInvoke()
  if (invoke) {
    try {
      await invoke('open_in_default_app', { target })
      return
    } catch (error) {
      console.warn('Falling back to browser open for external target:', error)
    }
  }

  window.open(target, '_blank', 'noopener,noreferrer')
}
