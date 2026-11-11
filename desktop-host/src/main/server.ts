import { createReadStream } from 'node:fs'
import { stat, readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { Server } from 'socket.io'
import type { Socket } from 'socket.io'
import type {
  ChatMessage,
  ClientToServerEvents,
  CombatState,
  DiceRoll,
  Drawing,
  FogOfWarData,
  MapText,
  Note,
  PlayerInfo,
  PointerBeacon,
  ServerToClientEvents,
  Session,
  SocketData,
  Token,
  TokenPatch
} from '@vtt/shared'
import { isExtensionPlayerWritable } from '@vtt/shared/plugins'
import {
  MAX_CHAT_LOG,
  MAX_DICE_PER_ROLL,
  MAX_ROLL_LOG,
  colorForPlayer,
  diceSides,
  formatDice,
  newId,
  playerCombat,
  rollDice,
  sanitizeConditions,
  sanitizeFog,
  sanitizeStats,
  trimLog,
  worldSize
} from '@vtt/shared/utils'
import type { HostServerEvent, ServerStatus } from '../shared/ipc'
import { getLanIp } from './net'
import { SessionManager } from './session'
import { SessionStorage } from './storage'

type VttSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>

export interface VttServerOptions {
  port: number
  /** Порт, на котором открыт веб-клиент (3001, если хост раздаёт сборку) */
  clientPort: number
  /** Папка собранного веб-клиента (null — хост не раздаёт статику) */
  clientDistDir: string | null
  /** Папка модулей-расширений (например, extensions/troika-initiative) */
  extensionsDir: string | null
  sessionManager: SessionManager
  storage: SessionStorage
  onStatusChange: (status: ServerStatus) => void
  onHostEvent: (event: HostServerEvent) => void
}

export interface VttServer {
  getStatus(): ServerStatus
  getPlayers(): PlayerInfo[]
  /** Полная рассылка состояния (после структурных изменений) */
  broadcastSession(session: Session | null): void
  tokenAdded(token: Token): void
  tokenUpdated(patch: TokenPatch): void
  tokenRemoved(tokenId: string): void
  fogUpdated(fog: FogOfWarData): void
  drawingAdded(drawing: Drawing): void
  /** Удалить рисунок у всех участников (отмена действия) */
  drawingRemoved(drawingId: string): void
  /** Маячок указки Мастера (цвет — как у точки в чате) */
  pointerShown(x: number, y: number): void
  textAdded(text: MapText): void
  textUpdated(text: MapText): void
  textRemoved(textId: string): void
  noteAdded(note: Note): void
  noteUpdated(note: Note): void
  noteRemoved(noteId: string): void
  chatMessage(message: ChatMessage): void
  diceRolled(roll: DiceRoll): void
  /** Состояние боя изменилось (игрокам — без скрытых бойцов) */
  combatUpdated(combat: CombatState | null): void
  /** Состояние расширения изменилось (рассылается игрокам и в окно хоста) */
  extensionUpdated(extensionId: string, state: unknown): void
  /** Сессия закрыта/удалена — игроки получают уведомление */
  sessionClosed(reason: string): void
  stop(): Promise<void>
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm'
}

function mimeFor(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function sanitizePlayerName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().slice(0, 32) : ''
  return name || 'Игрок'
}

function sanitizeColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#f8fafc'
}

function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 12)
}

/** Игроки не должны получать скрытые токены (ТЗ, п.3: GM-only скрытие) */
function playerSession(session: Session): Session {
  return {
    ...session,
    tokens: session.tokens.filter((token) => !token.hidden).map(playerToken),
    combat: playerCombat(session.combat, session.tokens),
    notes: session.notes.filter((note) => note.visibility === 'shared')
  }
}

/** Представление токена для игроков: цифры статов по режиму видимости */
function playerToken(token: Token): Token {
  if (!token.stats || token.stats.visibility === 'hidden') {
    return { ...token, stats: null, hpPercent: undefined, tempPercent: undefined }
  }
  if (token.stats.visibility === 'bar') {
    const percent = token.stats.hpMax > 0 ? token.stats.hp / token.stats.hpMax : 0
    const temp = token.stats.hpMax > 0 ? token.stats.tempHp / token.stats.hpMax : 0
    return {
      ...token,
      stats: null,
      hpPercent: Math.max(0, Math.min(1, percent)),
      tempPercent: Math.max(0, Math.min(1, temp))
    }
  }
  return token
}

