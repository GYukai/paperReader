import { useCallback, useState } from 'react'

const MAX_HISTORY = 200

export default function useTextHistory(initialValue = '') {
  const [history, setHistory] = useState({
    past: [],
    present: initialValue,
    future: [],
  })

  const setValue = useCallback((nextValueOrUpdater) => {
    setHistory((current) => {
      const nextValue = typeof nextValueOrUpdater === 'function'
        ? nextValueOrUpdater(current.present)
        : nextValueOrUpdater

      if (nextValue === current.present) return current

      const nextPast = current.past.length >= MAX_HISTORY
        ? [...current.past.slice(-(MAX_HISTORY - 1)), current.present]
        : [...current.past, current.present]

      return {
        past: nextPast,
        present: nextValue,
        future: [],
      }
    })
  }, [])

  const resetValue = useCallback((nextValue = '') => {
    setHistory({
      past: [],
      present: nextValue,
      future: [],
    })
  }, [])

  const undo = useCallback(() => {
    setHistory((current) => {
      if (current.past.length === 0) return current

      return {
        past: current.past.slice(0, -1),
        present: current.past[current.past.length - 1],
        future: [current.present, ...current.future],
      }
    })
  }, [])

  const redo = useCallback(() => {
    setHistory((current) => {
      if (current.future.length === 0) return current

      return {
        past: [...current.past, current.present],
        present: current.future[0],
        future: current.future.slice(1),
      }
    })
  }, [])

  return {
    value: history.present,
    setValue,
    resetValue,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  }
}
