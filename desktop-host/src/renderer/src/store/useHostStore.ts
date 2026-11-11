import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type {
  CombatState,
  DrawingInput,
  FogOfWarData,
  MapTextInput,
  MapTextPatch,
  NoteInput,
  NotePatch,
  PlayerInfo,
  PointerBeacon,
  Session,
  SessionSummary,
  Token,
  TokenStats
} from '@vtt/shared'
import type {
  HostServerEvent,
  InviteInfo,
  ServerStatus,
  SessionPatch,
  TokenPatchInput
} from '../../../shared/ipc'
import type { DrawStyle, FogTool, MapFocusRequest, Tool, UndoEntry } from '@vtt/shared/ui'
import { UNDO_LIMIT } from '@vtt/shared/ui'
import { defaultStats, newId, worldCenter } from '@vtt/shared/utils'
import { convertVideoToGif, isVideoFile } from '../lib/videoToGif'
import { BUILT_IN_EXTENSIONS } from '@vtt/shared/plugins'

export type HostScreen = 'sessions' | 'table'

export interface HostPanels {
  chat: boolean
  dice: boolean
  tokens: boolean
  map: boolean
  invite: boolean
  players: boolean
  extensions: boolean
}

interface HostState {
  status: ServerStatus | null
  sessions: SessionSummary[]
  session: Session | null
  players: PlayerInfo[]
  screen: HostScreen
  busy: boolean
  error: string | null
  notice: string | null
  invite: InviteInfo | null

  tool: Tool
  drawStyle: DrawStyle
  textSize: number
  fogTool: FogTool
  fogBrushSize: number
  showFogPreview: boolean
  selectedTokenId: string | null
  /** Выбранный эмодзи и его размер (инструмент «Эмодзи») */
  emoji: string
  emojiSize: number
  /** Маячки указки, видимые на карте */
  beacons: PointerBeacon[]
  /** Стек отмены текущего клиента (Ctrl+Z) */
  undoStack: UndoEntry[]
  panels: HostPanels
  /** Развёрнутые панели модулей (иконки в правом верхнем углу) */
  modulePanels: Record<string, boolean>
  /** Карта, которая сейчас в центре экрана (мини-индикатор) */
  activeMapId: string | null
  /** Запрос перелёта камеры к карте */
  focusRequest: MapFocusRequest | null

  setStatus: (status: ServerStatus) => void
  setScreen: (screen: HostScreen) => void
  setError: (message: string | null) => void
  setNotice: (message: string | null) => void
  applyServerEvent: (event: HostServerEvent) => void

