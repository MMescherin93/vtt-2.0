import { useMemo, useState } from 'react'

export interface EmojiGroup {
  id: string
  label: string
  items: string[]
}

/** Набор эмодзи для стола: лица, жесты, бой, предметы, природа и еда */
export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    id: 'faces',
    label: 'Лица',
    items: [
      '😀',
      '😄',
      '😁',
      '😆',
      '😅',
      '😂',
      '🙂',
      '😉',
      '😊',
      '😍',
      '😘',
      '😜',
      '🤪',
      '🤨',
      '🧐',
      '🤓',
      '😎',
      '🥳',
      '😏',
      '😒',
      '😞',
      '😔',
      '😟',
      '😕',
      '🙁',
      '😣',
      '😖',
      '😫',
      '😩',
      '🥺',
      '😢',
      '😭',
      '😤',
      '😠',
      '😡',
      '🤬',
      '🤯',
      '😳',
      '🥵',
      '🥶',
      '😱',
      '😨',
      '😰',
      '😥',
      '😓',
      '🤗',
      '🤔',
      '🤭',
      '🤫',
      '🤥',
      '😶',
      '😐',
      '😑',
      '😬',
      '🙄',
      '😯',
      '😲',
      '🥱',
      '😴',
      '🤤',
      '😪',
      '😵',
      '🤐',
      '🥴',
      '🤢',
      '🤮',
      '🤧',
      '😷',
      '🤒',
      '🤕',
      '🤑',
      '🤠',
      '😈',
      '👿',
      '👹',
      '👺',
      '🤡',
      '💩',
      '👻',
      '💀',
      '☠️',
      '👽',
      '👾',
      '🤖',
      '🎃',
      '😺',
      '😸',
      '😹',
      '😻',
      '😼',
      '😽',
      '🙀',
      '😿',
      '😾'
    ]
  },
  {
    id: 'gestures',
    label: 'Жесты',
    items: [
      '👍',
      '👎',
      '👌',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '🤙',
      '👈',
      '👉',
      '👆',
      '👇',
      '☝️',
      '✋',
      '🤚',
      '🖐️',
      '🖖',
      '👋',
      '🤝',
      '🙏',
      '✍️',
      '💅',
      '🤳',
      '💪',
      '🦾',
      '🖕',
      '🫡',
      '🫰',
      '🫱',
      '🫲',
      '🫳',
      '🫴',
      '👏',
      '🙌',
      '👐',
      '🤲',
      '🤜',
      '🤛',
      '✊',
      '👊'
    ]
  },
  {
    id: 'combat',
    label: 'Бой',
    items: [
      '⚔️',
      '🗡️',
      '🛡️',
      '🏹',
      '🪓',
      '🔨',
      '⚒️',
      '🪄',
      '🔮',
      '💥',
      '💢',
      '💫',
      '🔥',
      '⚡',
      '❄️',
      '☠️',
      '💀',
      '🩸',
      '🎯',
      '💣',
      '🧨',
      '🪃',
      '🔫',
      '🪤',
      '⛓️',
      '🗝️',
      '🔑',
      '🚪',
      '🕯️',
      '🏰',
      '⛺',
      '🚩',
      '🏁',
      '⚠️',
      '❗',
      '❓',
      '❔',
      '❕',
      '🆘'
    ]
  },
  {
    id: 'items',
    label: 'Предметы',
    items: [
      '💰',
      '💎',
      '👑',
      '🏆',
      '🎁',
      '🧪',
      '⚗️',
      '🧬',
      '📜',
      '📖',
      '📕',
      '📗',
      '📘',
      '📙',
      '🗺️',
      '🧭',
      '🕰️',
      '⌛',
      '⏳',
      '🔭',
      '🔬',
      '🪙',
      '💍',
      '🎭',
      '🎲',
      '🃏',
      '🀄',
      '🎯',
      '🧸',
      '🪆',
      '🪞',
      '🛏️',
      '🪑',
      '🕸️',
      '🪝',
      '🧲',
      '🔦',
      '🏮',
      '🪔',
      '📿'
    ]
  },
  {
    id: 'nature',
    label: 'Природа',
    items: [
      '🌲',
      '🌳',
      '🌴',
      '🌵',
      '🌿',
      '🍀',
      '🍁',
      '🍂',
      '🌾',
      '🌱',
      '🌷',
      '🌹',
      '🌺',
      '🌸',
      '🌼',
      '🌻',
      '🍄',
      '🌰',
      '🪵',
      '🪨',
      '⛰️',
      '🏔️',
      '🌋',
      '🏕️',
      '🏞️',
      '🏝️',
      '🏜️',
      '🌊',
      '💧',
      '🌙',
      '☀️',
      '⭐',
      '🌟',
      '✨',
      '☁️',
      '🌧️',
      '⛈️',
      '🌨️',
      '🌈',
      '🌪️'
    ]
  },
  {
    id: 'food',
    label: 'Еда',
    items: [
      '🍞',
      '🥖',
      '🧀',
      '🥩',
      '🍗',
      '🍖',
      '🐟',
      '🍎',
      '🍏',
      '🍐',
      '🍊',
      '🍋',
      '🍌',
      '🍉',
      '🍇',
      '🍓',
      '🫐',
      '🍒',
      '🍑',
      '🥝',
      '🍅',
      '🥕',
      '🌽',
      '🥔',
      '🧅',
      '🧄',
      '🥦',
      '🍲',
      '🍺',
      '🍷',
      '🍵',
      '☕',
      '🧉',
      '🍯',
      '🧂',
      '🥧',
      '🎂',
      '🍰',
      '🍪',
      '🍫'
    ]
  },
  {
    id: 'animals',
    label: 'Звери',
    items: [
      '🐺',
      '🦊',
      '🐻',
      '🐼',
      '🐨',
      '🐯',
      '🦁',
      '🐮',
      '🐷',
      '🐸',
      '🐵',
      '🙈',
      '🙉',
      '🙊',
      '🐔',
      '🐧',
      '🐦',
      '🦅',
      '🦉',
      '🦇',
      '🐝',
      '🦋',
      '🐌',
      '🐞',
      '🐜',
      '🕷️',
      '🦂',
      '🐢',
      '🐍',
      '🦎',
      '🦖',
      '🦕',
      '🐙',
      '🦑',
      '🦈',
      '🐬',
      '🐳',
      '🐊',
      '🦄',
      '🐉'
    ]
  }
]

