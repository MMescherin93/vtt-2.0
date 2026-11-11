import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type {
  ChatMessageData,
  CombatState,
  DiceRollResultData,
  Drawing,
  DrawingInput,
  FogOfWarData,
  MapText,
  MapTextInput,
  MapTextPatch,
  Note,
  NoteInput,
  NotePatch,
  PlayerInfo,
  PointerBeacon,
  Session,
  Token,
  TokenPatch
} from '@vtt/shared'
import { defaultStats, newId } from '@vtt/shared/utils'
import type { DrawStyle, MapFocusRequest, Tool, UndoEntry } from '@vtt/shared/ui'
import { UNDO_LIMIT } from '@vtt/shared/ui'
import { SESSION_ID, socket } from '../socket'

export type ClientStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error'

const NAME_STORAGE_KEY = 'vtt.playerName'

interface ClientState {
  session: Session | null
  players: PlayerInfo[]
  status: ClientStatus
  joined: boolean
  selfId: string
  playerName: string
  joinError: string | null
  closedReason: string | null
  notice: string | null

  tool: Tool
  drawStyle: DrawStyle
  textSize: number
  /** Выбранный эмодзи и его размер (инструмент «Эмодзи») */
  emoji: string
  emojiSize: number
  /** Маячки указки, видимые на карте */
  beacons: PointerBeacon[]
  /** Стек отмены текущего клиента (Ctrl+Z) */
  undoStack: UndoEntry[]
  selectedTokenId: string | null
  panels: { chat: boolean; dice: boolean; extensions: boolean }
  /** Развёрнутые панели модулей (иконки в правом верхнем углу) */
  modulePanels: Record<string, boolean>
  /** Карта, которая сейчас в центре экрана (мини-индикатор) */
  activeMapId: string | null
  /** Запрос перелёта камеры к карте */
  focusRequest: MapFocusRequest | null

  setStatus: (status: ClientStatus) => void
  setJoined: (joined: boolean, selfId?: string) => void
  setPlayerName: (name: string) => void
  join: (name: string) => void
  setSession: (session: Session | null) => void
  setPlayers: (players: PlayerInfo[]) => void
  setClosed: (reason: string) => void
  setJoinError: (message: string | null) => void
  setNotice: (message: string | null) => void

  patchToken: (patch: TokenPatch) => void
  addToken: (token: Token) => void
  removeToken: (tokenId: string) => void
  setFog: (fog: FogOfWarData) => void
  addDrawing: (drawing: Drawing) => void
  addText: (text: MapText) => void
  updateText: (text: MapText) => void
  removeText: (textId: string) => void
  addNote: (note: Note) => void
  updateNote: (note: Note) => void
  removeNote: (noteId: string) => void
  addChat: (message: ChatMessageData) => void
  addRoll: (roll: DiceRollResultData) => void
  setExtensionState: (extensionId: string, state: unknown) => void
  /** Применить состояние боя из сокета */
  applyCombat: (combat: CombatState | null) => void
  /** Отправить состояние модуля на сервер (модули с playerWritable) */
  publishExtensionState: (extensionId: string, state: unknown) => void

  moveToken: (tokenId: string, x: number, y: number, final?: boolean) => void
  transformToken: (
    tokenId: string,
    data: { x: number; y: number; width: number; height: number; rotation: number }
  ) => void
  sendDrawing: (drawing: DrawingInput) => void
  sendText: (text: MapTextInput) => void
  sendTextUpdate: (patch: MapTextPatch) => void
  sendTextRemove: (textId: string) => void
  sendNoteAdd: (note: NoteInput) => void
  sendNoteUpdate: (patch: NotePatch) => void
  sendNoteRemove: (noteId: string) => void
  sendChat: (text: string) => void
  requestRoll: (dice: string[]) => void

  setTool: (tool: Tool) => void
  setDrawStyle: (style: Partial<DrawStyle>) => void
  setTextSize: (size: number) => void
  setEmoji: (emoji: string) => void
  setEmojiSize: (size: number) => void
  /** Показать маячок указки всем участникам */
  sendPointer: (x: number, y: number) => void
  /** Добавить маячок из сокета (автоскрытие через пару секунд) */
  addBeacon: (beacon: PointerBeacon) => void
  /** Отменить последнее действие; возвращает его название */
  undoLast: () => string | null
  setSelectedToken: (tokenId: string | null) => void
  togglePanel: (panel: 'chat' | 'dice' | 'extensions') => void
  toggleExtension: (extensionId: string, enabled: boolean) => void
  /** Развернуть/свернуть панель модуля; без open — переключить */
  toggleModulePanel: (extensionId: string, open?: boolean) => void
  setActiveMap: (mapId: string | null) => void
  focusMap: (mapId: string) => void
}

