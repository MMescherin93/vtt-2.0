import { useEffect } from 'react'
import type { Tool } from './board/types'
import { isTypingTarget } from './keyboard'
import { toolForHotkeyCode } from './toolHotkeys'

export interface ToolHotkeysOptions {
  onSelect: (tool: Tool) => void
  /** Доступность инструментов: выключенные расширения не переключаются */
  available: Record<Tool, boolean>
}

/**
 * Горячие клавиши инструментов: V — выбор, H — перемещение, P — рисование,
 * E — ластик, Q — указка, S — эмодзи, T — текст, F — туман войны.
 * Клавиши определяются по `event.code`, поэтому работают в русской раскладке.
 */
export function useToolHotkeys({ onSelect, available }: ToolHotkeysOptions): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Не мешаем системным сочетаниям и не повторяем переключение при удержании
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (isTypingTarget(event.target)) return
      const tool = toolForHotkeyCode(event.code)
      if (!tool || !available[tool]) return
      event.preventDefault()
      onSelect(tool)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onSelect, available])
}
