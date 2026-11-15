import type { Tool } from './board/types'

export interface ToolHotkey {
  /** Физическая клавиша (не зависит от раскладки) */
  code: string
  tool: Tool
  /** Подпись клавиши для тулбара */
  key: string
}

/** Горячие клавиши инструментов тулбара (как в Owlbear Rodeo) */
export const TOOL_HOTKEYS: readonly ToolHotkey[] = [
  { code: 'KeyV', tool: 'select', key: 'V' },
  { code: 'KeyH', tool: 'pan', key: 'H' },
  { code: 'KeyP', tool: 'draw', key: 'P' },
  { code: 'KeyE', tool: 'erase', key: 'E' },
  { code: 'KeyQ', tool: 'pointer', key: 'Q' },
  { code: 'KeyS', tool: 'emoji', key: 'S' },
  { code: 'KeyT', tool: 'text', key: 'T' },
  { code: 'KeyF', tool: 'fog', key: 'F' }
]

/** Инструмент по `KeyboardEvent.code`; null — клавиша не назначена */
export function toolForHotkeyCode(code: string): Tool | null {
  return TOOL_HOTKEYS.find((item) => item.code === code)?.tool ?? null
}
