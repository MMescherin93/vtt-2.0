import { useEffect } from 'react'
import { isTypingTarget } from './keyboard'

/**
 * Ctrl+Z / Cmd+Z — отмена последнего действия.
 * Игнорируется в полях ввода и при зажатых Shift/Alt.
 *
 * Комбинация определяется по `event.code` (физическая клавиша Z), поэтому
 * работает и в русской раскладке, где `event.key` равен «я».
 */
export function useUndoHotkeys(
  undoLast: () => string | null,
  onDone?: (label: string) => void
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const isUndoKey = event.code === 'KeyZ' || event.key.toLowerCase() === 'z'
      if (!isUndoKey) return
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      const label = undoLast()
      if (label && onDone) onDone(label)
    }
    // Capture: перехватываем раньше обработчиков канваса и панелей
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [undoLast, onDone])
}