export interface EmojiPickerProps {
  onPick: (emoji: string) => void
  selected?: string
  /** Компактный режим для чата */
  compact?: boolean
  className?: string
}

/** Палитра эмодзи (как в Owlbear Rodeo): разделы и сетка кнопок */
export function EmojiPicker({
  onPick,
  selected,
  compact = false,
  className = ''
}: EmojiPickerProps) {
  const [groupId, setGroupId] = useState(EMOJI_GROUPS[0]!.id)
  const group = useMemo(
    () => EMOJI_GROUPS.find((item) => item.id === groupId) ?? EMOJI_GROUPS[0]!,
    [groupId]
  )

  return (
    <div
      className={`rounded-xl border border-white/10 bg-[#14161f]/95 p-2 shadow-2xl backdrop-blur ${
        compact ? 'w-64' : 'w-[22rem]'
      } ${className}`}
    >
      <div className="mb-1.5 flex flex-wrap items-center gap-1">
        {EMOJI_GROUPS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setGroupId(item.id)}
            className={`rounded-md px-1.5 py-0.5 text-[11px] transition ${
              item.id === group.id
                ? 'bg-indigo-500/25 text-indigo-100'
                : 'text-gray-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        className={`grid gap-0.5 overflow-y-auto pr-0.5 ${
          compact ? 'max-h-36 grid-cols-8' : 'max-h-44 grid-cols-10'
        }`}
      >
        {group.items.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => onPick(item)}
            title={item}
            aria-label={`Эмодзи ${item}`}
            className={`flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none transition hover:scale-110 hover:bg-white/10 ${
              selected === item ? 'bg-indigo-500/30 ring-1 ring-indigo-400/70' : ''
            }`}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  )
}
