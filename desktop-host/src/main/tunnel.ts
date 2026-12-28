import { spawn, type ChildProcess } from 'node:child_process'
import type { TunnelStatus } from '../shared/ipc'

const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
const REGISTERED_PATTERN = /Registered tunnel connection/i
const START_TIMEOUT_MS = 30000
const PROBE_TIMEOUT_MS = 4000

export type TunnelProtocol = 'quic' | 'http2' | 'auto'

/** Текст строки ERR/FTL cloudflared без метки уровня; для подсказок — null */
function describeCloudflaredError(line: string): string | null {
  if (!/(?:^|\s)(?:ERR|FTL)\s/.test(line) || /Failed to fetch features/i.test(line)) {
    return null
  }
  return line.replace(/^\S+\s+(?:ERR|FTL)\s+/, '').slice(0, 400)
}

/**
 * Транспорт cloudflared до сети Cloudflare.
 *
 * По умолчанию quick-туннель cloudflared использует QUIC (UDP/7844) и включает
 * его жёстко: на сетях, где UDP/7844 закрыт (VPN, корпоративный Wi-Fi, многие
 * провайдеры), утилита печатает адрес `*.trycloudflare.com`, но так и не
 * регистрируется на edge и не переключается на HTTP/2. В итоге ссылка выдаётся,
 * однако соединение через неё не проходит. HTTP/2 идёт по TCP/443 и надёжно
 * пробрасывает HTTP и WebSocket, поэтому он и выбран транспортом по умолчанию.
 * При необходимости транспорт можно переопределить: VTT_CLOUDFLARED_PROTOCOL.
 */
export function resolveTunnelProtocol(): TunnelProtocol {
  const raw = process.env['VTT_CLOUDFLARED_PROTOCOL']?.trim().toLowerCase()
  return raw === 'quic' || raw === 'http2' || raw === 'auto' ? raw : 'http2'
}

/**
 * Туннель для удалённых игроков (уточнение 1: «используется туннель,
 * например cloudflared или ngrok; ссылка формируется с учётом адреса туннеля»).
 *
 * Реализован запуск quick-туннеля cloudflared. Если утилита не установлена,
 * Мастер может вставить адрес своего туннеля вручную — ссылка будет
 * сформирована с его учётом.
 */
export class TunnelManager {
  private child: ChildProcess | null = null
  private url: string | null = null
  private error: string | null = null
  private available: boolean | null = null
  /** Edge подтвердил регистрацию туннеля (не только напечатал адрес) */
  private registered = false
  private startPromise: Promise<TunnelStatus> | null = null
  /** Последние строки cloudflared — для понятной ошибки и диагностики */
  private recentLines: string[] = []
  /** Последняя содержательная строка ошибки (не теряется в потоке подсказок) */
  private importantError: string | null = null

  constructor(
    private readonly port: number,
    private readonly onUpdate: () => void
  ) {}

  getStatus(): TunnelStatus {
    return {
      available: this.available === true,
      running: this.child !== null && this.registered && this.url !== null,
      url: this.url,
      error: this.error
    }
  }