/** Патч токена для игроков: без чужих цифр и скрытых статов */
function playerTokenPatch(patch: TokenPatch, token: Token): TokenPatch {
  const result: TokenPatch = {
    tokenId: patch.tokenId,
    ...(patch.x !== undefined ? { x: patch.x } : {}),
    ...(patch.y !== undefined ? { y: patch.y } : {}),
    ...(patch.width !== undefined ? { width: patch.width } : {}),
    ...(patch.height !== undefined ? { height: patch.height } : {}),
    ...(patch.rotation !== undefined ? { rotation: patch.rotation } : {})
  }
  if (patch.hideName !== undefined) result.hideName = token.hideName
  if (patch.conditions !== undefined) result.conditions = token.conditions
  if (patch.stats !== undefined) {
    if (token.stats && token.stats.visibility === 'full') {
      result.stats = { ...token.stats }
    } else {
      result.stats = null
      if (token.stats && token.stats.visibility === 'bar') {
        result.hpPercent =
          token.stats.hpMax > 0 ? Math.max(0, Math.min(1, token.stats.hp / token.stats.hpMax)) : 0
        result.tempPercent =
          token.stats.hpMax > 0
            ? Math.max(0, Math.min(1, token.stats.tempHp / token.stats.hpMax))
            : 0
      }
    }
  }
  return result
}

export function applyTokenPatch(session: Session, patch: TokenPatch): TokenPatch | null {
  const token = session.tokens.find((item) => item.id === patch.tokenId)
  if (!token) return null

  const world = worldSize(session.maps, undefined, session.settings.mapLayout)
  const maxX = world.width > 0 ? world.width : Number.POSITIVE_INFINITY
  const maxY = world.height > 0 ? world.height : Number.POSITIVE_INFINITY
  const result: TokenPatch = { tokenId: token.id }

  if (isFiniteNumber(patch.x)) {
    token.x = clamp(patch.x, 0, maxX)
    result.x = token.x
  }
  if (isFiniteNumber(patch.y)) {
    token.y = clamp(patch.y, 0, maxY)
    result.y = token.y
  }
  if (isFiniteNumber(patch.width)) {
    token.width = clamp(patch.width, 10, 5000)
    result.width = token.width
  }
  if (isFiniteNumber(patch.height)) {
    token.height = clamp(patch.height, 10, 5000)
    result.height = token.height
  }
  if (isFiniteNumber(patch.rotation)) {
    token.rotation = clamp(patch.rotation, -3600, 3600)
    result.rotation = token.rotation
  }
  if (patch.hideName !== undefined) {
    token.hideName = Boolean(patch.hideName)
    result.hideName = token.hideName
  }
  if (patch.stats === null) {
    token.stats = sanitizeStats(null)
    result.stats = { ...token.stats }
  } else if (patch.stats) {
    token.stats = sanitizeStats(patch.stats, token.stats ?? undefined)
    result.stats = { ...token.stats }
  }
  if (patch.conditions !== undefined) {
    token.conditions = sanitizeConditions(patch.conditions)
    result.conditions = [...token.conditions]
  }
  return result
}

/**
 * Socket.io сервер (ТЗ: порт 3001) + HTTP-раздача веб-клиента и изображений
 * сессии. Сервер — источник истины: проверяет роли и сохраняет изменения.
 */