  refreshSessions: () => Promise<void>
  openSession: (sessionId: string) => Promise<void>
  createSession: (name: string, description: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  closeSession: () => Promise<void>

  setTool: (tool: Tool) => void
  setDrawStyle: (style: Partial<DrawStyle>) => void
  setTextSize: (size: number) => void
  setEmoji: (emoji: string) => void
  setEmojiSize: (size: number) => void
  setFogTool: (tool: FogTool) => void
  setFogBrushSize: (size: number) => void
  toggleFogPreview: () => void
  setSelectedToken: (tokenId: string | null) => void
  /** Показать маячок указки всем участникам */
  sendPointer: (x: number, y: number) => void
  /** Добавить маячок из сокета/IPC (автоскрытие через пару секунд) */
  addBeacon: (beacon: PointerBeacon) => void
  /** Отменить последнее действие; возвращает его название */
  undoLast: () => string | null
  togglePanel: (panel: keyof HostPanels) => void
  toggleExtension: (extensionId: string, enabled: boolean) => void
  /** Развернуть/свернуть панель модуля; без open — переключить */
  toggleModulePanel: (extensionId: string, open?: boolean) => void
  setActiveMap: (mapId: string | null) => void
  focusMap: (mapId: string) => void

  updateSessionPatch: (patch: SessionPatch) => Promise<void>
  uploadMap: (file: File) => Promise<void>
  removeMap: (mapId: string) => Promise<void>
  clearMap: () => Promise<void>

  moveToken: (tokenId: string, x: number, y: number, final?: boolean) => void
  transformToken: (
    tokenId: string,
    data: { x: number; y: number; width: number; height: number; rotation: number }
  ) => void
  updateToken: (patch: TokenPatchInput) => Promise<void>
  /** Переименование токена (Мастер) */
  renameToken: (tokenId: string, name: string) => void
  removeToken: (tokenId: string) => Promise<void>
  addTokenFromFile: (file: File, x: number, y: number) => Promise<void>
  addQuickToken: (name: string, x?: number, y?: number) => Promise<Token | null>

  addDrawing: (drawing: DrawingInput) => void
  addText: (text: MapTextInput) => void
  updateText: (patch: MapTextPatch) => void
  removeText: (textId: string) => void
  addNote: (note: NoteInput) => Promise<void>
  updateNote: (patch: NotePatch) => Promise<void>
  removeNote: (noteId: string) => Promise<void>
  changeFog: (fog: FogOfWarData) => void
  sendChat: (text: string) => void
  rollDice: (dice: string[]) => void
  /** Сохранить состояние расширения в сессии */
  setExtensionState: (extensionId: string, state: unknown) => Promise<void>
  setCombat: (combat: CombatState | null) => Promise<void>
  refreshInvite: () => Promise<void>
}

type TokenPatchLike = Omit<Partial<Token>, 'stats' | 'conditions' | 'hpPercent' | 'tempPercent'> & {
  stats?: Partial<TokenStats> | null
  conditions?: string[]
  hpPercent?: number
  tempPercent?: number
}
function patchToken(
  session: Session | null,
  tokenId: string,
  patch: TokenPatchLike
): Session | null {
  if (!session) return null
  return {
    ...session,
    tokens: session.tokens.map((token) => {
      if (token.id !== tokenId) return token
      const next: Token = { ...token }
      if (patch.name !== undefined) next.name = patch.name
      if (patch.x !== undefined) next.x = patch.x
      if (patch.y !== undefined) next.y = patch.y
      if (patch.width !== undefined) next.width = patch.width
      if (patch.height !== undefined) next.height = patch.height
      if (patch.rotation !== undefined) next.rotation = patch.rotation
      if (patch.hidden !== undefined) next.hidden = patch.hidden
      if (patch.locked !== undefined) next.locked = patch.locked
      if (patch.hideName !== undefined) next.hideName = patch.hideName
      if (patch.stats === null) next.stats = defaultStats()
      else if (patch.stats) next.stats = { ...(next.stats ?? defaultStats()), ...patch.stats }
      if (patch.conditions !== undefined) next.conditions = patch.conditions
      if (patch.hpPercent !== undefined) next.hpPercent = patch.hpPercent
      if (patch.tempPercent !== undefined) next.tempPercent = patch.tempPercent
      return next
    })
  }
}

const DRAW_COLORS = ['#f87171', '#fbbf24', '#34d399', '#38bdf8', '#a78bfa', '#f8fafc']

/** Позиция токена до начала перетаскивания (для отмены одним шагом) */
const tokenDragStart = new Map<string, { x: number; y: number }>()

type PersistedHostUi = Pick<
  HostState,
  | 'tool'
  | 'drawStyle'
  | 'textSize'
  | 'emoji'
  | 'emojiSize'
  | 'fogTool'
  | 'fogBrushSize'
  | 'showFogPreview'
  | 'panels'
  | 'modulePanels'
>

export const useHostStore = create<HostState>()(
  persist<HostState, [], [], PersistedHostUi>(
    (set, get) => {
      const pushUndo = (label: string, undo: () => void): void => {
        set((state) => ({
          undoStack: [...state.undoStack, { id: newId('undo'), label, undo }].slice(-UNDO_LIMIT)
        }))
      }

      /** Локальное применение правки текста без записи в стек отмены */
      const commitTextPatch = (patch: MapTextPatch): void => {
        const session = get().session
        if (session) {
          set({
            session: {
              ...session,
              texts: session.texts.map((text) =>
                text.id === patch.textId
                  ? {
                      ...text,
                      ...(patch.x !== undefined ? { x: patch.x } : {}),
                      ...(patch.y !== undefined ? { y: patch.y } : {}),
                      ...(patch.text !== undefined ? { text: patch.text } : {}),
                      ...(patch.color !== undefined ? { color: patch.color } : {}),
                      ...(patch.fontSize !== undefined ? { fontSize: patch.fontSize } : {})
                    }
                  : text
              )
            }
          })
        }
        void window.hostApi.updateText(patch)
      }

      /** Возврат токена в прежнее состояние без новой записи в стек отмены */
      const restoreToken = (
        tokenId: string,
        data: { x?: number; y?: number; width?: number; height?: number; rotation?: number }
      ): void => {
        set({ session: patchToken(get().session, tokenId, data) })
        void window.hostApi.updateToken({ tokenId, ...data })
      }

      return {
        status: null,
        sessions: [],
        session: null,
        players: [],
        screen: 'sessions',
        busy: false,
        error: null,
        notice: null,
        invite: null,

        tool: 'select',
        drawStyle: { color: DRAW_COLORS[3]!, size: 6 },
        textSize: 24,
        fogTool: 'brush',
        fogBrushSize: 140,
        showFogPreview: true,
        selectedTokenId: null,
        emoji: '😀',
        emojiSize: 48,
        beacons: [],
        undoStack: [],
        panels: {
          chat: true,
          dice: false,
          tokens: true,
          map: false,
          invite: false,
          players: false,
          extensions: false
        },
        modulePanels: {},
        activeMapId: null,
        focusRequest: null,

        setStatus: (status) => set({ status }),
        setScreen: (screen) => set({ screen }),
        setError: (error) => set({ error }),
        setNotice: (notice) => set({ notice }),

        applyServerEvent: (event) => {
          const { session } = get()
          switch (event.type) {
            case 'session:update':
              set({
                session: event.session,
                screen: event.session ? 'table' : 'sessions',
                selectedTokenId: event.session ? get().selectedTokenId : null
              })
              break
            case 'players:update':
              set({ players: event.players })
              break
            case 'token:add':
              if (!session) break
              set({
                session: session.tokens.some((token) => token.id === event.token.id)
                  ? session
                  : { ...session, tokens: [...session.tokens, event.token] }
              })
              break
            case 'token:update':
              set({ session: patchToken(session, event.patch.tokenId, event.patch) })
              break
            case 'token:remove':
              if (!session) break
              set({
                session: {
                  ...session,
                  tokens: session.tokens.filter((token) => token.id !== event.tokenId)
                },
                selectedTokenId:
                  get().selectedTokenId === event.tokenId ? null : get().selectedTokenId
              })
              break
            case 'fog:update':
              if (!session) break
              set({ session: { ...session, fogOfWar: event.fog } })
              break
            case 'drawing:add':
              if (!session) break
              if (session.drawings.some((drawing) => drawing.id === event.drawing.id)) break
              set({ session: { ...session, drawings: [...session.drawings, event.drawing] } })
              break
            case 'drawing:remove':
              if (!session) break
              set({
                session: {
                  ...session,
                  drawings: session.drawings.filter((drawing) => drawing.id !== event.drawingId)
                }
              })
              break
            case 'pointer:show':
              get().addBeacon(event.beacon)
              break
            case 'note:add':
              if (!session) break
              if (session.notes.some((note) => note.id === event.note.id)) break
              set({ session: { ...session, notes: [...session.notes, event.note] } })
              break
            case 'note:update':
              if (!session) break
              set({
                session: {
                  ...session,
                  notes: session.notes.map((note) =>
                    note.id === event.note.id ? event.note : note
                  )
                }
              })
              break
            case 'note:remove':
              if (!session) break
              set({
                session: {
                  ...session,
                  notes: session.notes.filter((note) => note.id !== event.noteId)
                }
              })
              break
            case 'text:add':
              if (!session) break
              if (session.texts.some((text) => text.id === event.text.id)) break
              set({ session: { ...session, texts: [...session.texts, event.text] } })
              break
            case 'text:update':
              if (!session) break
              set({
                session: {
                  ...session,
                  texts: session.texts.map((text) =>
                    text.id === event.text.id ? event.text : text
                  )
                }
              })
              break
            case 'text:remove':
              if (!session) break
              set({
                session: {
                  ...session,
                  texts: session.texts.filter((text) => text.id !== event.textId)
                }
              })
              break
            case 'chat:message':
              if (!session) break
              set({ session: { ...session, chatLog: [...session.chatLog, event.message] } })
              break
            case 'dice:roll':
              if (!session) break
              set({ session: { ...session, rollLog: [...session.rollLog, event.roll] } })
              break
            case 'extension:update':
              if (!session) break
              set({
                session: {
                  ...session,
                  extensionState: {
                    ...session.extensionState,
                    [event.extensionId]: event.state
                  }
                }
              })
              break
            case 'combat:update':
              if (!session) break
              set({ session: { ...session, combat: event.combat } })
              break
            case 'session:closed':
              set({ session: null, screen: 'sessions', players: [], beacons: [], undoStack: [] })
              void get().refreshSessions()
              break
          }
        },

        refreshSessions: async () => {
          try {
            const sessions = await window.hostApi.listSessions()
            set({ sessions })
          } catch (error) {
            set({ error: `Не удалось получить список сессий: ${String(error)}` })
          }
        },

        openSession: async (sessionId) => {
          set({ busy: true, error: null })
          try {
            const session = await window.hostApi.activateSession(sessionId)
            if (session) {
              set({ session, screen: 'table', selectedTokenId: null, undoStack: [], beacons: [] })
              void get().refreshInvite()
            }
          } catch (error) {
            set({ error: `Не удалось открыть сессию: ${String(error)}` })
          } finally {
            set({ busy: false })
          }
        },

        createSession: async (name, description) => {
          set({ busy: true, error: null })
          try {
            const session = await window.hostApi.createSession({ name, description })
            set({ session, screen: 'table', selectedTokenId: null, undoStack: [], beacons: [] })
            await get().refreshSessions()
            void get().refreshInvite()
          } catch (error) {
            set({ error: `Не удалось создать сессию: ${String(error)}` })
          } finally {
            set({ busy: false })
          }
        },

        deleteSession: async (sessionId) => {
          set({ busy: true, error: null })
          try {
            await window.hostApi.deleteSession(sessionId)
            if (get().session?.id === sessionId) {
              set({ session: null, screen: 'sessions', undoStack: [], beacons: [] })
            }
            await get().refreshSessions()
          } catch (error) {
            set({ error: `Не удалось удалить сессию: ${String(error)}` })
          } finally {
            set({ busy: false })
          }
        },

        closeSession: async () => {
          await window.hostApi.activateSession(null)
          set({ session: null, screen: 'sessions', players: [], undoStack: [], beacons: [] })
          await get().refreshSessions()
        },

        setTool: (tool) => set({ tool }),
        setDrawStyle: (style) => set({ drawStyle: { ...get().drawStyle, ...style } }),
        setTextSize: (textSize) => set({ textSize: Math.max(8, Math.min(200, textSize)) }),
        setEmoji: (emoji) => set({ emoji }),
        setEmojiSize: (emojiSize) => set({ emojiSize: Math.max(16, Math.min(200, emojiSize)) }),
        setFogTool: (fogTool) => set({ fogTool }),
        setFogBrushSize: (fogBrushSize) => set({ fogBrushSize }),
        toggleFogPreview: () => set({ showFogPreview: !get().showFogPreview }),
        setSelectedToken: (selectedTokenId) => set({ selectedTokenId }),

        sendPointer: (x, y) => {
          void window.hostApi.sendPointer(x, y)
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
        togglePanel: (panel) => set({ panels: { ...get().panels, [panel]: !get().panels[panel] } }),
        setActiveMap: (activeMapId) => set({ activeMapId }),
        focusMap: (mapId) =>
          set((state) => ({
            focusRequest: { mapId, seq: (state.focusRequest?.seq ?? 0) + 1 }
          })),

        toggleExtension: (extensionId, enabled) => {
          const session = get().session
          const patch: Partial<HostState> = {}
          // Если выключили расширение, активный инструмент из него сбрасываем
          const tool = get().tool
          if (extensionId === 'fog' && !enabled && tool === 'fog') patch.tool = 'select'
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
          // Модуль с панелью открывается при включении и сворачивается при выключении
          const definition = BUILT_IN_EXTENSIONS.find((item) => item.id === extensionId)
          if (definition?.panel) {
            patch.modulePanels = { ...get().modulePanels, [extensionId]: enabled }
          }
          if (session) {
            patch.session = {
              ...session,
              enabledExtensions: { ...session.enabledExtensions, [extensionId]: enabled }
            }
          }
          set(patch)
          if (session) {
            void window.hostApi.updateSession({ setExtensionEnabled: { extensionId, enabled } })
          }
        },

        toggleModulePanel: (extensionId, open) => {
          const next = open ?? !(get().modulePanels[extensionId] ?? false)
          set({ modulePanels: { ...get().modulePanels, [extensionId]: next } })
        },

        updateSessionPatch: async (patch) => {
          try {
            await window.hostApi.updateSession(patch)
          } catch (error) {
            set({ error: `Не удалось сохранить настройки: ${String(error)}` })
          }
        },

        uploadMap: async (file) => {
          set({ error: null, notice: null })
          try {
            let data: ArrayBuffer
            let fileName = file.name
            let converted = ''
            if (isVideoFile(file)) {
              set({ notice: 'Конвертация видео в GIF… 0%' })
              const result = await convertVideoToGif(file, {
                onProgress: (progress) =>
                  set({
                    notice: `Конвертация видео в GIF… ${Math.round(progress * 100)}%`
                  })
              })
              data = await result.blob.arrayBuffer()
              fileName = `${file.name.replace(/\.[^.]+$/, '')}.gif`
              converted = result.trimmed
                ? `Видео обрезано до ${Math.round(result.duration)} с. `
                : ''
            } else {
              data = await file.arrayBuffer()
            }

            const asset = await window.hostApi.addAsset({ fileName, data, kind: 'map' })
            if (!asset) return
            await window.hostApi.updateSession({
              addMap: { imageUrl: asset.relativePath, width: asset.width, height: asset.height }
            })
            set({ notice: `${converted}Карта «${fileName}» добавлена на полотно` })
          } catch (error) {
            set({ error: `Не удалось загрузить карту: ${String(error)}`, notice: null })
          }
        },

        removeMap: async (mapId) => {
          await window.hostApi.updateSession({ removeMapId: mapId })
        },

        clearMap: async () => {
          await window.hostApi.updateSession({ clearMaps: true })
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
          set({ session: patchToken(get().session, tokenId, { x, y }) })
          void window.hostApi.updateToken({ tokenId, x, y })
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
          set({ session: patchToken(get().session, tokenId, data) })
          void window.hostApi.updateToken({ tokenId, ...data })
        },

        updateToken: async (patch) => {
          await window.hostApi.updateToken(patch)
        },

        renameToken: (tokenId, name) => {
          const value = name.trim().slice(0, 80)
          if (!value) return
          set({ session: patchToken(get().session, tokenId, { name: value }) })
          void window.hostApi.updateToken({ tokenId, name: value })
        },

        removeToken: async (tokenId) => {
          await window.hostApi.removeToken(tokenId)
        },

        addTokenFromFile: async (file, x, y) => {
          const session = get().session
          if (!session) return
          set({ error: null })
          try {
            const data = await file.arrayBuffer()
            const name = file.name.replace(/\.[^.]+$/, '')
            const token = await window.hostApi.addToken({
              name,
              x,
              y,
              size: session.settings.gridSize,
              image: { fileName: file.name, data }
            })
            if (token) {
              pushUndo('добавление токена', () => {
                void window.hostApi.removeToken(token.id)
              })
            }
          } catch (error) {
            set({ error: `Не удалось добавить токен: ${String(error)}` })
          }
        },

        addQuickToken: async (name, x, y) => {
          const session = get().session
          if (!session) return null
          const center = worldCenter(session.maps, undefined, session.settings.mapLayout)
          const centerX = x ?? center.x
          const centerY = y ?? center.y
          try {
            const token = await window.hostApi.addToken({
              name: name || 'Токен',
              x: centerX,
              y: centerY,
              size: session.settings.gridSize
            })
            if (token) {
              pushUndo('добавление токена', () => {
                void window.hostApi.removeToken(token.id)
              })
            }
            return token
          } catch (error) {
            set({ error: `Не удалось добавить токен: ${String(error)}` })
            return null
          }
        },

        addDrawing: (drawing) => {
          void window.hostApi.addDrawing(drawing).then((added) => {
            if (!added) return
            pushUndo('рисование', () => {
              void window.hostApi.removeDrawing(added.id)
            })
          })
        },

        addText: (text) => {
          void window.hostApi.addText(text).then((added) => {
            if (!added) return
            pushUndo('текст', () => {
              void window.hostApi.removeText(added.id)
            })
          })
        },

        addNote: async (note) => {
          await window.hostApi.addNote(note)
        },

        updateNote: async (patch) => {
          await window.hostApi.updateNote(patch)
        },

        removeNote: async (noteId) => {
          await window.hostApi.removeNote(noteId)
        },

        updateText: (patch) => {
          const previous = get().session?.texts.find((text) => text.id === patch.textId)
          if (previous) {
            const before: MapTextPatch = {
              textId: previous.id,
              x: previous.x,
              y: previous.y,
              text: previous.text,
              color: previous.color,
              fontSize: previous.fontSize
            }
            pushUndo('правка текста', () => commitTextPatch(before))
          }
          commitTextPatch(patch)
        },

        removeText: (textId) => {
          const session = get().session
          const removed = session?.texts.find((text) => text.id === textId)
          if (removed) {
            pushUndo('удаление текста', () => {
              void window.hostApi.addText({
                x: removed.x,
                y: removed.y,
                text: removed.text,
                color: removed.color,
                fontSize: removed.fontSize
              })
            })
          }
          if (session) {
            set({
              session: { ...session, texts: session.texts.filter((text) => text.id !== textId) }
            })
          }
          void window.hostApi.removeText(textId)
        },

        changeFog: (fog) => {
          const previous = get().session?.fogOfWar
          if (previous) {
            pushUndo('туман войны', () => {
              set({
                session: get().session ? { ...get().session!, fogOfWar: previous } : null
              })
              void window.hostApi.updateFog(previous)
            })
          }
          set({ session: get().session ? { ...get().session!, fogOfWar: fog } : null })
          void window.hostApi.updateFog(fog)
        },

        sendChat: (text) => {
          void window.hostApi.sendChat(text)
        },

        rollDice: (dice) => {
          void window.hostApi.rollDice(dice)
        },

        setExtensionState: async (extensionId, state) => {
          const session = get().session
          if (session) {
            set({
              session: {
                ...session,
                extensionState: { ...session.extensionState, [extensionId]: state }
              }
            })
          }
          await window.hostApi.setExtensionState(extensionId, state)
        },

        setCombat: async (combat) => {
          const session = get().session
          if (session) set({ session: { ...session, combat } })
          await window.hostApi.setCombat(combat)
        },

        refreshInvite: async () => {
          const invite = await window.hostApi.getInvite()
          set({ invite })
        }
      }
    },
    {
      name: 'vtt.gm.ui',
      partialize: (state) => ({
        tool: state.tool,
        drawStyle: state.drawStyle,
        textSize: state.textSize,
        emoji: state.emoji,
        emojiSize: state.emojiSize,
        fogTool: state.fogTool,
        fogBrushSize: state.fogBrushSize,
        showFogPreview: state.showFogPreview,
        panels: state.panels,
        modulePanels: state.modulePanels
      })
    }
  )
)