function withTokenPatch(session: Session | null, patch: TokenPatch): Session | null {
  if (!session) return null
  return {
    ...session,
    tokens: session.tokens.map((token) => {
      if (token.id !== patch.tokenId) return token
      const stats =
        patch.stats === null
          ? defaultStats()
          : patch.stats
            ? { ...(token.stats ?? defaultStats()), ...patch.stats }
            : token.stats
      return {
        ...token,
        x: patch.x ?? token.x,
        y: patch.y ?? token.y,
        width: patch.width ?? token.width,
        height: patch.height ?? token.height,
        rotation: patch.rotation ?? token.rotation,
        stats,
        conditions: patch.conditions ?? token.conditions,
        hpPercent: patch.stats === null ? patch.hpPercent : (patch.hpPercent ?? token.hpPercent),
        tempPercent:
          patch.stats === null ? patch.tempPercent : (patch.tempPercent ?? token.tempPercent)
      }
    })
  }
}

type PersistedClientUi = Pick<
  ClientState,
  'tool' | 'drawStyle' | 'textSize' | 'emoji' | 'emojiSize' | 'panels' | 'modulePanels'
>

/** Позиция токена до начала перетаскивания (для отмены одним шагом) */
const tokenDragStart = new Map<string, { x: number; y: number }>()