export function startVttServer(options: VttServerOptions): VttServer {
  const {
    port,
    clientPort,
    clientDistDir,
    extensionsDir,
    sessionManager,
    storage,
    onStatusChange,
    onHostEvent
  } = options

  const lanIp = getLanIp()
  const servingClient = Boolean(clientDistDir)

  /** CDN-адрес OBR SDK, который подменяем на локальный адаптер при отдаче app.js */
  const OBR_SDK_URL = 'https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm'

  /**
   * Правки интерфейса модулей при отдаче (файлы на диске не меняются).
   * troika-sheet: в VTT состояние и так общее для сессии, поэтому экспорт,
   * печать, импорт и публикация в «комнату» не нужны — скрываем их.
   */
  const EXTENSION_HTML_PATCHES: Record<string, string> = {
    'troika-sheet': `<style id="vtt-adapter">
#btnPublish, #btnPrint, #btnExport, #btnImport, #btnLink { display: none !important; }
.toolbar-right { display: none !important; }
</style>`
  }

  const status = (): ServerStatus => ({
    port,
    listening: httpServer.listening,
    clients: io.engine.clientsCount,
    lanIp,
    clientPort,
    servingClient
  })

  const notifyStatus = (): void => {
    onStatusChange(status())
  }

  async function serveFile(
    res: ServerResponse,
    filePath: string,
    cacheControl: string,
    req?: IncomingMessage
  ): Promise<void> {
    const info = await stat(filePath)
    if (!info.isFile()) {
      res.writeHead(404)
      res.end('Not found')
      return
    }

    const type = mimeFor(filePath)
    const headers: Record<string, string | number> = {
      'Content-Type': type,
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
      'Accept-Ranges': 'bytes'
    }
    if (type === 'application/pdf') headers['Content-Disposition'] = 'inline'

    const range = req?.headers.range
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match) {
        const start = match[1] ? Number(match[1]) : 0
        const end = match[2] ? Number(match[2]) : info.size - 1
        if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < info.size) {
          const safeEnd = Math.min(end, info.size - 1)
          res.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${start}-${safeEnd}/${info.size}`,
            'Content-Length': safeEnd - start + 1
          })
          createReadStream(filePath, { start, end: safeEnd }).pipe(res)
          return
        }
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` })
        res.end()
        return
      }
    }

    res.writeHead(200, {
      ...headers,
      'Content-Length': info.size
    })
    createReadStream(filePath).pipe(res)
  }

  async function serveSessionAsset(
    res: ServerResponse,
    sessionId: string,
    relativePath: string,
    req?: IncomingMessage
  ): Promise<void> {
    const filePath = storage.resolveAssetPath(sessionId, relativePath)
    if (!filePath) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }
    try {
      await serveFile(res, filePath, 'public, max-age=31536000, immutable', req)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  }

  async function serveExtension(res: ServerResponse, pathname: string): Promise<void> {
    if (!extensionsDir) {
      res.writeHead(404)
      res.end('Not found')
      return
    }

    const rest = pathname.slice('/extensions/'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    const name = rest.slice(0, slash)
    const relativePath = rest.slice(slash + 1)
    const root = resolve(extensionsDir)
    const filePath = resolve(root, name, relativePath)
    if (!filePath.startsWith(root + sep)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    try {
      const info = await stat(filePath)
      if (!info.isFile()) throw new Error('not a file')

      let body: string | Buffer
      if (relativePath.endsWith('app.js')) {
        // Исходники расширения не меняем: подменяем только URL импорта SDK
        const source = await readFile(filePath, 'utf-8')
        body = source.split(OBR_SDK_URL).join(`/extensions/${name}/obr-shim.js`)
      } else if (relativePath === 'index.html' && EXTENSION_HTML_PATCHES[name]) {
        // Скрываем ненужные в VTT кнопки, не меняя исходный index.html
        const source = await readFile(filePath, 'utf-8')
        body = source.replace('</head>', `${EXTENSION_HTML_PATCHES[name]}</head>`)
      } else {
        body = await readFile(filePath)
      }

      res.writeHead(200, {
        'Content-Type': mimeFor(filePath),
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  }

  async function serveClient(res: ServerResponse, pathname: string): Promise<void> {
    if (!clientDistDir) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>VTT — сервер Мастера</title></head>
<body style="background:#1a1a1a;color:#e5e7eb;font-family:system-ui,sans-serif;padding:40px;line-height:1.5">
  <h1>VTT — сервер Мастера работает</h1>
  <p>Веб-клиент не собран. Запустите <code style="background:#27272a;padding:2px 6px;border-radius:4px">npm run dev:client</code>
  и откройте <code style="background:#27272a;padding:2px 6px;border-radius:4px">http://localhost:5173/?session=&lt;id&gt;</code>,
  либо соберите клиент командой <code style="background:#27272a;padding:2px 6px;border-radius:4px">npm run build</code>.</p>
</body></html>`)
      return
    }

    const root = resolve(clientDistDir)
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const candidate = resolve(root, relative)
    if (candidate !== root && !candidate.startsWith(root + sep)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    try {
      await serveFile(res, candidate, 'no-cache')
    } catch {
      // SPA-фолбэк: любой неизвестный путь без расширения отдаёт index.html
      if (extname(pathname) === '') {
        try {
          await serveFile(res, resolve(root, 'index.html'), 'no-cache')
          return
        } catch {
          // ниже 404
        }
      }
      res.writeHead(404)
      res.end('Not found')
    }
  }

  async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = req.url ?? '/'
    // Запросы Socket.io обрабатывает сам сервер socket.io
    if (rawUrl.startsWith('/socket.io')) return

    let url: URL
    try {
      url = new URL(rawUrl, `http://${req.headers.host ?? `localhost:${port}`}`)
    } catch {
      res.writeHead(400)
      res.end('Bad request')
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end('Method not allowed')
      return
    }

    let pathname: string
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      res.writeHead(400)
      res.end('Bad request')
      return
    }

    if (pathname.startsWith('/session-assets/')) {
      const rest = pathname.slice('/session-assets/'.length)
      const slash = rest.indexOf('/')
      if (slash <= 0) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      const sessionId = rest.slice(0, slash)
      const relativePath = rest.slice(slash + 1)
      await serveSessionAsset(res, sessionId, relativePath, req)
      return
    }

    if (pathname.startsWith('/extensions/')) {
      await serveExtension(res, pathname)
      return
    }

    if (pathname === '/api/health') {
      const session = sessionManager.getActive()
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      })
      res.end(
        JSON.stringify({
          ok: true,
          sessionId: session?.id ?? null,
          players: session ? (playersBySession.get(session.id)?.size ?? 0) : 0
        })
      )
      return
    }

    await serveClient(res, pathname)
  }

  const httpServer = createServer((req, res) => {
    void handleHttp(req, res).catch((error) => {
      console.error('[server] ошибка HTTP-обработчика:', error)
      if (!res.headersSent) {
        res.writeHead(500)
        res.end('Internal server error')
      }
    })
  })

  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    SocketData
  >(httpServer, {
    cors: { origin: '*' },
    serveClient: false,
    pingTimeout: 20000,
    maxHttpBufferSize: 5e6
  })

  /** sessionId -> socketId -> участник */
  const playersBySession = new Map<string, Map<string, PlayerInfo>>()

  const playersOf = (sessionId: string): PlayerInfo[] => [
    ...(playersBySession.get(sessionId)?.values() ?? [])
  ]

  const broadcastPlayers = (sessionId: string): void => {
    const players = playersOf(sessionId)
    io.to(sessionId).emit('players:update', players)
    if (sessionId === sessionManager.getActive()?.id) {
      onHostEvent({ type: 'players:update', players })
    }
  }

  const addPlayer = (sessionId: string, socketId: string, player: PlayerInfo): void => {
    const map = playersBySession.get(sessionId) ?? new Map<string, PlayerInfo>()
    map.set(socketId, player)
    playersBySession.set(sessionId, map)
  }

  const removePlayer = (sessionId: string, socketId: string): void => {
    const map = playersBySession.get(sessionId)
    if (!map) return
    map.delete(socketId)
    if (map.size === 0) playersBySession.delete(sessionId)
  }

  /** Активная сессия, к которой реально подключён этот сокет */
  const socketSession = (socket: VttSocket): Session | null => {
    const session = sessionManager.getActive()
    if (!session || socket.data.sessionId !== session.id) return null
    return session
  }

  const emitError = (socket: VttSocket, message: string): void => {
    socket.emit('error:message', { message })
  }

  /** Маячок указки в допустимых пределах полотна */
  const createBeacon = (
    session: Session,
    userId: string,
    userName: string,
    x: number,
    y: number
  ): PointerBeacon => {
    const world = worldSize(session.maps, undefined, session.settings.mapLayout)
    const maxX = world.width > 0 ? world.width : 10000
    const maxY = world.height > 0 ? world.height : 10000
    return {
      id: newId('ptr'),
      userId,
      userName,
      color: colorForPlayer(userId),
      x: clamp(isFiniteNumber(x) ? x : 0, 0, maxX),
      y: clamp(isFiniteNumber(y) ? y : 0, 0, maxY),
      createdAt: Date.now()
    }
  }

  io.on('connection', (socket) => {
    console.log(`[server] подключение: ${socket.id}`)
    notifyStatus()

    socket.on('client:join', (data, ack) => {
      const session = sessionManager.getActive()
      if (!session) {
        ack?.({
          ok: false,
          sessionId: data?.sessionId ?? '',
          players: 0,
          error: 'Мастер ещё не открыл сессию'
        })
        return
      }
      if (data?.sessionId !== session.id) {
        ack?.({
          ok: false,
          sessionId: data?.sessionId ?? '',
          players: 0,
          error: 'Сессия не найдена или уже закрыта'
        })
        return
      }

      // Переход из предыдущей сессии
      const previous = socket.data.sessionId
      if (previous && previous !== session.id) {
        void socket.leave(previous)
        removePlayer(previous, socket.id)
        broadcastPlayers(previous)
      }

      socket.data.sessionId = session.id
      socket.data.playerName = sanitizePlayerName(data.playerName)
      socket.data.role = 'player'
      socket.data.color = colorForPlayer(`${socket.id}:${socket.data.playerName}`)

      void socket.join(session.id)

      addPlayer(session.id, socket.id, {
        id: socket.id,
        name: socket.data.playerName,
        role: 'player',
        color: socket.data.color
      })

      const players = playersOf(session.id).length
      console.log(
        `[server] «${socket.data.playerName}» вошёл в сессию ${session.id} (игроков: ${players})`
      )

      ack?.({ ok: true, sessionId: session.id, players })
      socket.emit('session:update', playerSession(session))
      broadcastPlayers(session.id)
      notifyStatus()
    })

    socket.on('session:request', () => {
      const session = socketSession(socket)
      if (!session) {
        emitError(socket, 'Сначала подключитесь к сессии')
        return
      }
      socket.emit('session:update', playerSession(session))
      socket.emit('players:update', playersOf(session.id))
    })

    socket.on('token:move', (data) => {
      handleTokenPatch(socket, {
        tokenId: data?.tokenId ?? '',
        x: data?.x,
        y: data?.y
      })
    })

    socket.on('token:update', (data) => {
      handleTokenPatch(socket, data ?? { tokenId: '' })
    })

    function handleTokenPatch(socket: VttSocket, patch: TokenPatch): void {
      const session = socketSession(socket)
      if (!session || !patch.tokenId) return
      const token = session.tokens.find((item) => item.id === patch.tokenId)
      if (!token) return

      // Игрок не может трогать скрытые и закреплённые токены
      if (socket.data.role === 'player' && (token.hidden || token.locked)) return
      // Статы и состояния меняет только Мастер через IPC
      if (
        socket.data.role === 'player' &&
        (patch.stats !== undefined ||
          patch.conditions !== undefined ||
          patch.hideName !== undefined)
      ) {
        return
      }

      let result: TokenPatch | null = null
      sessionManager.updateSilent((current) => {
        result = applyTokenPatch(current, patch)
      })
      if (!result) return

      io.to(session.id).emit('token:update', result)
      console.log(`[server] token:update ${patch.tokenId} от ${socket.data.playerName}`)
      onHostEvent({ type: 'token:update', patch: result })
    }

    socket.on('chat:send', (data) => {
      const session = socketSession(socket)
      if (!session) return
      const text = typeof data?.text === 'string' ? data.text.slice(0, 2000).trim() : ''
      if (!text) return

      const message: ChatMessage = {
        id: newId('msg'),
        userId: socket.id,
        userName: socket.data.playerName ?? 'Игрок',
        text,
        timestamp: Date.now()
      }
      sessionManager.updateSilent((current) => {
        current.chatLog = trimLog([...current.chatLog, message], MAX_CHAT_LOG)
      })
      io.to(session.id).emit('chat:message', message)
      onHostEvent({ type: 'chat:message', message })
    })

    socket.on('dice:roll', (data) => {
      const session = socketSession(socket)
      if (!session) return
      const dice = Array.isArray(data?.dice)
        ? data.dice
            .slice(0, MAX_DICE_PER_ROLL)
            .filter((die): die is string => typeof die === 'string' && diceSides(die) !== null)
        : []
      if (dice.length === 0) {
        emitError(socket, 'Некорректный набор кубиков')
        return
      }

      const { results, total } = rollDice(dice)
      const roll: DiceRoll = {
        id: newId('roll'),
        userId: socket.id,
        userName: socket.data.playerName ?? 'Игрок',
        dice,
        results,
        total,
        timestamp: Date.now()
      }
      // Результат броска дублируется в чат (ТЗ, п.6: «Отображение результата в чате»)
      const message: ChatMessage = {
        id: newId('msg'),
        userId: socket.id,
        userName: roll.userName,
        text: `🎲 ${formatDice(dice)} → ${results.join(' + ')} = ${total}`,
        timestamp: roll.timestamp
      }
      sessionManager.updateSilent((current) => {
        current.rollLog = trimLog([...current.rollLog, roll], MAX_ROLL_LOG)
        current.chatLog = trimLog([...current.chatLog, message], MAX_CHAT_LOG)
      })
      io.to(session.id).emit('dice:roll', roll)
      io.to(session.id).emit('chat:message', message)
      console.log(`[server] бросок ${dice.join('+')} = ${total} (${socket.data.playerName})`)
      onHostEvent({ type: 'dice:roll', roll })
      onHostEvent({ type: 'chat:message', message })
    })

    socket.on('pointer:ping', (data) => {
      const session = socketSession(socket)
      if (!session) return
      const now = Date.now()
      // Антифлуд: при удержании указки клиент шлёт маячок не чаще ~60 мс
      if (socket.data.lastPointerAt && now - socket.data.lastPointerAt < 40) return
      socket.data.lastPointerAt = now

      const beacon = createBeacon(
        session,
        socket.id,
        socket.data.playerName ?? 'Игрок',
        data?.x,
        data?.y
      )
      io.to(session.id).emit('pointer:show', beacon)
      onHostEvent({ type: 'pointer:show', beacon })
    })

    socket.on('extension:update', (data) => {
      const session = socketSession(socket)
      if (!session) return
      const extensionId = typeof data?.extensionId === 'string' ? data.extensionId : ''
      // Игроки пишут только в модули, явно разрешившие это (например, лист персонажа)
      if (!extensionId || !isExtensionPlayerWritable(extensionId)) return

      let size: number
      try {
        size = JSON.stringify(data.state ?? null).length
      } catch {
        return
      }
      // Листы с портретами (data URL) заметно больше обычных модулей.
      if (size > 1_500_000) {
        emitError(socket, 'Слишком большой объём данных модуля')
        return
      }

      sessionManager.updateSilent((current) => {
        current.extensionState = { ...current.extensionState, [extensionId]: data.state }
      })
      io.to(session.id).emit('extension:update', { extensionId, state: data.state })
      onHostEvent({ type: 'extension:update', extensionId, state: data.state })
    })

    socket.on('drawing:add', (data, ack) => {
      const session = socketSession(socket)
      if (!session) return
      if (!data || !Array.isArray(data.points)) return
      const points = data.points.filter(isFiniteNumber).slice(0, 20000)
      if (points.length < 4) return

      const drawing: Drawing = {
        id: newId('drw'),
        tool: data.tool === 'eraser' ? 'eraser' : 'pencil',
        color: sanitizeColor(data.color),
        size: clamp(isFiniteNumber(data.size) ? data.size : 4, 1, 200),
        points,
        authorId: socket.id,
        authorName: socket.data.playerName ?? 'Игрок',
        createdAt: Date.now()
      }
      sessionManager.updateSilent((current) => {
        current.drawings = [...current.drawings, drawing]
      })
      io.to(session.id).emit('drawing:add', drawing)
      onHostEvent({ type: 'drawing:add', drawing })
      ack?.(drawing)
    })

    socket.on('drawing:remove', (data) => {
      const session = socketSession(socket)
      if (!session || !data || typeof data.drawingId !== 'string') return
      const drawing = session.drawings.find((item) => item.id === data.drawingId)
      if (!drawing) return
      // Игрок отменяет только свой рисунок; Мастер (через IPC) — любой
      if (socket.data.role !== 'gm' && drawing.authorId !== socket.id) {
        emitError(socket, 'Можно отменять только свои действия')
        return
      }
      sessionManager.updateSilent((current) => {
        current.drawings = current.drawings.filter((item) => item.id !== data.drawingId)
      })
      io.to(session.id).emit('drawing:remove', { drawingId: data.drawingId })
      onHostEvent({ type: 'drawing:remove', drawingId: data.drawingId })
    })

    socket.on('note:add', (data) => {
      const session = socketSession(socket)
      if (!session || !data) return
      const title = String(data.title ?? '')
        .trim()
        .slice(0, 200)
      const body = String(data.body ?? '').slice(0, 50000)
      if (!title && !body.trim()) return
      // Игроки создают только общие заметки; GM-заметки — через IPC Мастера
      if (socket.data.role === 'player' && data.visibility === 'gm') return
      const note: Note = {
        id: newId('note'),
        title: title || 'Без названия',
        body,
        authorId: socket.id,
        authorName: socket.data.playerName ?? 'Игрок',
        visibility: 'shared',
        tags: sanitizeTags(data.tags),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...(data.pdf &&
        typeof data.pdf.documentId === 'string' &&
        isFiniteNumber(data.pdf.page) &&
        data.pdf.page > 0
          ? { pdf: { documentId: data.pdf.documentId, page: Math.round(data.pdf.page) } }
          : {})
      }
      sessionManager.updateSilent((current) => {
        current.notes.push(note)
      })
      io.to(session.id).emit('note:add', note)
      onHostEvent({ type: 'note:add', note })
    })

    socket.on('note:update', (data) => {
      const session = socketSession(socket)
      if (!session || !data || typeof data.noteId !== 'string') return
      const existing = session.notes.find((item) => item.id === data.noteId)
      if (!existing || existing.visibility === 'gm') return
      const updated: Note = {
        ...existing,
        title:
          typeof data.title === 'string'
            ? data.title.slice(0, 200) || 'Без названия'
            : existing.title,
        body: typeof data.body === 'string' ? data.body.slice(0, 50000) : existing.body,
        visibility: 'shared',
        tags: data.tags !== undefined ? sanitizeTags(data.tags) : existing.tags,
        updatedAt: Date.now(),
        ...(data.pdf === null ? { pdf: undefined } : {}),
        ...(data.pdf && typeof data.pdf.documentId === 'string' && isFiniteNumber(data.pdf.page)
          ? {
              pdf: { documentId: data.pdf.documentId, page: Math.max(1, Math.round(data.pdf.page)) }
            }
          : {})
      }
      sessionManager.updateSilent((current) => {
        current.notes = current.notes.map((item) => (item.id === updated.id ? updated : item))
      })
      io.to(session.id).emit('note:update', updated)
      onHostEvent({ type: 'note:update', note: updated })
    })

    socket.on('note:remove', (data) => {
      const session = socketSession(socket)
      if (!session || !data || typeof data.noteId !== 'string') return
      const existing = session.notes.find((item) => item.id === data.noteId)
      if (!existing || existing.visibility === 'gm') return
      sessionManager.updateSilent((current) => {
        current.notes = current.notes.filter((item) => item.id !== data.noteId)
      })
      io.to(session.id).emit('note:remove', { noteId: data.noteId })
      onHostEvent({ type: 'note:remove', noteId: data.noteId })
    })

    socket.on('text:add', (data, ack) => {
      const session = socketSession(socket)
      if (!session || !data) return
      const value = String(data.text ?? '').slice(0, 1000)
      if (!value.trim()) return

      const text: MapText = {
        id: newId('txt'),
        x: clamp(isFiniteNumber(data.x) ? data.x : 0, -100000, 100000),
        y: clamp(isFiniteNumber(data.y) ? data.y : 0, -100000, 100000),
        text: value,
        color: sanitizeColor(data.color),
        fontSize: clamp(isFiniteNumber(data.fontSize) ? data.fontSize : 24, 8, 200),
        authorId: socket.id,
        authorName: socket.data.playerName ?? 'Игрок',
        createdAt: Date.now()
      }
      sessionManager.updateSilent((current) => {
        current.texts = [...current.texts, text]
      })
      io.to(session.id).emit('text:add', text)
      onHostEvent({ type: 'text:add', text })
      ack?.(text)
    })

    socket.on('text:update', (data) => {
      const session = socketSession(socket)
      if (!session || !data || typeof data.textId !== 'string') return
      const existing = session.texts.find((item) => item.id === data.textId)
      if (!existing) return
      if (socket.data.role !== 'gm' && existing.authorId !== socket.id) {
        emitError(socket, 'Можно менять только свой текст')
        return
      }
      const value = data.text !== undefined ? String(data.text).slice(0, 1000) : existing.text
      if (!value.trim()) return

      const updated: MapText = {
        ...existing,
        x: isFiniteNumber(data.x) ? clamp(data.x, -100000, 100000) : existing.x,
        y: isFiniteNumber(data.y) ? clamp(data.y, -100000, 100000) : existing.y,
        text: value,
        color: data.color !== undefined ? sanitizeColor(data.color) : existing.color,
        fontSize: isFiniteNumber(data.fontSize) ? clamp(data.fontSize, 8, 200) : existing.fontSize
      }
      sessionManager.updateSilent((current) => {
        current.texts = current.texts.map((item) => (item.id === updated.id ? updated : item))
      })
      io.to(session.id).emit('text:update', updated)
      onHostEvent({ type: 'text:update', text: updated })
    })

    socket.on('text:remove', (data) => {
      const session = socketSession(socket)
      if (!session || !data || typeof data.textId !== 'string') return
      const existing = session.texts.find((item) => item.id === data.textId)
      if (!existing) return
      if (socket.data.role !== 'gm' && existing.authorId !== socket.id) {
        emitError(socket, 'Можно удалять только свой текст')
        return
      }
      sessionManager.updateSilent((current) => {
        current.texts = current.texts.filter((item) => item.id !== data.textId)
      })
      io.to(session.id).emit('text:remove', { textId: data.textId })
      onHostEvent({ type: 'text:remove', textId: data.textId })
    })

    socket.on('fog:update', (data) => {
      const session = socketSession(socket)
      if (!session) return
      // Туман войны меняет только Мастер (уточнение 7: GM-only проверка на сервере)
      if (socket.data.role !== 'gm') {
        emitError(socket, 'Туман войны может менять только Мастер')
        return
      }
      const fog = sanitizeFog(data)
      if (!fog) return
      sessionManager.updateSilent((current) => {
        current.fogOfWar = fog
      })
      io.to(session.id).emit('fog:update', fog)
      onHostEvent({ type: 'fog:update', fog })
    })

    socket.on('disconnect', (reason) => {
      const sessionId = socket.data.sessionId
      if (sessionId) {
        removePlayer(sessionId, socket.id)
        broadcastPlayers(sessionId)
      }
      console.log(`[server] отключение: ${socket.id} (${reason})`)
      notifyStatus()
    })
  })

  httpServer.listen(port, () => {
    console.log(`[server] Socket.IO сервер запущен: http://0.0.0.0:${port}`)
    console.log(`[server] локальная сеть: http://${lanIp}:${clientPort}`)
    if (servingClient) console.log(`[server] веб-клиент раздаётся с этого же сервера`)
    notifyStatus()
  })

  httpServer.on('error', (error) => {
    console.error('[server] ошибка HTTP-сервера:', error.message)
    notifyStatus()
  })

  const vttServer: VttServer = {
    getStatus: status,
    getPlayers: () => {
      const session = sessionManager.getActive()
      return session ? playersOf(session.id) : []
    },
    broadcastSession(session) {
      if (!session) return
      io.to(session.id).emit('session:update', playerSession(session))
    },
    tokenAdded(token) {
      const session = sessionManager.getActive()
      if (!session) return
      if (!token.hidden) io.to(session.id).emit('token:add', playerToken(token))
      onHostEvent({ type: 'token:add', token })
    },
    tokenUpdated(patch) {
      const session = sessionManager.getActive()
      if (!session) return
      const token = session.tokens.find((item) => item.id === patch.tokenId)
      if (token) io.to(session.id).emit('token:update', playerTokenPatch(patch, token))
      onHostEvent({ type: 'token:update', patch })
    },
    tokenRemoved(tokenId) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('token:remove', { tokenId })
      onHostEvent({ type: 'token:remove', tokenId })
    },
    fogUpdated(fog) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('fog:update', fog)
      onHostEvent({ type: 'fog:update', fog })
    },
    drawingAdded(drawing) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('drawing:add', drawing)
      onHostEvent({ type: 'drawing:add', drawing })
    },
    drawingRemoved(drawingId) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('drawing:remove', { drawingId })
      onHostEvent({ type: 'drawing:remove', drawingId })
    },
    pointerShown(x, y) {
      const session = sessionManager.getActive()
      if (!session) return
      const beacon = createBeacon(session, 'gm', 'Мастер', x, y)
      io.to(session.id).emit('pointer:show', beacon)
      onHostEvent({ type: 'pointer:show', beacon })
    },
    textAdded(text) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('text:add', text)
      onHostEvent({ type: 'text:add', text })
    },
    textUpdated(text) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('text:update', text)
      onHostEvent({ type: 'text:update', text })
    },
    textRemoved(textId) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('text:remove', { textId })
      onHostEvent({ type: 'text:remove', textId })
    },
    noteAdded(note) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('note:add', note)
      onHostEvent({ type: 'note:add', note })
    },
    noteUpdated(note) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('note:update', note)
      onHostEvent({ type: 'note:update', note })
    },
    noteRemoved(noteId) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('note:remove', { noteId })
      onHostEvent({ type: 'note:remove', noteId })
    },
    chatMessage(message) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('chat:message', message)
      onHostEvent({ type: 'chat:message', message })
    },
    diceRolled(roll) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('dice:roll', roll)
      onHostEvent({ type: 'dice:roll', roll })
    },
    extensionUpdated(extensionId, state) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('extension:update', { extensionId, state })
      onHostEvent({ type: 'extension:update', extensionId, state })
    },
    combatUpdated(combat) {
      const session = sessionManager.getActive()
      if (!session) return
      io.to(session.id).emit('combat:update', {
        combat: playerCombat(combat, session.tokens)
      })
      onHostEvent({ type: 'combat:update', combat })
    },
    sessionClosed(reason) {
      const session = sessionManager.getActive()
      const rooms = new Set<string>()
      if (session) rooms.add(session.id)
      for (const sessionId of playersBySession.keys()) rooms.add(sessionId)
      for (const room of rooms) {
        io.to(room).emit('session:closed', { reason })
        // Сокеты покидают комнату: после закрытия сессии нужен повторный вход
        io.in(room).socketsLeave(room)
      }
      playersBySession.clear()
      onHostEvent({ type: 'session:closed', reason })
      notifyStatus()
    },
    async stop() {
      await new Promise<void>((resolveStop) => {
        io.close(() => resolveStop())
      })
      await new Promise<void>((resolveStop) => {
        if (!httpServer.listening) {
          resolveStop()
          return
        }
        httpServer.close(() => resolveStop())
      })
    }
  }

  return vttServer
}
