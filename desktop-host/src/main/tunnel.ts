import { spawn, type ChildProcess } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { devNull } from 'node:os'
import type { TunnelStatus } from '../shared/ipc'

const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
const REGISTERED_PATTERN = /Registered tunnel connection/i
const CLOUDFLARED_EDGE_ERROR = /edge discovery: error looking up Cloudflare edge IPs/i
const SSH_ERROR_PATTERN =
  /permission denied|host key verification failed|connection refused|connection timed out|operation timed out|no route to host|could not resolve hostname|connection closed|connection reset/i
const START_TIMEOUT_MS = 30000
const DNS_VERIFY_TIMEOUT_MS = 15000
const DNS_POLL_INTERVAL_MS = 1000
const HEALTH_TIMEOUT_MS = 5000
const PROBE_TIMEOUT_MS = 4000

export type TunnelProtocol = 'quic' | 'http2' | 'auto'
export type TunnelProvider = 'cloudflared' | 'localhost.run' | 'tunnl.gg'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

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
 * Порядок провайдеров туннеля.
 *
 * По умолчанию сначала пробуется SSH-туннель tunnl.gg: он не зависит от
 * cloudflared и работает, даже когда quick-туннели Cloudflare не публикуют
 * адрес в DNS. Если SSH или сервис недоступны, используется cloudflared.
 * localhost.run оставлен для явного выбора (его бесплатный тариф сильно
 * ограничивает скорость и не успевает загрузить JS-бандл клиента).
 * Явный выбор: VTT_TUNNEL_PROVIDER=tunnl.gg | localhost.run | cloudflared | auto.
 */
export function resolveTunnelProviders(): TunnelProvider[] {
  const raw = process.env['VTT_TUNNEL_PROVIDER']?.trim().toLowerCase()
  if (raw === 'cloudflared' || raw === 'cloudflare') return ['cloudflared']
  if (raw === 'tunnl.gg' || raw === 'tunnl' || raw === 'tunnlgg') return ['tunnl.gg']
  if (raw === 'localhost.run' || raw === 'localhostrun' || raw === 'ssh' || raw === 'lhr') {
    return ['localhost.run']
  }
  return ['tunnl.gg', 'cloudflared']
}

function probeCommand(command: string, args: string[]): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const probe = spawn(command, args, { stdio: 'ignore', windowsHide: true })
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
}

/**
 * Проверяет, что публичное имя туннеля уже есть в DNS.
 * Сначала системный резолвер, затем DNS-over-HTTPS (Cloudflare): так ошибка
 * локального кэша/резолвера не мешает признать исправный туннель готовым.
 */
async function hostnameResolves(hostname: string): Promise<boolean> {
  try {
    const result = await Promise.race([
      lookup(hostname).catch(() => null),
      sleep(2000).then(() => null)
    ])
    if (result && result.address) return true
  } catch {
    // пробуем DoH ниже
  }
  try {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(3000)
      }
    )
    if (response.ok) {
      const payload = (await response.json()) as { Answer?: Array<{ data?: string }> }
      if (
        payload.Answer?.some((answer) => typeof answer.data === 'string' && answer.data.length > 0)
      ) {
        return true
      }
    }
  } catch {
    // нет сети/DoH недоступен — считаем, что адрес ещё не подтверждён
  }
  return false
}

/**
 * Проверяет, что публичный адрес действительно доходит до этого сервера:
 * запрашивает /api/health через туннель. Заголовки пропускают страницу
 * предупреждения бесплатного tunnl.gg/serveo (нужны только браузерам).
 */
async function tunnelHttpOk(baseUrl: string): Promise<boolean> {
  try {
    const healthUrl = new URL('/api/health', baseUrl)
    const response = await fetch(healthUrl, {
      headers: {
        accept: 'application/json',
        'tunnl-skip-browser-warning': '1',
        'serveo-skip-browser-warning': 'true'
      },
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
    })
    if (!response.ok) return false
    const payload = (await response.json()) as { ok?: unknown }
    return payload.ok === true
  } catch {
    return false
  }
}

/**
 * Туннель для удалённых игроков (уточнение 1: «используется туннель,
 * например cloudflared или ngrok; ссылка формируется с учётом адреса туннеля»).
 *
 * По умолчанию поднимается SSH-туннель tunnl.gg (OpenSSH в PATH) как наиболее
 * устойчивый к блокировкам и быстрый; резервный вариант — quick-туннель
 * cloudflared с транспортом HTTP/2. Если утилита недоступна или не смогла
 * зарегистрироваться/опубликовать адрес, Мастер может вставить адрес своего
 * туннеля вручную — ссылка будет сформирована с его учётом.
 */