  /** Есть ли cloudflared в PATH */
  async checkAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available
    this.available = await new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (value: boolean): void => {
        if (settled) return
        settled = true
        resolve(value)
      }
      try {
        const probe = spawn('cloudflared', ['--version'], {
          stdio: 'ignore',
          windowsHide: true
        })
        probe.on('error', () => finish(false))
        probe.on('close', (code) => finish(code === 0))
        setTimeout(() => {
          probe.kill()
          finish(false)
        }, PROBE_TIMEOUT_MS)
      } catch {
        finish(false)
      }
    })
    return this.available
  }

  start(): Promise<TunnelStatus> {
    if (this.startPromise) return this.startPromise
    if (this.child) return Promise.resolve(this.getStatus())
    this.startPromise = this.launch().finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  private async launch(): Promise<TunnelStatus> {
    this.error = null
    this.url = null
    this.registered = false
    this.recentLines = []
    this.importantError = null

    if (!(await this.checkAvailable())) {
      this.error = 'cloudflared не найден в системе — вставьте адрес туннеля вручную'
      this.onUpdate()
      return this.getStatus()
    }

    const protocol = resolveTunnelProtocol()
    // 127.0.0.1 без DNS-разрешения localhost: сервер слушает и IPv4, и IPv6.
    const target = `http://127.0.0.1:${this.port}`
    console.log(`[tunnel] запуск cloudflared: протокол ${protocol}, цель ${target}`)

    const child = spawn(
      'cloudflared',
      ['tunnel', '--no-autoupdate', '--protocol', protocol, '--url', target],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    )
    this.child = child

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const pending = { stdout: '', stderr: '' }

        function finish(failure?: Error): void {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (failure) reject(failure)
          else resolve()
        }

        const ready = (): void => {
          if (this.child !== child) return
          if (this.url && this.registered) {
            if (!settled) {
              this.error = null
              console.log(`[tunnel] туннель зарегистрирован: ${this.url}`)
              this.onUpdate()
            }
            finish()
          }
        }

        const handleLine = (line: string): void => {
          if (this.child !== child) return
          const text = line.trim()
          if (!text) return
          this.remember(text)

          if (!this.url) {
            const match = URL_PATTERN.exec(text)
            if (match) {
              this.url = match[0]
              console.log(`[tunnel] получен адрес: ${this.url}`)
            }
          }
          if (REGISTERED_PATTERN.test(text)) {
            this.registered = true
            this.error = null
            this.importantError = null
          }
          ready()
        }

        const handleChunk = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
          pending[stream] += chunk.toString()
          let newline = pending[stream].indexOf('\n')
          while (newline >= 0) {
            handleLine(pending[stream].slice(0, newline))
            pending[stream] = pending[stream].slice(newline + 1)
            newline = pending[stream].indexOf('\n')
          }
          // Защита от потока без переводов строк
          if (pending[stream].length > 8192) {
            handleLine(pending[stream])
            pending[stream] = ''
          }
        }

        const flush = (): void => {
          for (const stream of ['stdout', 'stderr'] as const) {
            if (pending[stream]) {
              handleLine(pending[stream])
              pending[stream] = ''
            }
          }
        }

        const timer = setTimeout(() => {
          const detail = this.lastErrorDetail()
          const message = detail
            ? `Туннель не зарегистрировался за ${START_TIMEOUT_MS / 1000} с: ${detail}`
            : `Туннель не зарегистрировался за ${START_TIMEOUT_MS / 1000} с (протокол ${protocol})`
          finish(new Error(message))
        }, START_TIMEOUT_MS)

        child.stdout?.on('data', (chunk: Buffer) => handleChunk('stdout', chunk))
        child.stderr?.on('data', (chunk: Buffer) => handleChunk('stderr', chunk))

        child.on('error', (cause) => {
          if (this.child === child) {
            this.child = null
            this.url = null
            this.registered = false
            this.error = `Ошибка запуска cloudflared: ${cause.message}`
            this.onUpdate()
          }
          finish(new Error(`Ошибка запуска cloudflared: ${cause.message}`))
        })

        child.on('close', (code) => {
          flush()
          if (this.child !== child) {
            // Процесс остановлен вручную (stop) — просто завершаем ожидание
            finish()
            return
          }
          const wasReady = this.registered && this.url !== null
          this.child = null
          this.registered = false

          if (wasReady) {
            // Туннель работал, но процесс неожиданно завершился
            this.url = null
            this.error = this.failureMessage(`Туннель неожиданно завершился (код ${code ?? '—'})`)
            console.error(`[tunnel] ${this.error}`)
            this.dumpRecent()
            this.onUpdate()
            finish()
            return
          }

          this.url = null
          const message = this.failureMessage(`cloudflared завершился (код ${code ?? '—'})`)
          this.error = message
          this.onUpdate()
          finish(new Error(message))
        })
      })
    } catch (cause) {
      // Останавливаем зависший/упавший процесс и отдаём понятную ошибку в UI
      const message = cause instanceof Error ? cause.message : 'Не удалось запустить туннель'
      this.shutdown()
      this.error = message
      console.error(`[tunnel] ${message}`)
      this.dumpRecent()
      this.onUpdate()
    }

    return this.getStatus()
  }

  stop(): TunnelStatus {
    this.shutdown()
    this.error = null
    this.onUpdate()
    return this.getStatus()
  }

  /** Убить процесс туннеля, не меняя текст ошибки */
  private shutdown(): void {
    const child = this.child
    this.child = null
    this.url = null
    this.registered = false
    if (child) {
      try {
        child.kill()
      } catch (error) {
        console.error('[tunnel] не удалось остановить cloudflared:', error)
      }
    }
  }

  private remember(line: string): void {
    const stored = line.slice(0, 1000)
    this.recentLines.push(stored)
    if (this.recentLines.length > 30) this.recentLines.shift()

    const detail = describeCloudflaredError(stored)
    if (
      detail &&
      /error=|failed|timeout|denied|refused|no such host/i.test(detail) &&
      !/Failed to fetch features/i.test(detail)
    ) {
      this.importantError = detail
    }
  }

  /** Последняя содержательная ошибка cloudflared (без строк-подсказок) */
  private lastErrorDetail(): string | null {
    if (this.importantError) return this.importantError
    let fallback: string | null = null
    for (let index = this.recentLines.length - 1; index >= 0; index -= 1) {
      const detail = describeCloudflaredError(this.recentLines[index] ?? '')
      if (detail) {
        if (fallback === null) fallback = detail
        // В общем потоке много строк-подсказок («Please try…», ссылки) — берём
        // именно строку с причиной: error=..., failed..., timeout и т. п.
        if (/error=|failed|timeout|denied|refused|no such host/i.test(detail)) {
          return detail
        }
      }
    }
    return fallback
  }

  private failureMessage(base: string): string {
    const detail = this.lastErrorDetail()
    return detail ? `${base}: ${detail}` : base
  }

  private dumpRecent(): void {
    if (this.recentLines.length === 0) return
    console.error(
      '[tunnel] последние строки cloudflared:\n' + this.recentLines.slice(-20).join('\n')
    )
  }
}
