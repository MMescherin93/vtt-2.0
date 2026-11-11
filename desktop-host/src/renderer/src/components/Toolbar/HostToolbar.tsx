import { useEffect, useState } from 'react'
import {
  ChatIcon,
  CursorIcon,
  DiceIcon,
  EditIcon,
  EmojiIcon,
  EmojiPicker,
  EraserIcon,
  EyeIcon,
  EyeOffIcon,
  FogIcon,
  GridIcon,
  HandIcon,
  HistoryIcon,
  LinkIcon,
  LockIcon,
  PencilIcon,
  PointerIcon,
  TextIcon,
  TokenIcon,
  TrashIcon,
  UnlockIcon,
  UsersIcon,
  ToolbarButton
} from '@vtt/shared/ui'
import { useHostStore } from '../../store/useHostStore'

const DRAW_COLORS = ['#f87171', '#fbbf24', '#34d399', '#38bdf8', '#a78bfa', '#f8fafc']

/**
 * Плавающий тулбар Мастера (ТЗ, п.8): инструменты + GM-only панели.
 * Панели не закреплены и перетаскиваются, тулбар не перекрывает карту целиком.
 */
export function HostToolbar() {
  const session = useHostStore((state) => state.session)
  const players = useHostStore((state) => state.players)
  const tool = useHostStore((state) => state.tool)
  const setTool = useHostStore((state) => state.setTool)
  const drawStyle = useHostStore((state) => state.drawStyle)
  const setDrawStyle = useHostStore((state) => state.setDrawStyle)
  const textSize = useHostStore((state) => state.textSize)
  const setTextSize = useHostStore((state) => state.setTextSize)
  const emoji = useHostStore((state) => state.emoji)
  const setEmoji = useHostStore((state) => state.setEmoji)
  const emojiSize = useHostStore((state) => state.emojiSize)
  const setEmojiSize = useHostStore((state) => state.setEmojiSize)
  const undoStack = useHostStore((state) => state.undoStack)
  const undoLast = useHostStore((state) => state.undoLast)
  const setNotice = useHostStore((state) => state.setNotice)
  const fogTool = useHostStore((state) => state.fogTool)
  const setFogTool = useHostStore((state) => state.setFogTool)
  const fogBrushSize = useHostStore((state) => state.fogBrushSize)
  const setFogBrushSize = useHostStore((state) => state.setFogBrushSize)
  const showFogPreview = useHostStore((state) => state.showFogPreview)
  const toggleFogPreview = useHostStore((state) => state.toggleFogPreview)
  const panels = useHostStore((state) => state.panels)
  const togglePanel = useHostStore((state) => state.togglePanel)
  const selectedTokenId = useHostStore((state) => state.selectedTokenId)
  const extensions = session?.enabledExtensions ?? {}
  const renameToken = useHostStore((state) => state.renameToken)
  const toggleModulePanel = useHostStore((state) => state.toggleModulePanel)
  const tokens = session?.tokens ?? []
  const selectedToken = tokens.find((token) => token.id === selectedTokenId) ?? null

  const drawingEnabled = extensions['drawing'] ?? true
  const pointerEnabled = extensions['pointer'] ?? true
  const emojiEnabled = extensions['emoji'] ?? true
  const fogEnabled = extensions['fog'] ?? true
  const chatEnabled = extensions['chat'] ?? true
  const diceEnabled = extensions['dice'] ?? true

  const [renameDraft, setRenameDraft] = useState<string | null>(null)

  // При смене выбранного токена редактор имени закрывается
  useEffect(() => {
    setRenameDraft(null)
  }, [selectedTokenId])

  const commitRename = (): void => {
    if (!selectedToken || renameDraft === null) return
    if (renameDraft.trim()) renameToken(selectedToken.id, renameDraft)
    setRenameDraft(null)
  }

  return (
    <div className="pointer-events-none fixed left-1/2 top-3 z-40 flex -translate-x-1/2 flex-col items-center">
      <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/10 bg-[#14161f]/85 p-1.5 shadow-2xl shadow-black/50 backdrop-blur-xl">
        <ToolbarButton
          label="Выбор (V)"
          icon={<CursorIcon size={18} />}
          active={tool === 'select'}
          onClick={() => setTool('select')}
        />
        <ToolbarButton
          label="Перемещение карты (H / пробел)"
          icon={<HandIcon size={18} />}
          active={tool === 'pan'}
          onClick={() => setTool('pan')}
        />
        {drawingEnabled && (
          <>
            <ToolbarButton
              label="Рисование (P)"
              icon={<PencilIcon size={18} />}
              active={tool === 'draw'}
              onClick={() => setTool('draw')}
            />
            <ToolbarButton
              label="Ластик (E)"
              icon={<EraserIcon size={18} />}
              active={tool === 'erase'}
              onClick={() => setTool('erase')}
            />
          </>
        )}
        {pointerEnabled && (
          <ToolbarButton
            label="Указка — маячок для всех (клик по карте)"
            icon={<PointerIcon size={18} />}
            active={tool === 'pointer'}
            onClick={() => setTool('pointer')}
          />
        )}
        {emojiEnabled && (
          <ToolbarButton
            label="Эмодзи — вставить на карту"
            icon={<EmojiIcon size={18} />}
            active={tool === 'emoji'}
            onClick={() => setTool('emoji')}
          />
        )}
        <ToolbarButton
          label="Текст — клик по карте"
          icon={<TextIcon size={18} />}
          active={tool === 'text'}
          onClick={() => setTool('text')}
        />
        {fogEnabled && (
          <ToolbarButton
            label="Туман войны (F)"
            icon={<FogIcon size={18} />}
            active={tool === 'fog'}
            onClick={() => setTool('fog')}
          />
        )}
        <ToolbarButton
          label="Отменить последнее действие (Ctrl+Z)"
          icon={<HistoryIcon size={18} />}
          disabled={undoStack.length === 0}
          onClick={() => {
            const label = undoLast()
            setNotice(label ? `Отменено: ${label}` : 'Нечего отменять')
          }}
        />

        <span className="mx-1 h-6 w-px bg-white/10" />

        <ToolbarButton
          label="Токены"
          icon={<TokenIcon size={18} />}
          active={panels.tokens}
          badge={tokens.length}
          onClick={() => togglePanel('tokens')}
        />
        <ToolbarButton
          label="Карта и сетка"
          icon={<GridIcon size={18} />}
          active={panels.map}
          onClick={() => togglePanel('map')}
        />
        {chatEnabled && (
          <ToolbarButton
            label="Чат"
            icon={<ChatIcon size={18} />}
            active={panels.chat}
            onClick={() => togglePanel('chat')}
          />
        )}
        {diceEnabled && (
          <ToolbarButton
            label="Кубики"
            icon={<DiceIcon size={18} />}
            active={panels.dice}
            onClick={() => togglePanel('dice')}
          />
        )}
        <ToolbarButton
          label="Участники"
          icon={<UsersIcon size={18} />}
          active={panels.players}
          badge={players.length}
          onClick={() => togglePanel('players')}
        />
        <ToolbarButton
          label="Ссылка-приглашение"
          icon={<LinkIcon size={18} />}
          active={panels.invite}
          onClick={() => togglePanel('invite')}
        />
      </div>

      {drawingEnabled && (tool === 'draw' || tool === 'erase') && (
        <div className="pointer-events-auto mt-1.5 flex items-center gap-3 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-2 shadow-xl backdrop-blur-xl">
          <div className="flex items-center gap-1.5">
            {DRAW_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setDrawStyle({ color })}
                aria-label={`Цвет ${color}`}
                className={`h-5 w-5 rounded-full border transition ${
                  drawStyle.color === color
                    ? 'scale-110 border-white shadow-[0_0_10px_rgba(255,255,255,0.5)]'
                    : 'border-white/20 hover:scale-105'
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-400">
            Толщина
            <input
              type="range"
              min={1}
              max={40}
              value={drawStyle.size}
              onChange={(event) => setDrawStyle({ size: Number(event.target.value) })}
              className="w-24 accent-indigo-500"
            />
            <span className="w-6 text-right text-gray-300">{drawStyle.size}</span>
          </label>
        </div>
      )}

      {pointerEnabled && tool === 'pointer' && (
        <div className="pointer-events-auto mt-1.5 flex items-center gap-2 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-2 text-xs text-gray-400 shadow-xl backdrop-blur-xl">
          <PointerIcon size={16} />
          Кликните или проведите по карте — маячок вашего цвета увидят все участники
        </div>
      )}

      {emojiEnabled && tool === 'emoji' && (
        <div className="pointer-events-auto mt-1.5 flex items-start gap-3 rounded-xl border border-white/10 bg-[#14161f]/85 p-2 shadow-xl backdrop-blur-xl">
          <EmojiPicker onPick={setEmoji} selected={emoji} />
          <div className="flex w-44 flex-col gap-2 pt-1 text-xs text-gray-400">
            <div className="flex items-center gap-2">
              <span>Выбрано:</span>
              <span className="text-2xl leading-none">{emoji}</span>
            </div>
            <label className="flex flex-col gap-1">
              Размер
              <input
                type="range"
                min={16}
                max={200}
                value={emojiSize}
                onChange={(event) => setEmojiSize(Number(event.target.value))}
                className="w-full accent-indigo-500"
              />
              <span className="text-right text-gray-300">{emojiSize} px</span>
            </label>
            <span className="text-[11px] leading-relaxed text-gray-500">
              Клик по карте — поставить эмодзи
            </span>
          </div>
        </div>
      )}

      {tool === 'text' && (
        <div className="pointer-events-auto mt-1.5 flex items-center gap-3 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-2 shadow-xl backdrop-blur-xl">
          <div className="flex items-center gap-1.5">
            {DRAW_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setDrawStyle({ color })}
                aria-label={`Цвет текста ${color}`}
                className={`h-5 w-5 rounded-full border transition ${
                  drawStyle.color === color
                    ? 'scale-110 border-white shadow-[0_0_10px_rgba(255,255,255,0.5)]'
                    : 'border-white/20 hover:scale-105'
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-400">
            Размер
            <input
              type="range"
              min={10}
              max={120}
              value={textSize}
              onChange={(event) => setTextSize(Number(event.target.value))}
              className="w-24 accent-indigo-500"
            />
            <span className="w-7 text-right text-gray-300">{textSize}</span>
          </label>
          <span className="text-[11px] text-gray-500">клик по карте · Ctrl+Enter</span>
        </div>
      )}

      {fogEnabled && tool === 'fog' && (
        <div className="pointer-events-auto mt-1.5 flex items-center gap-3 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-2 shadow-xl backdrop-blur-xl">
          <div className="flex items-center gap-1">
            {(
              [
                ['brush', 'Кисть'],
                ['eraser', 'Ластик'],
                ['rect', 'Область']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFogTool(value)}
                className={`rounded-md px-2 py-1 text-xs transition ${
                  fogTool === value
                    ? 'bg-indigo-500/25 text-indigo-100'
                    : 'text-gray-400 hover:bg-white/10 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-400">
            Кисть
            <input
              type="range"
              min={30}
              max={400}
              step={10}
              value={fogBrushSize}
              onChange={(event) => setFogBrushSize(Number(event.target.value))}
              className="w-24 accent-indigo-500"
            />
          </label>
          <button
            type="button"
            onClick={toggleFogPreview}
            title={
              showFogPreview
                ? 'Туман виден как плотная маска; нажмите, чтобы оставить только затемнение'
                : 'Области под туманом затемнены — карту и токены видно'
            }
            className={`rounded-md px-2 py-1 text-xs transition ${
              showFogPreview ? 'bg-white/10 text-gray-200' : 'text-gray-500 hover:text-white'
            }`}
          >
            {showFogPreview ? 'Туман виден' : 'Туман скрыт'}
          </button>
        </div>
      )}

      {selectedToken && (
        <div className="pointer-events-auto mt-1.5 flex items-center gap-2 rounded-xl border border-white/10 bg-[#14161f]/85 px-3 py-1.5 text-xs text-gray-300 shadow-xl backdrop-blur-xl">
          {renameDraft === null ? (
            <button
              type="button"
              onClick={() => setRenameDraft(selectedToken.name)}
              title="Переименовать токен"
              className="flex max-w-44 items-center gap-1 rounded-md px-1 py-1 font-medium text-gray-100 transition hover:bg-white/10"
            >
              <span className="truncate">{selectedToken.name}</span>
              <EditIcon size={12} className="shrink-0 text-gray-500" />
            </button>
          ) : (
            <input
              value={renameDraft}
              autoFocus
              maxLength={80}
              onChange={(event) => setRenameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename()
                if (event.key === 'Escape') setRenameDraft(null)
              }}
              onBlur={commitRename}
              className="w-40 rounded-md border border-indigo-400/60 bg-black/50 px-1.5 py-0.5 text-xs text-gray-100 outline-none"
              aria-label="Новое имя токена"
            />
          )}
          <button
            type="button"
            onClick={() => toggleModulePanel('token-stats', true)}
            className={`flex items-center gap-1 rounded-md px-1.5 py-1 transition hover:bg-white/10 ${
              extensions['token-stats'] ? '' : 'hidden'
            }`}
            title="HP/AC и состояния"
          >
            ❤{' '}
            {selectedToken.stats && selectedToken.stats.hpMax > 0
              ? `${selectedToken.stats.hp}/${selectedToken.stats.hpMax}`
              : 'Статы'}
          </button>
          <button
            type="button"
            onClick={() =>
              void window.hostApi.updateToken({
                tokenId: selectedToken.id,
                hideName: !selectedToken.hideName
              })
            }
            className="flex items-center gap-1 rounded-md px-1.5 py-1 transition hover:bg-white/10"
            title="Скрыть или показать имя этого токена"
          >
            {selectedToken.hideName ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
            {selectedToken.hideName ? 'Имя скрыто' : 'Имя'}
          </button>
          <button
            type="button"
            onClick={() =>
              void window.hostApi.updateToken({
                tokenId: selectedToken.id,
                hidden: !selectedToken.hidden
              })
            }
            className="flex items-center gap-1 rounded-md px-1.5 py-1 transition hover:bg-white/10"
            title="Скрыть токен от игроков"
          >
            {selectedToken.hidden ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
            {selectedToken.hidden ? 'Скрыт' : 'Виден'}
          </button>
          <button
            type="button"
            onClick={() =>
              void window.hostApi.updateToken({
                tokenId: selectedToken.id,
                locked: !selectedToken.locked
              })
            }
            className="flex items-center gap-1 rounded-md px-1.5 py-1 transition hover:bg-white/10"
            title="Запретить перемещение"
          >
            {selectedToken.locked ? <LockIcon size={14} /> : <UnlockIcon size={14} />}
            {selectedToken.locked ? 'Закреплён' : 'Свободен'}
          </button>
          <button
            type="button"
            onClick={() => void window.hostApi.removeToken(selectedToken.id)}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-red-300 transition hover:bg-red-500/15"
            title="Удалить токен"
          >
            <TrashIcon size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