export class TunnelManager {
  private child: ChildProcess | null = null
  private url: string | null = null
  private error: string | null = null
  private available: boolean | null = null
  private providerAvailability: Partial<Record<TunnelProvider, boolean>> = {}
  /** Провайдер, который сейчас даёт рабочий туннель */
  private activeProvider: TunnelProvider | null = null
  /** Провайдер подтвердил регистрацию (не только напечатал адрес) */
  private registered = false
  private startPromise: Promise<TunnelStatus> | null = null
  /** Пользователь нажал «Остановить» во время запуска */
  private stopRequested = false
  /** Последние строки cloudflared/ssh — для понятной ошибки и диагностики */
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
      error: this.error,
      provider: this.activeProvider
    }
  }

  private async isProviderAvailable(provider: TunnelProvider): Promise<boolean> {
    const cached = this.providerAvailability[provider]
    if (cached !== undefined) return cached
    const available =
      provider === 'cloudflared'
        ? await probeCommand('cloudflared', ['--version'])
        : await probeCommand('ssh', ['-V'])
    this.providerAvailability[provider] = available
    if (available) this.available = true
    return available
  }

  /** Есть ли хотя бы один поддерживаемый туннель в системе */
  async checkAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available
    let available = false
    for (const provider of resolveTunnelProviders()) {
      if (await this.isProviderAvailable(provider)) {
        available = true
        break
      }
    }
    this.available = available
    return available
  }

  start(): Promise<TunnelStatus> {
    if (this.startPromise) return this.startPromise
    if (this.child) return Promise.resolve(this.getStatus())
    this.stopRequested = false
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
    this.activeProvider = null

    const providers = resolveTunnelProviders()
    let lastError: string | null = null

    for (let index = 0; index < providers.length; index += 1) {
      const provider = providers[index]
      if (!provider) continue
      if (!(await this.isProviderAvailable(provider))) {
        lastError =
          provider === 'cloudflared'
            ? 'cloudflared не найден в системе'
            : 'SSH-клиент не найден в системе (нужен для SSH-туннеля)'
        continue
      }

      const ready = await this.launchProvider(provider)
      if (ready) return this.getStatus()
      if (this.stopRequested) return this.getStatus()

      lastError = this.error ?? lastError
      this.shutdown()
      if (index < providers.length - 1) {
        console.log(`[tunnel] провайдер ${provider} не сработал, пробуем следующий`)
      }
    }

    this.error = lastError ?? 'Не удалось запустить туннель'
    this.onUpdate()
    return this.getStatus()
  }

  private async launchProvider(provider: TunnelProvider): Promise<boolean> {
    this.error = null
    this.url = null
    this.registered = false
    this.recentLines = []
    this.importantError = null
    this.activeProvider = null

    const target = `http://127.0.0.1:${this.port}`
    let child: ChildProcess

    if (provider === 'cloudflared') {
      const protocol = resolveTunnelProtocol()
      console.log(`[tunnel] запуск cloudflared: протокол ${protocol}, цель ${target}`)
      child = spawn(
        'cloudflared',
        ['tunnel', '--no-autoupdate', '--protocol', protocol, '--url', target],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
      )
    } else {
      console.log(`[tunnel] запуск SSH-туннеля ${provider}: цель ${target}`)
      const sshArgs = [
        '-n',
        '-T',
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-o',
        `UserKnownHostsFile=${devNull}`,
        '-o',
        'BatchMode=yes',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'ServerAliveInterval=20',
        '-o',
        'ServerAliveCountMax=3',
        '-R',
        `80:localhost:${this.port}`,
        ...(provider === 'tunnl.gg'
          ? ['proxy.tunnl.gg', 'output=json']
          : ['nokey@localhost.run', '--', '--output', 'json'])
      ]
      child = spawn('ssh', sshArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    }
    this.child = child

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const pending = { stdout: '', stderr: '' }
        let verifyingUrl: string | null = null

        function finish(failure?: Error): void {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (failure) reject(failure)
          else resolve()
        }

        const waitForReady = async (targetUrl: string): Promise<'ok' | 'dns' | 'http'> => {
          let hostname: string
          try {
            hostname = new URL(targetUrl).hostname
          } catch {
            return 'dns'
          }
          const deadline = Date.now() + DNS_VERIFY_TIMEOUT_MS
          let sawDns = false
          while (!settled && this.child === child && Date.now() < deadline) {
            const dns = sawDns || (await hostnameResolves(hostname))
            if (dns) {
              sawDns = true
              if (await tunnelHttpOk(targetUrl)) return 'ok'
            }
            await sleep(DNS_POLL_INTERVAL_MS)
          }
          return sawDns ? 'http' : 'dns'
        }

        const ready = (): void => {
          if (this.child !== child || settled) return
          if (!this.url || !this.registered) return
          if (verifyingUrl === this.url) return

          const candidateUrl = this.url
          verifyingUrl = candidateUrl
          void waitForReady(candidateUrl).then((result) => {
            if (this.child !== child || settled || this.url !== candidateUrl) return
            if (result === 'dns') {
              finish(
                new Error(`Адрес туннеля не опубликован в DNS: ${new URL(candidateUrl).hostname}`)
              )
              return
            }
            if (result === 'http') {
              finish(new Error(`Туннель не доходит до сервера VTT: ${candidateUrl}/api/health`))
              return
            }
            this.activeProvider = provider
            this.error = null
            console.log(`[tunnel] туннель готов: ${candidateUrl}`)
            this.onUpdate()
            finish()
          })
        }

        const handleLine = (rawLine: string, stream: 'stdout' | 'stderr'): void => {
          if (this.child !== child) return
          const text = rawLine.trim()
          if (!text) return

          if (provider === 'localhost.run' || provider === 'tunnl.gg') {
            if (stream === 'stdout') {
              let event: unknown
              try {
                event = JSON.parse(text)
              } catch {
                return
              }
              if (!event || typeof event !== 'object') return
              const record = event as {
                type?: unknown
                event?: unknown
                url?: unknown
                data?: { address?: unknown }
              }
              let address: unknown
              if (provider === 'localhost.run') {
                if (record.type !== 'run.localhost.tunnel.registered') return
                address = record.data?.address
              } else if (record.event === 'tunnel') {
                address = record.url
              } else {
                return
              }
              if (typeof address !== 'string' || !address) return
              try {
                const parsed = new URL(
                  /^https?:\/\//i.test(address) ? address : `https://${address}`
                )
                if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return
                const normalized = parsed.toString().replace(/\/+$/, '')
                const changed = this.url !== normalized
                if (changed) {
                  this.url = normalized
                  console.log(`[tunnel] получен адрес: ${this.url}`)
                }
                this.registered = true
                this.error = null
                this.importantError = null
                if (settled) {
                  // Бесплатный домен localhost.run периодически меняется —
                  // отдаём панели актуальный адрес.
                  if (changed) {
                    console.log(`[tunnel] адрес туннеля обновлён: ${this.url}`)
                    this.onUpdate()
                  }
                } else {
                  ready()
                }
              } catch {
                // некорректный адрес от сервиса игнорируем
              }
              return
            }
            if (
              SSH_ERROR_PATTERN.test(text) &&
              !/If you get a permission denied error|create a free tunnel/i.test(text)
            ) {
              this.remember(text)
            }
            return
          }

          // cloudflared: stdout/stderr — обычный текст лога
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
          if (CLOUDFLARED_EDGE_ERROR.test(text)) {
            finish(new Error(this.failureMessage('Не удалось найти узлы сети Cloudflare')))
            return
          }
          if (settled) return
          ready()
        }

        const handleChunk = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
          pending[stream] += chunk.toString()
          let newline = pending[stream].indexOf('\n')
          while (newline >= 0) {
            handleLine(pending[stream].slice(0, newline), stream)
            pending[stream] = pending[stream].slice(newline + 1)
            newline = pending[stream].indexOf('\n')
          }
          // Защита от потока без переводов строк (JSON-событие localhost.run
          // содержит QR-код и может быть длиннее 16 КБ)
          if (pending[stream].length > 131072) {
            handleLine(pending[stream], stream)
            pending[stream] = ''
          }
        }

        const flush = (): void => {
          for (const stream of ['stdout', 'stderr'] as const) {
            if (pending[stream]) {
              handleLine(pending[stream], stream)
              pending[stream] = ''
            }
          }
        }

        const timer = setTimeout(() => {
          const detail = this.lastErrorDetail()
          const message = detail
            ? `Туннель не зарегистрировался за ${START_TIMEOUT_MS / 1000} с: ${detail}`
            : `Туннель не зарегистрировался за ${START_TIMEOUT_MS / 1000} с`
          finish(new Error(message))
        }, START_TIMEOUT_MS)

        child.stdout?.on('data', (chunk: Buffer) => handleChunk('stdout', chunk))
        child.stderr?.on('data', (chunk: Buffer) => handleChunk('stderr', chunk))

        child.on('error', (cause) => {
          if (this.child === child) {
            this.child = null
            this.url = null
            this.registered = false
            this.activeProvider = null
            this.error = `Ошибка запуска ${provider}: ${cause.message}`
            this.onUpdate()
          }
          finish(new Error(`Ошибка запуска ${provider}: ${cause.message}`))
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
          this.activeProvider = null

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
          const message = this.failureMessage(`${provider} завершился (код ${code ?? '—'})`)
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
      return false
    }

    return this.registered && this.child === child && this.url !== null
  }

  stop(): TunnelStatus {
    this.stopRequested = true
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
    this.activeProvider = null
    if (child) {
      try {
        child.kill()
      } catch (error) {
        console.error('[tunnel] не удалось остановить процесс туннеля:', error)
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
    const detail = this.lastErrorDetail() ?? this.recentLines[this.recentLines.length - 1] ?? null
    return detail ? `${base}: ${detail}` : base
  }

  private dumpRecent(): void {
    if (this.recentLines.length === 0) return
    console.error(
      '[tunnel] последние строки процесса туннеля:\n' + this.recentLines.slice(-20).join('\n')
    )
  }
}