export const useClientStore = create<ClientState>()(
  persist<ClientState, [], [], PersistedClientUi>(
    (set, get) => {
      const pushUndo = (label: string, undo: () => void): void => {
        set((state) => ({
          undoStack: [...state.undoStack, { id: newId('undo'), label, undo }].slice(-UNDO_LIMIT)
        }))
      }

      /** Возврат токена в прежнее состояние без новой записи в стек отмены */
      const restoreToken = (
        tokenId: string,
        data: { x?: number; y?: number; width?: number; height?: number; rotation?: number }
      ): void => {
        set({ session: withTokenPatch(get().session, { tokenId, ...data }) })
        socket.emit('token:update', { tokenId, ...data })
      }

      return {
        session: null,
        players: [],
        status: 'idle',
        joined: false,
        selfId: '',
        playerName: localStorage.getItem(NAME_STORAGE_KEY) ?? '',
        joinError: null,
        closedReason: null,
        notice: null,

        tool: 'select',
        drawStyle: { color: '#38bdf8', size: 6 },
        textSize: 24,
        emoji: '😀',
        emojiSize: 48,
        beacons: [],
        undoStack: [],
        selectedTokenId: null,
        panels: { chat: true, dice: false, extensions: false },
        modulePanels: {},
        activeMapId: null,
        focusRequest: null,

        setStatus: (status) => set({ status }),
        setJoined: (joined, selfId) =>
          set({
            joined,
            selfId: selfId ?? get().selfId,
            closedReason: joined ? null : get().closedReason
          }),
        setPlayerName: (playerName) => set({ playerName }),
        join: (name) => {
          const playerName = name.trim().slice(0, 32) || 'Игрок'
          set({ playerName, joinError: null })
          try {
            localStorage.setItem(NAME_STORAGE_KEY, playerName)
          } catch {
            // localStorage может быть недоступен
          }
          if (!SESSION_ID) {
            set({ joinError: 'В ссылке нет идентификатора сессии' })
            return
          }
          if (!socket.connected) {
            socket.connect()
            return
          }
          socket.emit('client:join', { sessionId: SESSION_ID, playerName }, (ack) => {
            if (ack.ok) {
              set({ joined: true, selfId: socket.id ?? '', closedReason: null })
            } else {
              set({ joinError: ack.error ?? 'Не удалось подключиться к сессии', joined: false })
            }
          })
        },
        setSession: (session) => set({ session }),
        setExtensionState: (extensionId, state) => {
          const session = get().session
          if (!session) return
          set({
            session: {
              ...session,
              extensionState: { ...session.extensionState, [extensionId]: state }
            }
          })
        },
        applyCombat: (combat) => {
          const session = get().session
          if (session) set({ session: { ...session, combat } })
        },
        publishExtensionState: (extensionId, state) => {
          const session = get().session
          if (session) {
            set({
              session: {
                ...session,
                extensionState: { ...session.extensionState, [extensionId]: state }
              }
            })
          }
          socket.emit('extension:update', { extensionId, state })
        },
        setPlayers: (players) => set({ players }),
        setClosed: (reason) =>
          set({
            closedReason: reason,
            joined: false,
            session: null,
            players: [],
            beacons: [],
            undoStack: []
          }),
        setJoinError: (joinError) => set({ joinError }),
        setNotice: (notice) => set({ notice }),

        patchToken: (patch) => set({ session: withTokenPatch(get().session, patch) }),
        addToken: (token) => {
          const session = get().session
          if (!session) return
          if (session.tokens.some((item) => item.id === token.id)) return
          set({ session: { ...session, tokens: [...session.tokens, token] } })
        },
        removeToken: (tokenId) => {
          const session = get().session
          if (!session) return
          set({
            session: { ...session, tokens: session.tokens.filter((token) => token.id !== tokenId) },
            selectedTokenId: get().selectedTokenId === tokenId ? null : get().selectedTokenId
          })
        },
        setFog: (fog) => {
          const session = get().session
          if (!session) return
          set({ session: { ...session, fogOfWar: fog } })
        },
        addDrawing: (drawing) => {
          const session = get().session
          if (!session) return
          if (session.drawings.some((item) => item.id === drawing.id)) return
          set({ session: { ...session, drawings: [...session.drawings, drawing] } })
        },
        addText: (text) => {
          const session = get().session
          if (!session) return
          if (session.texts.some((item) => item.id === text.id)) return
          set({ session: { ...session, texts: [...session.texts, text] } })
        },
        updateText: (text) => {
          const session = get().session
          if (!session) return
          set({
            session: {
              ...session,
              texts: session.texts.map((item) => (item.id === text.id ? text : item))
            }
          })
        },
        removeText: (textId) => {
          const session = get().session
          if (!session) return
          set({
            session: { ...session, texts: session.texts.filter((item) => item.id !== textId) }
          })
        },
        addNote: (note) => {
          const session = get().session
          if (!session) return
          if (session.notes.some((item) => item.id === note.id)) return
          set({ session: { ...session, notes: [...session.notes, note] } })
        },
        updateNote: (note) => {
          const session = get().session
          if (!session) return
          set({
            session: {
              ...session,
              notes: session.notes.map((item) => (item.id === note.id ? note : item))
            }
          })
        },
        removeNote: (noteId) => {
          const session = get().session
          if (!session) return
          set({
            session: { ...session, notes: session.notes.filter((item) => item.id !== noteId) }
          })
        },
        addChat: (message) => {
          const session = get().session
          if (!session) return
          set({
            session: {
              ...session,
              chatLog: [...session.chatLog, { ...message, id: newId('msg') }]
            }
          })
        },
        addRoll: (roll) => {
          const session = get().session
          if (!session) return
          set({
            session: {
              ...session,
              rollLog: [...session.rollLog, { ...roll, id: newId('roll') }]
            }
          })
        },

        moveToken: (tokenId, x, y, final = true) => {
          const token = get().session?.tokens.find((item) => item.id === tokenId)
          if (!final && token && !tokenDragStart.has(tokenId)) {
            tokenDragStart.set(tokenId, { x: token.x, y: token.y })
          }
          if (final) {
            const before = tokenDragStart.get(tokenId)
            tokenDragStart.delete(tokenId)
            if (before && (before.x !== x || before.y !== y)) {
              pushUndo('перемещение токена', () => restoreToken(tokenId, before))
            }
          }
          set({ session: withTokenPatch(get().session, { tokenId, x, y }) })
          socket.emit('token:move', { tokenId, x, y })
        },

        transformToken: (tokenId, data) => {
          const token = get().session?.tokens.find((item) => item.id === tokenId)
          if (token) {
            const before = {
              x: token.x,
              y: token.y,
              width: token.width,
              height: token.height,
              rotation: token.rotation
            }
            pushUndo('токен', () => restoreToken(tokenId, before))
          }
          set({ session: withTokenPatch(get().session, { tokenId, ...data }) })
          socket.emit('token:update', { tokenId, ...data })
        },

        sendDrawing: (drawing) => {
          socket.emit('drawing:add', drawing, (added) => {
            if (!added) return
            get().addDrawing(added)
            pushUndo('рисование', () => {
              socket.emit('drawing:remove', { drawingId: added.id })
            })
          })
        },

        sendText: (text) => {
          socket.emit('text:add', text, (added) => {
            if (!added) return
            get().addText(added)
            pushUndo('текст', () => {
              socket.emit('text:remove', { textId: added.id })
            })
          })
        },

        sendTextUpdate: (patch) => {
          const previous = get().session?.texts.find((text) => text.id === patch.textId)
          // Сервер разрешает править только свой текст; чужой не кладём в отмену
          if (previous && previous.authorId === get().selfId) {
            const before: MapTextPatch = {
              textId: previous.id,
              x: previous.x,
              y: previous.y,
              text: previous.text,
              color: previous.color,
              fontSize: previous.fontSize
            }
            pushUndo('правка текста', () => socket.emit('text:update', before))
          }
          socket.emit('text:update', patch)
        },

        sendTextRemove: (textId) => {
          const removed = get().session?.texts.find((text) => text.id === textId)
          if (removed && removed.authorId === get().selfId) {
            pushUndo('удаление текста', () => {
              socket.emit('text:add', {
                x: removed.x,
                y: removed.y,
                text: removed.text,
                color: removed.color,
                fontSize: removed.fontSize
              })
            })
          }
          socket.emit('text:remove', { textId })
        },
        sendNoteAdd: (note) => {
          socket.emit('note:add', note)
        },
        sendNoteUpdate: (patch) => {
          socket.emit('note:update', patch)
        },
        sendNoteRemove: (noteId) => {
          socket.emit('note:remove', { noteId })
        },
        sendChat: (text) => {
          const value = text.trim()
          if (!value) return
          socket.emit('chat:send', { text: value })
        },
        requestRoll: (dice) => {
          if (dice.length === 0) return
          socket.emit('dice:roll', { dice })
        },

        setTool: (tool) => set({ tool }),
        setDrawStyle: (style) => set({ drawStyle: { ...get().drawStyle, ...style } }),
        setTextSize: (textSize) => set({ textSize: Math.max(8, Math.min(200, textSize)) }),
        setEmoji: (emoji) => set({ emoji }),
        setEmojiSize: (emojiSize) => set({ emojiSize: Math.max(16, Math.min(200, emojiSize)) }),

        sendPointer: (x, y) => {
          socket.emit('pointer:ping', { x, y })
        },

        addBeacon: (beacon) => {
          set((state) => ({
            beacons: [...state.beacons.filter((item) => item.userId !== beacon.userId), beacon]
          }))
          window.setTimeout(() => {
            set((state) => ({ beacons: state.beacons.filter((item) => item.id !== beacon.id) }))
          }, 2200)
        },

        undoLast: () => {
          const stack = get().undoStack
          const entry = stack[stack.length - 1]
          if (!entry) return null
          set({ undoStack: stack.slice(0, -1) })
          entry.undo()
          return entry.label
        },

        setSelectedToken: (selectedTokenId) => set({ selectedTokenId }),
        togglePanel: (panel) => set({ panels: { ...get().panels, [panel]: !get().panels[panel] } }),
        setActiveMap: (activeMapId) => set({ activeMapId }),
        focusMap: (mapId) =>
          set((state) => ({
            focusRequest: { mapId, seq: (state.focusRequest?.seq ?? 0) + 1 }
          })),

        // Игрок не включает расширения: это делает Мастер для всей сессии.
        // Здесь оставлено только локальное закрытие панелей при выключении.
        toggleExtension: (extensionId, enabled) => {
          const patch: Partial<ClientState> = {}
          const tool = get().tool
          if (extensionId === 'drawing' && !enabled && (tool === 'draw' || tool === 'erase')) {
            patch.tool = 'select'
          }
          if (extensionId === 'pointer' && !enabled && tool === 'pointer') patch.tool = 'select'
          if (extensionId === 'emoji' && !enabled && tool === 'emoji') patch.tool = 'select'
          if (extensionId === 'chat' && !enabled) {
            patch.panels = { ...get().panels, chat: false }
          }
          if (extensionId === 'dice' && !enabled) {
            patch.panels = { ...get().panels, dice: false }
          }
          set(patch)
        },

        toggleModulePanel: (extensionId, open) => {
          const next = open ?? !(get().modulePanels[extensionId] ?? false)
          set({ modulePanels: { ...get().modulePanels, [extensionId]: next } })
        }
      }
    },
    {
      name: 'vtt.player.ui',
      partialize: (state) => ({
        tool: state.tool,
        drawStyle: state.drawStyle,
        textSize: state.textSize,
        emoji: state.emoji,
        emojiSize: state.emojiSize,
        panels: state.panels,
        modulePanels: state.modulePanels
      })
    }
  )
)
