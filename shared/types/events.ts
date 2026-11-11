import type {
  Drawing,
  DrawingInput,
  FogOfWarData,
  MapText,
  MapTextInput,
  MapTextPatch,
  TokenPatch
} from './map'
import type { Note, NoteInput, NotePatch } from './note'
import type { ChatMessage, DiceRoll, PlayerInfo, Session } from './session'
import type { Token } from './token'
import type { CombatState } from './combat'

/** Обновление состояния расширения (модуля) сессии */
export interface ExtensionUpdateData {
  extensionId: string
  state: unknown
}

/**
 * Маячок указки: временная метка на карте, которую видят все участники.
 * Цвет совпадает с точкой автора в чате (`colorForPlayer(userId)`).
 */
export interface PointerBeacon {
  id: string
  userId: string
  userName: string
  color: string
  /** Координаты в пикселях мирового полотна */
  x: number
  y: number
  createdAt: number
}

/** Координаты клика указкой (мировое полотно) */
export interface PointerPingData {
  x: number
  y: number
}

/** Удаление рисунка (отмена действия автора или Мастера) */
export interface DrawingRemoveData {
  drawingId: string
}

/** Аргументы событий (ТЗ, «WebSocket события (API)») */

export interface ClientJoinData {
  sessionId: string
  playerName: string
}

export interface ClientJoinAck {
  ok: boolean
  sessionId: string
  /** Число игроков в сессии (включая этого) */
  players: number
  /** Причина отказа, если ok === false */
  error?: string
}

/** Совместимый с ТЗ вариант обновления токена */
export interface TokenUpdateData {
  tokenId: string
  x: number
  y: number
  rotation?: number
}

export interface TokenMoveData {
  tokenId: string
  x: number
  y: number
}

export interface ChatSendData {
  text: string
}

/** ТЗ: 'chat:message' -> { userId, text, timestamp } (+ имя отправителя) */
export type ChatMessageData = Omit<ChatMessage, 'id'>

export interface DiceRollRequestData {
  /** Например: ['d20', 'd6'] */
  dice: string[]
}

/** ТЗ: 'dice:roll' -> { userId, dice, results, total } (+ имя и время) */
export type DiceRollResultData = Omit<DiceRoll, 'id'>

/** События Server -> Host/Client */
export interface ServerToClientEvents {
  'session:update': (session: Session) => void
  /** Сессия закрыта/удалена Мастером */
  'session:closed': (data: { reason: string }) => void
  'players:update': (players: PlayerInfo[]) => void
  'token:update': (data: TokenPatch) => void
  'token:add': (token: Token) => void
  'token:remove': (data: { tokenId: string }) => void
  'fog:update': (fog: FogOfWarData) => void
  'drawing:add': (drawing: Drawing) => void
  'drawing:remove': (data: DrawingRemoveData) => void
  'text:add': (text: MapText) => void
  'text:update': (text: MapText) => void
  'text:remove': (data: { textId: string }) => void
  'note:add': (note: Note) => void
  'note:update': (note: Note) => void
  'note:remove': (data: { noteId: string }) => void
  'chat:message': (data: ChatMessageData) => void
  'dice:roll': (data: DiceRollResultData) => void
  /** Состояние расширения изменил Мастер */
  'extension:update': (data: ExtensionUpdateData) => void
  /** Состояние боя изменилось (игрокам — без скрытых бойцов) */
  'combat:update': (data: { combat: CombatState | null }) => void
  /** Маячок указки от любого участника */
  'pointer:show': (beacon: PointerBeacon) => void
  /** Ошибка/отказ в операции (например, GM-only действие от игрока) */
  'error:message': (data: { message: string }) => void
}

/** События Client -> Host */
export interface ClientToServerEvents {
  'client:join': (data: ClientJoinData, ack?: (res: ClientJoinAck) => void) => void
  /** Запрос состояния; ответ — событие 'session:update' */
  'session:request': () => void
  /** Сохранить состояние модуля (только модули с playerWritable) */
  'extension:update': (data: ExtensionUpdateData) => void
  /** Перемещение токена (двигать может любой участник — уточнение 4) */
  'token:move': (data: TokenMoveData) => void
  /** Перемещение/размер/поворот токена */
  'token:update': (data: TokenPatch) => void
  'chat:send': (data: ChatSendData) => void
  'dice:roll': (data: DiceRollRequestData) => void
  /** Рисовать может любой участник (ТЗ, п.5) */
  'drawing:add': (data: DrawingInput, ack?: (drawing: Drawing) => void) => void
  /** Удалить свой рисунок (отмена действия) */
  'drawing:remove': (data: DrawingRemoveData) => void
  /** Текстовые заметки: добавлять может любой, править — автор или Мастер */
  'text:add': (data: MapTextInput, ack?: (text: MapText) => void) => void
  'text:update': (data: MapTextPatch) => void
  'text:remove': (data: { textId: string }) => void
  /** Заметки: общие и GM-заметки; игроки видят только shared */
  'note:add': (data: NoteInput) => void
  'note:update': (data: NotePatch) => void
  'note:remove': (data: { noteId: string }) => void
  /** Туман войны меняет только GM (проверка роли на сервере) */
  'fog:update': (fog: FogOfWarData) => void
  /** Маячок указки (может ставить любой участник) */
  'pointer:ping': (data: PointerPingData) => void
}

/** Данные сокета, назначаемые при подключении/входе в сессию */
export interface SocketData {
  sessionId?: string
  playerName?: string
  /** GM — всегда хост через десктопное приложение (уточнение 7) */
  role?: 'gm' | 'player'
  color?: string
  /** Время последнего маячка — простой антифлуд */
  lastPointerAt?: number
}
