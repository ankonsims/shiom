import { appLogDir } from '@tauri-apps/api/path'
import { writeTextFile, mkdir, exists } from '@tauri-apps/plugin-fs'
import { format } from 'date-fns'

// 日志条目接口
interface LogEntry {
  timestamp: number
  type: 'log' | 'warn' | 'error' | 'info' | 'debug'
  message: string
  args: any[]
}

// 全局日志收集器
class ConsoleLogCollector {
  private logs: LogEntry[] = []
  private startTime: number = Date.now()
  private isCollecting: boolean = false
  private originalConsole: {
    log: typeof console.log
    warn: typeof console.warn
    error: typeof console.error
    info: typeof console.info
    debug: typeof console.debug
  }

  constructor() {
    // 保存原始 console 方法
    this.originalConsole = {
      log: console.log.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
      info: console.info.bind(console),
      debug: console.debug.bind(console),
    }
  }

  /**
   * 开始收集日志
   */
  startCollecting() {
    if (this.isCollecting) return
    
    this.isCollecting = true
    this.startTime = Date.now()
    this.logs = []

    // 拦截 console 方法
    const self = this
    
    console.log = function (...args: any[]) {
      self.addLog('log', args)
      self.originalConsole.log(...args)
    }
    
    console.warn = function (...args: any[]) {
      self.addLog('warn', args)
      self.originalConsole.warn(...args)
    }
    
    console.error = function (...args: any[]) {
      self.addLog('error', args)
      self.originalConsole.error(...args)
    }
    
    console.info = function (...args: any[]) {
      self.addLog('info', args)
      self.originalConsole.info(...args)
    }
    
    console.debug = function (...args: any[]) {
      self.addLog('debug', args)
      self.originalConsole.debug(...args)
    }

    this.originalConsole.log('[ConsoleLog] 📝 Started collecting logs')
  }

  /**
   * 停止收集日志
   */
  stopCollecting() {
    if (!this.isCollecting) return
    
    this.isCollecting = false

    // 恢复原始 console 方法
    console.log = this.originalConsole.log
    console.warn = this.originalConsole.warn
    console.error = this.originalConsole.error
    console.info = this.originalConsole.info
    console.debug = this.originalConsole.debug

    this.originalConsole.log('[ConsoleLog] ⏹ Stopped collecting logs')
  }

  /**
   * 添加日志条目
   */
  private addLog(type: LogEntry['type'], args: any[]) {
    // 将参数转换为字符串
    const message = args.map(arg => {
      if (typeof arg === 'string') return arg
      try {
        return JSON.stringify(arg, null, 2)
      } catch {
        return String(arg)
      }
    }).join(' ')

    this.logs.push({
      timestamp: Date.now(),
      type,
      message,
      args,
    })

    // 限制日志数量，防止内存溢出（保留最近 10000 条）
    if (this.logs.length > 10000) {
      this.logs = this.logs.slice(-10000)
    }
  }

  /**
   * 获取日志内容（格式化为文本）
   */
  getLogsAsText(): string {
    const lines: string[] = []
    
    // 添加头部信息
    lines.push('=' .repeat(60))
    lines.push(`Console Log Export`)
    lines.push(`Start Time: ${format(this.startTime, 'yyyy-MM-dd HH:mm:ss')}`)
    lines.push(`End Time: ${format(Date.now(), 'yyyy-MM-dd HH:mm:ss')}`)
    lines.push(`Total Entries: ${this.logs.length}`)
    lines.push('=' .repeat(60))
    lines.push('')

    // 添加日志条目
    for (const entry of this.logs) {
      const time = format(entry.timestamp, 'HH:mm:ss.SSS')
      const typeTag = `[${entry.type.toUpperCase()}]`.padEnd(7)
      lines.push(`${time} ${typeTag} ${entry.message}`)
    }

    return lines.join('\n')
  }

  /**
   * 保存日志到文件
   */
  async saveToFile(customPath?: string): Promise<string> {
    const endTime = Date.now()
    
    // 生成文件名
    const startStr = format(this.startTime, 'yyyy-MM-dd_HHmmss')
    const endStr = format(endTime, 'HHmmss')
    const fileName = `console_${startStr}_to_${endStr}.log`
    
    // 确定保存目录
    let savePath: string
    if (customPath && customPath.trim()) {
      savePath = customPath
    } else {
      savePath = await appLogDir()
    }
    
    // 确保目录存在
    const dirExists = await exists(savePath)
    if (!dirExists) {
      await mkdir(savePath, { recursive: true })
    }
    
    // 完整文件路径
    const filePath = `${savePath}\\${fileName}`
    
    // 写入文件
    const content = this.getLogsAsText()
    await writeTextFile(filePath, content)
    
    this.originalConsole.log(`[ConsoleLog] 💾 Saved ${this.logs.length} entries to: ${filePath}`)
    
    return filePath
  }

  /**
   * 清空日志
   */
  clearLogs() {
    this.logs = []
    this.startTime = Date.now()
    this.originalConsole.log('[ConsoleLog] 🗑 Logs cleared')
  }

  /**
   * 获取日志数量
   */
  getLogCount(): number {
    return this.logs.length
  }

  /**
   * 是否正在收集
   */
  isActive(): boolean {
    return this.isCollecting
  }

  /**
   * 获取开始时间
   */
  getStartTime(): number {
    return this.startTime
  }
}

// 全局单例
export const consoleLogCollector = new ConsoleLogCollector()

/**
 * 控制台日志收集 Hook
 */
export function useConsoleLog() {
  const configStore = useConfigStore()
  const { config } = storeToRefs(configStore)

  // 响应式状态
  const isCollecting = ref(consoleLogCollector.isActive())
  const logCount = ref(consoleLogCollector.getLogCount())

  // 定期更新日志数量
  const updateInterval = setInterval(() => {
    logCount.value = consoleLogCollector.getLogCount()
    isCollecting.value = consoleLogCollector.isActive()
  }, 1000)

  onUnmounted(() => {
    clearInterval(updateInterval)
  })

  /**
   * 开始收集
   */
  function startCollecting() {
    consoleLogCollector.startCollecting()
    isCollecting.value = true
  }

  /**
   * 停止收集
   */
  function stopCollecting() {
    consoleLogCollector.stopCollecting()
    isCollecting.value = false
  }

  /**
   * 保存日志
   */
  async function saveLogs(): Promise<string> {
    const customPath = config.value.consoleLogPath || ''
    return await consoleLogCollector.saveToFile(customPath)
  }

  /**
   * 清空日志
   */
  function clearLogs() {
    consoleLogCollector.clearLogs()
    logCount.value = 0
  }

  // 监听配置变化，自动开始/停止收集
  watch(() => config.value.consoleLogEnabled, (enabled) => {
    if (enabled) {
      startCollecting()
    } else {
      stopCollecting()
    }
  }, { immediate: true })

  return {
    isCollecting,
    logCount,
    startCollecting,
    stopCollecting,
    saveLogs,
    clearLogs,
  }
}
