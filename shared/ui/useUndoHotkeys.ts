import { useEffect } from 'react'
import { isTypingTarget } from './keyboard'

/**
 * Ctrl+Z / Cmd+Z — отмена последнего действия.
 * Игнорируется в полях ввода и при зажатом Shift (там обычно «повтор»).
 */
export function useUndoHotkeys(
  undoLast: () => string | null,
  onDone?: (label: string) => void
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey) return
      if (event.key.toLowerCase() !== 'z') return
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      const label = undoLast()
      if (label && onDone) onDone(label)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undoLast, onDone])
}
