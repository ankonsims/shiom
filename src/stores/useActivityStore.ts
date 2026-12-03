import { getProgramByPath, onStatusChanged, resume, suspend } from 'tauri-plugin-shion-watcher-api'
import { debug, info, warn } from '@tauri-apps/plugin-log'
import { format } from 'date-fns'
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import type { SelectProgram } from '@/modules/database'
import { db } from '@/modules/database'

const MIN_TIME_SLICE = calcDuration(1, 'second')
const RECORD_TIMER_INTERVAL = calcDuration(10, 'minute')
const LOG_TIMER_INTERVAL = calcDuration(10, 'minute') + calcDuration(5, 'second')

// ==================== 日志系统 ====================
// 日志级别：0=关闭, 1=关键, 2=普通, 3=详细
const LOG_LEVEL = 2

// 日志样式
const LOG_STYLES = {
  // 关键操作（绿色）
  success: 'color: #4CAF50; font-weight: bold',
  // 警告（橙色）
  warning: 'color: #FF9800',
  // 错误（红色）
  error: 'color: #f44336; font-weight: bold',
  // 信息（蓝色）
  info: 'color: #2196F3',
  // 次要信息（灰色）
  muted: 'color: #9E9E9E',
  // 数据库操作（紫色）
  db: 'color: #9C27B0; font-weight: bold',
}

// 简化的日志函数
function logInfo(message: string, consoleStyle?: string) {
  if (LOG_LEVEL < 2) return
  if (consoleStyle) {
    console.log(`%c${message}`, consoleStyle)
  }
  else {
    console.log(message)
  }
}

// 关键日志（始终显示）
function logKey(message: string, style: keyof typeof LOG_STYLES = 'success') {
  if (LOG_LEVEL < 1) return
  console.log(`%c${message}`, LOG_STYLES[style])
}

// 详细日志（仅在 LOG_LEVEL >= 3 时显示）
function logDebug(message: string, style: keyof typeof LOG_STYLES = 'muted') {
  if (LOG_LEVEL < 3) return
  console.log(`%c${message}`, LOG_STYLES[style])
}

function logWarn(message: string, consoleStyle?: string) {
  if (LOG_LEVEL < 1) return
  warn(message) // 输出到终端
  if (consoleStyle) {
    console.warn(`%c${message}`, consoleStyle)
  }
  else {
    console.warn(message)
  }
}

interface Activity {
  path: string
  start: number
  end: number
  active: boolean
  id?: number
}

// 活动窗口信息接口（来自 x-win）
interface ActiveWindowInfo {
  id: number
  title: string
  processId: number
  path: string
  name: string
  execName: string
  position: {
    x: number
    y: number
    width: number
    height: number
    isFullScreen: boolean
  }
}

// 窗口变化事件数据接口（来自 Rust 后台监控）
interface WindowChangedPayload {
  title: string
  path: string
  name: string
  processId: number
}

// VSCode 工作区信息接口
interface VSCodeWorkspaceInfo {
  workspace: string
  workspacePath: string
}

// MATLAB 状态信息接口（来自状态文件）
interface MatlabStatus {
  timestamp: number
  pid: number
  pwd: string
  file: string
}

/**
 * 过滤规则类型
 */
interface FilterRule {
  type: 'BLOCK' | 'REPLACE' | 'TITLE'
  keyword: string
  replacement?: string  // REPLACE 和 TITLE 规则使用
}

/**
 * 解析过滤规则文本
 * 语法：
 * - BLOCK 关键词 - 屏蔽包含该关键词的标题，不记录该Activity
 * - REPLACE 关键词=>替换词 - 将标题中的关键词替换为指定文字
 * - TITLE 关键词=>新标题 - 当标题包含关键词时，整个标题替换为新标题
 * - # 开头为注释
 */
function parseFilterRules(rulesText: string): FilterRule[] {
  if (!rulesText) return []
  
  const rules: FilterRule[] = []
  const lines = rulesText.split('\n')
  
  for (const line of lines) {
    const trimmed = line.trim()
    
    // 跳过空行和注释
    if (!trimmed || trimmed.startsWith('#')) continue
    
    // 解析 BLOCK 规则
    if (trimmed.startsWith('BLOCK ')) {
      const keyword = trimmed.slice(6).trim()
      if (keyword) {
        rules.push({ type: 'BLOCK', keyword })
      }
      continue
    }
    
    // 解析 REPLACE 规则 - 替换关键词
    if (trimmed.startsWith('REPLACE ')) {
      const content = trimmed.slice(8).trim()
      const arrowIndex = content.indexOf('=>')
      if (arrowIndex > 0) {
        const keyword = content.slice(0, arrowIndex).trim()
        const replacement = content.slice(arrowIndex + 2).trim()
        if (keyword) {
          rules.push({ type: 'REPLACE', keyword, replacement })
        }
      }
      continue
    }
    
    // 解析 TITLE 规则 - 替换整个标题
    if (trimmed.startsWith('TITLE ')) {
      const content = trimmed.slice(6).trim()
      const arrowIndex = content.indexOf('=>')
      if (arrowIndex > 0) {
        const keyword = content.slice(0, arrowIndex).trim()
        const replacement = content.slice(arrowIndex + 2).trim()
        if (keyword) {
          rules.push({ type: 'TITLE', keyword, replacement })
        }
      }
      continue
    }
  }
  
  return rules
}

/**
 * 应用过滤规则到标题
 * @returns { blocked: true } 如果应该屏蔽
 * @returns { blocked: false, title: string } 处理后的标题
 */
function applyFilterRules(title: string, rules: FilterRule[]): { blocked: boolean; title?: string } {
  let currentTitle = title
  
  for (const rule of rules) {
    // 不区分大小写匹配
    if (currentTitle.toLowerCase().includes(rule.keyword.toLowerCase())) {
      if (rule.type === 'BLOCK') {
        return { blocked: true }
      }
      if (rule.type === 'TITLE') {
        // TITLE 规则：整个标题替换为指定文字
        return { blocked: false, title: rule.replacement || '' }
      }
      if (rule.type === 'REPLACE') {
        // REPLACE 规则：替换关键词部分（支持多次替换）
        const regex = new RegExp(rule.keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
        currentTitle = currentTitle.replace(regex, rule.replacement || '')
      }
    }
  }
  return { blocked: false, title: currentTitle }
}

/**
 * 检测程序路径是否是 VSCode
 */
function isVSCodeProgram(path: string): boolean {
  const lowerPath = path.toLowerCase()
  return lowerPath.includes('code.exe')
    || lowerPath.includes('code - insiders.exe')
    || lowerPath.includes('codium.exe')
}

/**
 * 检测程序路径是否是 MATLAB
 */
function isMatlabProgram(path: string): boolean {
  const lowerPath = path.toLowerCase()
  return lowerPath.includes('matlab.exe')
}

/**
 * 检查 MATLAB 标题是否有效（应该记录）
 * 只保留 .m 文件，过滤掉 Figure 窗口、进度条、变量名等无关标题
 */
function isValidMatlabTitle(title: string): boolean {
  if (!title) return false
  
  const trimmed = title.trim()
  
  // 空标题无效
  if (!trimmed) return false
  
  // Figure 窗口无效
  if (/^Figure\s*\d*$/i.test(trimmed)) return false
  
  // 进度条无效
  if (trimmed === '进度' || trimmed === '进度条' || /^Progress/i.test(trimmed)) return false
  
  // 属性检查器无效
  if (trimmed === '属性检查器') return false
  
  // 纯 MATLAB 主窗口无效
  if (/^MATLAB(\s+R\d+[ab])?$/i.test(trimmed)) return false
  
  // 包含 .m 文件扩展名的有效
  if (/\.m(\s|$|@)/i.test(trimmed)) return true
  
  // 纯变量名无效（短名称，无扩展名，只有字母数字下划线）
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmed) && trimmed.length <= 30) return false
  
  // 其他没有扩展名的标题无效
  if (!trimmed.includes('.')) return false
  
  return true
}

/**
 * 检查 VSCode 标题是否有效（应该记录）
 * 过滤掉对话框、欢迎页、聊天窗口等无关标题
 */
function isValidVSCodeTitle(title: string): boolean {
  if (!title) return true  // 空标题有效（表示无工作区）
  
  const trimmed = title.trim()
  
  // 无效标题列表（精确匹配）
  const invalidTitles = [
    'Visual Studio Code',
    '欢迎',
    'Welcome',
    '是否要撤消上次编辑？',
    '开始新聊天?',
    '打开文件夹',
    'Open Folder',
    '另存为',
    'Save As',
    '撤消所有编辑？',
  ]
  
  if (invalidTitles.includes(trimmed)) return false
  
  // 撤消对话框（模式匹配）
  if (/^是否要撤消\s*\d*\s*编辑？$/.test(trimmed)) return false
  
  // Kiro/Copilot 聊天窗口
  if (trimmed.includes('(聊天编辑:')) return false
  
  return true
}

/**
 * 根据 PID 获取 MATLAB 状态信息
 */
async function getMatlabStatusByPid(pid: number): Promise<MatlabStatus | null> {
  try {
    const status = await invoke<MatlabStatus | null>('get_matlab_status_by_pid', { pid })
    return status
  }
  catch (e) {
    debug(`[MATLAB] Failed to get status for PID ${pid}: ${e}`)
    return null
  }
}

/**
 * 格式化 MATLAB 标题，只显示工作目录名（和 VSCode 一致）
 * @param filePath 当前文件完整路径（不再使用）
 * @param pwdPath 当前工作目录路径
 * @param customPath 是否启用自定义路径
 * @param startLevel 起始层级（从根目录往下数，0=第一层，不含盘符）
 * @param levels 显示的层级数量
 * 
 * 默认模式（customPath=false）：
 *   只显示工作目录名，如 app（和 VSCode 的工作区名格式一致）
 * 
 * 自定义模式（customPath=true）：
 *   例如路径: D:\Projects\demo\src\app
 *   目录层级（从上往下，不含盘符）: Projects(0) / demo(1) / src(2) / app(3)
 *   startLevel=2, levels=1 => src
 *   startLevel=2, levels=2 => src/app
 */
function formatMatlabTitle(
  _filePath: string,  // 不再使用文件路径
  pwdPath: string,
  customPath: boolean,
  startLevel: number,
  levels: number
): string {
  if (!pwdPath) return ''
  
  // 分割路径，过滤掉盘符
  const pwdParts = pwdPath.split(/[\\\/]/).filter(p => p && !p.match(/^[A-Za-z]:$/))
  if (pwdParts.length === 0) return pwdPath
  
  if (customPath) {
    // 自定义模式：从 startLevel 开始取 levels 层
    const start = Math.min(startLevel, pwdParts.length)
    const end = Math.min(start + levels, pwdParts.length)
    const selectedParts = pwdParts.slice(start, end)
    return selectedParts.length > 0 ? selectedParts.join('/') : pwdParts[pwdParts.length - 1]
  }
  else {
    // 默认模式：只显示工作目录名（最后一层）
    return pwdParts[pwdParts.length - 1]
  }
}

/**
 * 从窗口标题解析工作区/项目名称
 * 通用规则：如果标题是 "xx - xx - xx" 格式（至少3段），提取倒数第二段作为工作区名
 * 这样可以自动适配 VSCode、Kiro、JetBrains IDE 等各种编辑器
 * 
 * 示例：
 * - "文件名 - 工作区名 - Visual Studio Code" → "工作区名"
 * - "Kiro - useActivityStore.ts - shion-dev - Kiro" → "shion-dev"
 * - "index.js - my-project - WebStorm" → "my-project"
 */
function parseVSCodeWorkspaceFromTitle(title: string): string | null {
  if (!title)
    return null

  // 移除未保存修改的标记 ● 或 ◯
  let cleanTitle = title.replace(/^[●◯]\s*/, '')

  // 按 " - " 分割
  const parts = cleanTitle.split(' - ')
  
  // 如果至少有3段（文件名 - 工作区名 - 程序名），提取倒数第二段
  if (parts.length >= 3) {
    return parts[parts.length - 2].trim()
  }
  
  // 如果只有2段（工作区名 - 程序名），提取第一段
  if (parts.length === 2) {
    return parts[0].trim()
  }
  
  return null
}

/**
 * 通过 x-win 获取当前活动窗口信息
 */
async function getActiveWindowInfo(): Promise<ActiveWindowInfo | null> {
  try {
    const result = await invoke<ActiveWindowInfo | null>('get_active_window')
    return result
  }
  catch (error) {
    debug(`[x-win] Failed to get active window: ${error}`)
    return null
  }
}

/**
 * 获取 VSCode 当前工作区信息
 * 使用 x-win 直接获取窗口标题，然后解析出工作区名称
 */
async function getVSCodeWorkspaceInfo(): Promise<VSCodeWorkspaceInfo | null> {
  const windowInfo = await getActiveWindowInfo()
  if (!windowInfo) {
    return null
  }

  // 确认是 VSCode 窗口
  if (!isVSCodeProgram(windowInfo.path)) {
    debug(`[VSCode] Active window is not VSCode: ${windowInfo.path}`)
    return null
  }

  const workspace = parseVSCodeWorkspaceFromTitle(windowInfo.title)
  if (!workspace) {
    debug(`[VSCode] Could not parse workspace from title: ${windowInfo.title}`)
    return null
  }

  debug(`[VSCode] Parsed workspace from title: ${workspace} (title: ${windowInfo.title})`)

  return {
    workspace,
    workspacePath: '', // x-win 无法获取工作区路径，只能获取标题
  }
}


class Watcher {
  pool: Activity[] = []

  activate(path: string, start: number) {
    this.pool.push({
      path,
      start,
      end: start,
      active: true,
    })
  }

  inactivate(path: string, end: number) {
    const activity = this.#search(path)
    if (activity) {
      activity.active = false
      activity.end = end
    }
  }

  #search(path: string) {
    return this.pool.find(i => i.active && i.path == path)
  }

  async #insert(activity: Activity, program: SelectProgram) {
    const { start, end, active } = activity
    if (!active && end - start < MIN_TIME_SLICE) {
      return
    }

    const { lastInsertId } = await db.activity.insert({
      programId: program.id,
      start,
      end,
    })
    activity.id = lastInsertId
  }

  async #update(activity: Activity) {
    if (activity.active)
      activity.end = Date.now()

    await db.activity.update(activity.id!, {
      end: activity.end,
    })
  }

  async record(list: Array<SelectProgram>) {
    for (const activity of this.pool) {
      const program = list.find(i => i.path == activity.path)
      if (!program)
        continue

      if (typeof activity.id == 'number')
        await this.#update(activity)

      else
        await this.#insert(activity, program)
    }
    this.pool = this.pool.filter(i => i.active)
  }

  async clear(list: Array<SelectProgram>) {
    await this.record(list)
    this.pool = []
  }

  log() {
    debug('------------activity status-------------')
    for (const { path, active, start, end } of this.pool)
      debug(`start: ${format(start, 'HH:mm:ss')}, end: ${format(end, 'HH:mm:ss')}, path: ${path}, active: ${active}`)
    debug('----------------------------------------')
  }
}

export const useActivityStore = defineStore('activity', () => {
  const monitor = useMonitorStore()
  const configStore = useConfigStore()
  const historyStore = useHistoryStore()

  const { config } = storeToRefs(configStore)
  
  // 上次同步浏览器历史的时间，用于节流
  let lastBrowserHistorySync = 0
  const BROWSER_HISTORY_SYNC_INTERVAL = 5000 // 最少间隔 5 秒

  // 注意：Watcher 类保留但不再用于 Activity 记录
  // Activity 现在完全由 x-win 窗口监控控制
  const watcher = new Watcher()

  const timer = new Timer(() => {
    // 定时器保留，但现在只用于定期日志
    watcher.log()
  }, RECORD_TIMER_INTERVAL)

  const _logTimer = new Timer(() => {
    watcher.log()
  }, LOG_TIMER_INTERVAL)

  async function handleResume() {
    await resume()
    timer.restart()
  }

  async function restart() {
    timer.destroy()
    timer.restart()
  }

  watch(() => monitor.whiteList.length, restart)

  // ==================== 窗口标题追踪（事件驱动） ====================
  // 新架构：窗口/标题变化 = Activity 切换
  // x-win 作为唯一的 Activity 来源，不再依赖 Watcher 的多程序监听
  
  // 当前活跃的 Activity 信息
  let currentActivity: {
    path: string           // 程序路径
    title: string          // 处理后的标题（用于显示和保存）
    originalTitle: string  // 原始标题（用于历史匹配，浏览器专用）
    programId: number      // 程序 ID
    startTime: number      // 开始时间
    activityId?: number    // 数据库中的 Activity ID
    url?: string           // 历史匹配成功时的 URL
  } | null = null
  
  // 事件监听器的取消函数
  let windowChangedUnlisten: UnlistenFn | null = null
  // 监控是否已启动
  let windowMonitorStarted = false

  /**
   * 检查程序是否在白名单中
   */
  function isInWhiteList(path: string): boolean {
    return monitor.whiteList.some(p => p.path.toLowerCase() === path.toLowerCase())
  }

  // 域名到站点名称的映射表（基于实际浏览历史分析）
  // 这个映射表用于根据标题中的特征识别网站
  const SITE_NAME_MAP: Record<string, string> = {
    // 视频
    'bilibili': 'B站',
    '哔哩哔哩': 'B站',
    'youtube': 'YouTube',
    '抖音': '抖音',
    'douyin': '抖音',
    '腾讯视频': '腾讯视频',
    '爱奇艺': '爱奇艺',
    '优酷': '优酷',
    // 社交
    '小红书': '小红书',
    'xiaohongshu': '小红书',
    '微博': '微博',
    'weibo': '微博',
    'twitter': 'X',
    'instagram': 'Instagram',
    // AI
    'chatgpt': 'ChatGPT',
    'openai': 'ChatGPT',
    'kimi': 'Kimi',
    'moonshot': 'Kimi',
    'gemini': 'Gemini',
    '豆包': '豆包',
    'doubao': '豆包',
    'claude': 'Claude',
    // 搜索
    'bing': 'Bing',
    'google': 'Google',
    '百度': '百度',
    'baidu': '百度',
    // 知识
    '知乎': '知乎',
    'zhihu': '知乎',
    'csdn': 'CSDN',
    'stackoverflow': 'StackOverflow',
    '掘金': '掘金',
    'juejin': '掘金',
    '简书': '简书',
    'jianshu': '简书',
    '贴吧': '贴吧',
    'tieba': '贴吧',
    '知网': '知网',
    'cnki': '知网',
    'mc百科': 'MC百科',
    'mcmod': 'MC百科',
    // 电商
    '淘宝': '淘宝',
    'taobao': '淘宝',
    '天猫': '天猫',
    'tmall': '天猫',
    '京东': '京东',
    'jd': '京东',
    '闲鱼': '闲鱼',
    'goofish': '闲鱼',
    'pikpak': 'PikPak',
    // 开发
    'github': 'GitHub',
    'gitlab': 'GitLab',
    'ieee': 'IEEE',
    'aws': 'AWS',
    // 办公
    '飞书': '飞书',
    'feishu': '飞书',
    '语雀': '语雀',
    'yuque': '语雀',
    'notion': 'Notion',
    '金山文档': '金山文档',
    'kdocs': '金山文档',
    '夸克': '夸克',
    'quark': '夸克',
    // 地图
    '高德': '高德',
    'amap': '高德',
    // 娱乐
    '豆瓣': '豆瓣',
    'douban': '豆瓣',
    '微信读书': '微信读书',
    '网易云': '网易云',
    'qq音乐': 'QQ音乐',
    // 游戏
    'steam': 'Steam',
    'play商店': 'Play商店',
    // 其他
    'reddit': 'Reddit',
    'medium': 'Medium',
    'v2ex': 'V2EX',
    'zfrontier': 'zFrontier',
    // 学术
    'aip': 'AIP',
    'editorial manager': '投稿系统',
    'springer': 'Springer',
    'elsevier': 'Elsevier',
    'wiley': 'Wiley',
  }

  /**
   * 检查是否是浏览器程序
   */
  function isBrowserProgram(path: string): boolean {
    const pathLower = path.toLowerCase()
    return pathLower.includes('chrome') || pathLower.includes('msedge') || pathLower.includes('firefox') || pathLower.includes('brave') || pathLower.includes('opera')
  }

  /**
   * 清理浏览器标题（移除浏览器后缀和未读消息数）
   */
  function cleanBrowserTitle(title: string): string {
    const originalTitle = title
    
    // 先移除零宽空格等不可见字符（Edge 标题中 Microsoft 和 Edge 之间有 U+200B）
    let cleanTitle = title.replace(/[\u200B-\u200D\uFEFF]/g, '')
    
    const browserSuffixes = [
      / - Google Chrome$/i,
      / - Microsoft Edge$/i,
      / - Mozilla Firefox$/i,
      / — Mozilla Firefox$/i,
      / - Brave$/i,
      / - Opera$/i,
      / - Chromium$/i,
      // Edge 多标签页格式（中文）
      / 和另外 \d+ 个页面 - Microsoft Edge$/i,
      / 和另外 \d+ 个页面 - 用户配置.*$/i,
      / 和另外 \d+ 个页面 - Profile.*$/i,
      / 和另外 \d+ 个页面 - 个人$/i,
      / 和另外 \d+ 个页面 - 工作$/i,
      / 和另外 \d+ 个页面 - 用户\d*$/i,
      // Edge 多标签页格式（英文）
      / and \d+ more pages? - Microsoft Edge$/i,
      / and \d+ more pages? - Profile.*$/i,
      / and \d+ more pages? - User.*$/i,
      // Edge 用户配置格式
      / - 用户配置.*$/i,
      / - Profile.*$/i,
      / - 个人$/i,
      / - 工作$/i,
      / - 用户\d*$/i,
      / - User\d*$/i,
      // 处理被截断的浏览器后缀（Windows 窗口标题有长度限制）
      / - Google Chrom?e?$/i,
      / - Microsoft Edg?e?$/i,
      / - Mozilla Firefo?x?$/i,
    ]
    
    // 先处理特殊的前缀格式：[Microsoft Edge]标题 -> 标题
    // 某些 Edge 版本会在标题前加上 [Microsoft Edge] 前缀
    const hadEdgePrefix = /^\[Microsoft\s*Edge\]/i.test(cleanTitle)
    cleanTitle = cleanTitle.replace(/^\[Microsoft\s*Edge\]/i, '')
    
    let matchedSuffix = ''
    for (const suffix of browserSuffixes) {
      if (suffix.test(cleanTitle)) {
        matchedSuffix = cleanTitle.match(suffix)?.[0] || ''
        cleanTitle = cleanTitle.replace(suffix, '')
        break
      }
    }
    // 移除标题开头的未读消息数
    const hadMessageCount = /^\(\d+\+?\)\s*/.test(cleanTitle)
    cleanTitle = cleanTitle.replace(/^\(\d+\+?\)\s*/, '')
    
    const result = cleanTitle.trim()
    
    // 🔍 调试日志：标题清理过程
    if (originalTitle !== result) {
      console.log(`%c[Browser Debug] 🧹 标题清理`, 'color: #FF9800')
      console.log(`  原始标题: "${originalTitle.substring(0, 80)}${originalTitle.length > 80 ? '...' : ''}"`)
      if (hadEdgePrefix) console.log(`  移除了 [Microsoft Edge] 前缀`)
      if (matchedSuffix) console.log(`  移除了后缀: "${matchedSuffix}"`)
      if (hadMessageCount) console.log(`  移除了消息数前缀`)
      console.log(`  清理结果: "${result.substring(0, 80)}${result.length > 80 ? '...' : ''}"`)
    }
    
    return result
  }

  // 域名到友好站点名的映射（支持 domainPattern 格式）
  const DOMAIN_TO_SITE: Record<string, string> = {
    'bilibili.com': 'B站',
    'youtube.com': 'YouTube',
    'douyin.com': '抖音',
    'xiaohongshu.com': '小红书',
    'weibo.com': '微博',
    'x.com': 'X',
    'twitter.com': 'X',
    'zhihu.com': '知乎',
    'baidu.com': '百度',
    'bing.com': 'Bing',
    'google.com': 'Google',
    'github.com': 'GitHub',
    'csdn.net': 'CSDN',
    'juejin.cn': '掘金',
    'jianshu.com': '简书',
    'stackoverflow.com': 'StackOverflow',
    'taobao.com': '淘宝',
    'tmall.com': '天猫',
    'jd.com': '京东',
    'v.qq.com': '腾讯视频',
    'iqiyi.com': '爱奇艺',
    'youku.com': '优酷',
    'kimi.com': 'Kimi',
    'moonshot.cn': 'Kimi',
    'doubao.com': '豆包',
    'openai.com': 'ChatGPT',
    'chatgpt.com': 'ChatGPT',
    'gemini.google.com': 'Gemini',
    'feishu.cn': '飞书',
    'yuque.com': '语雀',
    'notion.so': 'Notion',
    'douban.com': '豆瓣',
    'reddit.com': 'Reddit',
    'medium.com': 'Medium',
    'v2ex.com': 'V2EX',
    'steampowered.com': 'Steam',
    'mypikpak.com': 'PikPak',
    'amap.com': '高德',
    '163.com': '网易云',
    'y.qq.com': 'QQ音乐',
    'weread.com': '微信读书',
    'cnki.net': '知网',
    'ieee.org': 'IEEE',
    'zfrontier.com': 'zFrontier',
    'goofish.com': '闲鱼',
    'kdocs.cn': '金山文档',
    'mcmod.cn': 'MC百科',
    'instagram.com': 'Instagram',
    // Kiro (AWS IDE)
    'kiro.dev': 'Kiro',
    'kiro.aws': 'Kiro',
    // QQ邮箱
    'mail.qq.com': 'QQ邮箱',
    'qq.com': 'QQ',
  }

  /**
   * 从浏览器历史记录中查找匹配的 URL，获取域名信息
   * 返回 { siteName, domainPattern, matchedTitle, matchedUrl } 或 null
   */
  async function getHistoryInfo(cleanTitle: string): Promise<{ siteName: string; domainPattern: string; matchedTitle: string; matchedUrl: string } | null> {
    try {
      // 先触发一次增量同步（有节流）
      const now = Date.now()
      if (now - lastBrowserHistorySync > BROWSER_HISTORY_SYNC_INTERVAL) {
        lastBrowserHistorySync = now
        // 异步同步，不等待完成
        historyStore.pullActiveBrowsers().catch(() => {})
      }
      
      // 查询 history 表
      const results = await db.history.findByTitle(cleanTitle)
      if (results && results.length > 0) {
        const { domainName, domainPattern, title: matchedTitle, url: matchedUrl } = results[0]
        if (domainPattern) {
          // 优先使用 DOMAIN_TO_SITE 映射
          const siteName = DOMAIN_TO_SITE[domainPattern.toLowerCase()] 
            || SITE_NAME_MAP[domainPattern.toLowerCase()] 
            || SITE_NAME_MAP[domainName?.toLowerCase() || '']
            || domainName
            || domainPattern
          return { siteName, domainPattern, matchedTitle: matchedTitle || '', matchedUrl: matchedUrl || '' }
        }
      }
    }
    catch (e) {
      logWarn(`[x-win] ⚠ Failed to query history: ${e}`, 'color: #FF9800')
    }
    return null
  }

  // 域名到关键词的映射（用于智能清洗标题）
  // 关键词会被用来在标题中搜索并移除
  const DOMAIN_KEYWORDS: Record<string, string[]> = {
    'bilibili.com': ['哔哩哔哩', 'bilibili', 'B站'],
    'xiaohongshu.com': ['小红书', 'xiaohongshu', '你的生活兴趣社区'],
    'youtube.com': ['YouTube'],
    'douyin.com': ['抖音', 'douyin'],
    'weibo.com': ['微博', 'weibo'],
    'zhihu.com': ['知乎', 'zhihu'],
    'baidu.com': ['百度', 'baidu'],
    'google.com': ['Google', '谷歌'],
    'bing.com': ['Bing', '必应', '搜索'],
    'github.com': ['GitHub', 'Where software is built'],
    'csdn.net': ['CSDN', '博客'],
    'juejin.cn': ['掘金', 'juejin'],
    'jianshu.com': ['简书', 'jianshu'],
    'taobao.com': ['淘宝', 'taobao'],
    'tmall.com': ['天猫', 'tmall'],
    'jd.com': ['京东', 'jd'],
    'douban.com': ['豆瓣', 'douban'],
    'v.qq.com': ['腾讯视频'],
    'iqiyi.com': ['爱奇艺', 'iqiyi'],
    'youku.com': ['优酷', 'youku'],
    'x.com': ['X', 'Twitter'],
    'twitter.com': ['X', 'Twitter'],
    'kimi.com': ['Kimi', 'IDE', '文档', 'Docs'],
    'moonshot.cn': ['Kimi', 'moonshot', 'IDE', '文档', 'Docs'],
    'doubao.com': ['豆包', 'doubao'],
    'openai.com': ['ChatGPT', 'OpenAI'],
    'chatgpt.com': ['ChatGPT', 'OpenAI'],
    'feishu.cn': ['飞书', 'feishu'],
    'yuque.com': ['语雀', 'yuque'],
    'notion.so': ['Notion'],
    'reddit.com': ['Reddit'],
    'medium.com': ['Medium'],
    'v2ex.com': ['V2EX'],
    'stackoverflow.com': ['Stack Overflow', 'StackOverflow'],
    'steampowered.com': ['Steam'],
    'goofish.com': ['闲鱼'],
    'mypikpak.com': ['PikPak'],
    'amap.com': ['高德', '地图'],
    '163.com': ['网易云', '音乐'],
    'y.qq.com': ['QQ音乐'],
    'weread.com': ['微信读书'],
    'cnki.net': ['知网', 'CNKI'],
    'ieee.org': ['IEEE', 'Xplore'],
    'zfrontier.com': ['zFrontier', '装备前线'],
    'kdocs.cn': ['金山文档', 'WPS', '云文档'],
    'mcmod.cn': ['MC百科'],
    'instagram.com': ['Instagram'],
    // AWS 相关
    'amazonaws.com': ['AWS', 'Amazon Web Services', '云计算服务', 'us-east-1', 'ap-southeast-2'],
    'aws.amazon.com': ['AWS', 'Amazon Web Services', '云计算服务'],
    // Kiro (AWS IDE)
    'kiro.dev': ['Kiro', 'Agentic AI development', 'prototype to production'],
    'kiro.aws': ['Kiro', 'Agentic AI development', 'prototype to production'],
    // QQ邮箱
    'mail.qq.com': ['QQ邮箱', '邮箱'],
  }

  /**
   * 根据域名和站点名智能清理标题
   * 策略：
   * 1. 检测首页类标题
   * 2. 基于域名关键词，在标题中搜索并移除冗余信息
   * 3. 通用清理：移除末尾的分隔符+短文本
   */
  function cleanTitleByDomain(title: string, domainPattern: string, siteName: string): string {
    let result = title
    const domain = domainPattern.toLowerCase()
    
    // 0. ChatGPT 特殊处理：标题可能不包含 "ChatGPT"，直接返回整个标题作为内容
    // ChatGPT 的标题格式：
    // - "ChatGPT" -> 首页
    // - "ChatGPT - 对话标题" -> 对话标题
    // - "对话标题" 或 "对话标题 - 子标题" -> 整个标题作为内容
    if (domain === 'chatgpt.com' || domain === 'openai.com') {
      // 如果标题以 ChatGPT 开头，移除它
      if (/^ChatGPT$/i.test(result)) {
        return ''  // 首页
      }
      if (/^ChatGPT\s*[-–—]\s*/i.test(result)) {
        return result.replace(/^ChatGPT\s*[-–—]\s*/i, '').trim()
      }
      // 其他情况：标题不包含 ChatGPT，直接返回整个标题
      // 不要尝试从标题中提取网站名
      return result
    }
    
    // 1. 首页/通用页面检测（返回空，让调用方只显示站点名）
    const homepagePatterns = [
      /^.{0,10}你的生活兴趣社区.*$/,  // 小红书首页
      /^小红书.*你的生活兴趣社区$/,  // 小红书首页变体
      /^通知$/,
      /^消息中心$/,
      /^动态首页$/,
      /^主页$/,
      /^首页$/,
      /^Home$/i,
      /^哔哩哔哩.*干杯.*$/,  // B站首页
      /^YouTube$/i,
      /^Google Gemini$/i,
      /^‎Google Gemini$/i,
      /^Instagram$/i,
      /^ChatGPT$/i,
      /^GitHub · Where software is built$/i,  // GitHub 首页
      /^Amazon Web Services.*$/i,  // AWS 首页
      /^云计算服务.*Amazon.*$/i,  // AWS 中文首页
      /^Kiro: Agentic AI development from prototype to production$/i,  // Kiro 首页
      /^Kiro$/i,  // Kiro 简单首页
      /^QQ邮箱$/i,  // QQ邮箱首页
    ]
    if (homepagePatterns.some(p => p.test(result))) {
      return ''
    }
    
    // 2. 获取域名关键词（包括站点名和域名本身）
    const keywords: string[] = []
    
    // 添加映射表中的关键词
    if (DOMAIN_KEYWORDS[domain]) {
      keywords.push(...DOMAIN_KEYWORDS[domain])
    }
    
    // 添加站点名
    if (siteName && !keywords.includes(siteName)) {
      keywords.push(siteName)
    }
    
    // 从域名提取关键词（如 bilibili.com -> bilibili）
    const domainParts = domain.split('.')
    if (domainParts.length >= 2) {
      const mainPart = domainParts[domainParts.length - 2]
      if (mainPart.length >= 3 && !keywords.some(k => k.toLowerCase() === mainPart)) {
        keywords.push(mainPart)
      }
    }
    
    // 3. 基于关键词清洗标题
    // 常见的分隔符模式
    const separators = [' - ', ' | ', ' · ', ' :: ', ' < ', ' > ', '_', '-']
    
    for (const keyword of keywords) {
      if (!keyword || keyword.length < 2) continue
      
      const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      
      // 模式1: 末尾的 "分隔符 + 关键词 + 任意内容"
      // 例如: "视频标题_哔哩哔哩_bilibili" -> "视频标题"
      const suffixPattern = new RegExp(`[\\s_\\-|·<>:]+${escapedKeyword}[^]*$`, 'i')
      if (suffixPattern.test(result)) {
        const newResult = result.replace(suffixPattern, '').trim()
        if (newResult.length > 0) {
          result = newResult
        }
      }
      
      // 模式2: 开头的 "关键词 + 分隔符"
      // 例如: "GitHub - repo/name" -> "repo/name"
      const prefixPattern = new RegExp(`^${escapedKeyword}[\\s_\\-|·<>:]+`, 'i')
      if (prefixPattern.test(result)) {
        const newResult = result.replace(prefixPattern, '').trim()
        if (newResult.length > 0) {
          result = newResult
        }
      }
    }
    
    // 4. 最后的通用清理
    // 移除末尾的 " - xxx" 格式（如果 xxx 看起来像网站名）
    // 网站名特征：2-20个字符，可能包含中英文
    const genericSuffixPattern = /\s*[-|·]\s*[^\-|·]{2,20}$/
    const beforeGeneric = result
    const genericMatch = result.match(genericSuffixPattern)
    if (genericMatch) {
      // 检查匹配到的内容是否像网站名（包含常见网站词汇）
      const matched = genericMatch[0].toLowerCase()
      const siteIndicators = ['搜索', '首页', '官网', '网', '视频', '音乐', '博客', '论坛', 'search', 'home', 'blog']
      if (siteIndicators.some(ind => matched.includes(ind))) {
        result = result.replace(genericSuffixPattern, '').trim()
      }
    }
    
    // 如果清理后变空了，恢复
    if (!result && beforeGeneric) {
      result = beforeGeneric
    }
    
    return result
  }

  /**
   * 移除标题中的网站后缀，提取核心内容
   * 例如: "视频标题_哔哩哔哩_bilibili" -> "视频标题"
   */
  function removeSiteSuffix(title: string): string {
    // 常见的网站后缀模式（按优先级排序）
    const siteSuffixPatterns = [
      // B站
      /_哔哩哔哩_bilibili$/i,
      /-哔哩哔哩_bilibili$/i,
      /_哔哩哔哩$/i,
      /-哔哩哔哩$/i,
      / - 哔哩哔哩$/i,
      /-bilibili$/i,
      / - bilibili$/i,
      /-哔哩哔哩视频$/i,
      /-哔哩哔哩弹幕视频网.*$/i,
      // YouTube
      / - YouTube$/i,
      // 抖音
      / - 抖音$/i,
      // 腾讯视频
      /_腾讯视频$/i,
      // 爱奇艺
      /-爱奇艺$/i,
      // 优酷
      /-优酷$/i,
      // 小红书
      / - 小红书搜索$/i,
      / - 小红书$/i,
      /_小红书$/i,
      // 微博
      / – 随时随地发现新鲜事$/i,
      / - 微博$/i,
      // Twitter/X
      / \/ X$/i,
      / on X$/i,
      // AI 工具
      / - Kimi$/i,
      / - 豆包$/i,
      // 搜索引擎
      / - 搜索$/i,
      / - Google 搜索$/i,
      / - Google Search$/i,
      /_百度搜索$/i,
      /百度一下.*$/i,
      // 知识/问答
      / - 知乎$/i,
      /-CSDN博客$/i,
      /_.*?的博客-CSDN博客$/i,
      / - Stack Overflow$/i,
      / - 掘金$/i,
      / - 简书$/i,
      /_百度贴吧$/i,
      /【.*?吧】_百度贴吧$/i,
      /-中国知网$/i,
      / - MC百科.*$/i,
      // 电商
      /-淘宝网$/i,
      /-tmall\.com天猫$/i,
      /-天猫$/i,
      /【图片 价格 品牌 报价】-京东$/i,
      /-京东$/i,
      /_闲鱼$/i,
      / \| PikPak$/i,
      // 开发工具
      /^GitHub - /i,
      / · GitHub$/i,
      / \| IEEE Xplore$/i,
      / - IEEE Xplore.*$/i,
      / \| us-east-1$/i,
      / \| ap-southeast-2$/i,
      // 办公/文档
      / - 飞书$/i,
      / · 语雀$/i,
      / - Notion$/i,
      / \| WPS云文档$/i,
      // 地图
      / - 高德地图$/i,
      // 娱乐
      / - 豆瓣$/i,
      / - 微信读书$/i,
      / - 网易云音乐$/i,
      / - QQ音乐.*$/i,
      // 游戏
      / :: Steam 社区市场$/i,
      /^Steam 社区 :: /i,
      / - Google Play.*$/i,
      // 其他
      / - Reddit$/i,
      / \| Medium$/i,
      / - V2EX$/i,
      / - zFrontier 装备前线$/i,
      // 特殊格式
      / - Editorial Manager.*$/i,
      / \| AIP Publishing$/i,
      // 通用模式：末尾的 " - 网站名" 或 " | 网站名"
      /\s*[-|·]\s*[^\-|·]{2,15}$/,
    ]
    
    let result = title
    for (const pattern of siteSuffixPatterns) {
      if (pattern.test(result)) {
        result = result.replace(pattern, '').trim()
        break
      }
    }
    return result
  }

  /**
   * 浏览器历史记录项（来自 Rust）
   */
  interface BrowserHistoryItem {
    title: string
    url: string
    domain: string
    visitTime: number
    visitTimeStr: string
  }

  /**
   * 从浏览器路径判断浏览器类型
   */
  function getBrowserType(path: string): string {
    const pathLower = path.toLowerCase()
    if (pathLower.includes('chrome'))
      return 'chrome'
    if (pathLower.includes('msedge') || pathLower.includes('edge'))
      return 'edge'
    return 'chrome' // 默认
  }

  /**
   * 尝试从浏览器历史匹配标题（单次尝试）
   * @returns 匹配结果或 null（包含 url 用于保存）
   */
  async function tryMatchBrowserHistory(cleanTitle: string, browserType: string, _attempt: number): Promise<{ siteName: string; displayTitle: string; domain: string; visitTimeStr: string; url: string } | null> {
    try {
      // 🔍 调试日志：开始历史匹配
      console.log(`%c[Browser Debug] 🔍 开始历史匹配`, 'color: #2196F3; font-weight: bold')
      console.log(`  浏览器类型: ${browserType}`)
      console.log(`  清理后标题: "${cleanTitle}"`)
      
      const historyItems: BrowserHistoryItem[] = await invoke('get_recent_browser_history', { 
        browser: browserType, 
        limit: 10 
      })
      
      // 🔍 调试日志：Rust 返回的历史记录
      console.log(`%c[Browser Debug] 📚 Rust 返回 ${historyItems.length} 条历史记录`, 'color: #9C27B0')
      if (historyItems.length > 0) {
        console.log('  最近 5 条历史:')
        historyItems.slice(0, 5).forEach((item, i) => {
          console.log(`    ${i + 1}. [${item.visitTimeStr}] "${item.title.substring(0, 50)}${item.title.length > 50 ? '...' : ''}"`)
          console.log(`       域名: ${item.domain}, URL: ${item.url.substring(0, 60)}...`)
        })
      } else {
        console.log(`%c  ⚠️ 没有获取到历史记录！检查浏览器 Profile 路径`, 'color: #FF9800')
      }
      
      if (historyItems.length > 0) {
        // 尝试匹配
        const matched = historyItems.find(item => item.title === cleanTitle)
        
        // 🔍 调试日志：匹配结果
        if (matched) {
          console.log(`%c[Browser Debug] ✅ 标题匹配成功!`, 'color: #4CAF50; font-weight: bold')
          console.log(`  匹配到: "${matched.title}"`)
          console.log(`  URL: ${matched.url}`)
          console.log(`  域名: ${matched.domain}`)
        } else {
          console.log(`%c[Browser Debug] ❌ 标题匹配失败`, 'color: #f44336')
          console.log(`  待匹配标题: "${cleanTitle}"`)
          console.log('  历史标题对比:')
          historyItems.slice(0, 3).forEach((item, i) => {
            const isSame = item.title === cleanTitle
            const similarity = calculateSimilarity(cleanTitle, item.title)
            console.log(`    ${i + 1}. ${isSame ? '✓' : '✗'} (相似度: ${similarity}%) "${item.title.substring(0, 60)}${item.title.length > 60 ? '...' : ''}"`)
          })
        }
        
        if (matched) {
          const siteName = DOMAIN_TO_SITE[matched.domain.toLowerCase()] 
            || DOMAIN_TO_SITE[getMainDomain(matched.domain).toLowerCase()]
            || matched.domain
          
          // 先尝试硬规则（处理 Gemini 等特殊情况）
          const rulesResult = extractBrowserTitleByRules(cleanTitle, cleanTitle)
          if (rulesResult !== cleanTitle) {
            // 硬规则匹配成功，提取显示内容
            // 如果结果是 [站点名] 格式（clearContent=true），displayTitle 为空
            const bracketMatch = rulesResult.match(/^\[([^\]]+)\](.*)$/)
            if (bracketMatch) {
              return { 
                siteName: bracketMatch[1], 
                displayTitle: bracketMatch[2].trim(), 
                domain: matched.domain, 
                visitTimeStr: matched.visitTimeStr, 
                url: matched.url 
              }
            }
          }
          
          // 硬规则没匹配，使用域名清理
          let displayTitle = cleanTitleByDomain(cleanTitle, matched.domain, siteName)
          if (!displayTitle) {
            displayTitle = '首页'
          }
          
          console.log(`%c[Browser Debug] 📝 最终结果: [${siteName}]${displayTitle}`, 'color: #4CAF50')
          
          return { siteName, displayTitle, domain: matched.domain, visitTimeStr: matched.visitTimeStr, url: matched.url }
        }
      }
    }
    catch (e) {
      console.log(`%c[Browser Debug] ❌ 历史匹配异常: ${e}`, 'color: #f44336; font-weight: bold')
      logDebug(`历史匹配失败: ${e}`, 'warning')
    }
    return null
  }

  /**
   * 计算两个字符串的相似度（用于调试）
   */
  function calculateSimilarity(str1: string, str2: string): number {
    if (str1 === str2) return 100
    if (!str1 || !str2) return 0
    
    const longer = str1.length > str2.length ? str1 : str2
    const shorter = str1.length > str2.length ? str2 : str1
    
    if (longer.length === 0) return 100
    
    // 简单的包含检查
    if (longer.includes(shorter) || shorter.includes(longer)) {
      return Math.round((shorter.length / longer.length) * 100)
    }
    
    // 计算公共前缀长度
    let commonPrefix = 0
    for (let i = 0; i < shorter.length; i++) {
      if (shorter[i] === longer[i]) commonPrefix++
      else break
    }
    
    return Math.round((commonPrefix / longer.length) * 100)
  }

  /**
   * 提取窗口标题的关键部分（用于显示和比较）
   * 对于浏览器：
   * 1. 先用硬规则快速显示（Chrome 写入 History 有 5-10 秒延迟）
   * 2. 同时尝试从历史匹配（可能匹配到，也可能匹配不到）
   * 3. 如果历史匹配成功，使用历史结果；否则使用硬规则结果
   */
  async function extractDisplayTitleAsync(path: string, title: string): Promise<{ title: string; url?: string }> {
    // 浏览器处理
    if (isBrowserProgram(path)) {
      // 🔍 调试日志：浏览器标题处理开始
      console.log(`%c[Browser Debug] ═══════════════════════════════════════`, 'color: #2196F3')
      console.log(`%c[Browser Debug] 🌐 检测到浏览器窗口`, 'color: #2196F3; font-weight: bold')
      console.log(`  程序路径: ${path}`)
      console.log(`  原始标题: "${title.substring(0, 100)}${title.length > 100 ? '...' : ''}"`)
      
      const cleanTitle = cleanBrowserTitle(title)
      const browserType = getBrowserType(path)
      
      console.log(`  浏览器类型: ${browserType}`)
      
      // 尝试历史匹配
      const matchResult = await tryMatchBrowserHistory(cleanTitle, browserType, 1)
      
      if (matchResult) {
        const result = `[${matchResult.siteName}]${matchResult.displayTitle}`
        console.log(`%c[Browser Debug] ✅ 最终结果（历史匹配）: "${result}"`, 'color: #4CAF50; font-weight: bold')
        console.log(`  绑定 URL: ${matchResult.url}`)
        console.log(`%c[Browser Debug] ═══════════════════════════════════════`, 'color: #2196F3')
        return { title: result, url: matchResult.url }
      }
      
      // 历史匹配失败，使用硬规则
      const rulesResult = extractBrowserTitleByRules(cleanTitle, title)
      if (rulesResult !== title && rulesResult !== cleanTitle) {
        console.log(`%c[Browser Debug] ⚠️ 最终结果（硬规则）: "${rulesResult}"`, 'color: #FF9800; font-weight: bold')
        console.log(`  未绑定 URL（历史匹配失败）`)
        console.log(`%c[Browser Debug] ═══════════════════════════════════════`, 'color: #2196F3')
        return { title: rulesResult }
      }
      
      console.log(`%c[Browser Debug] ⚠️ 最终结果（仅清理）: "${cleanTitle}"`, 'color: #FF9800; font-weight: bold')
      console.log(`  未绑定 URL（历史匹配失败，硬规则也未匹配）`)
      console.log(`%c[Browser Debug] ═══════════════════════════════════════`, 'color: #2196F3')
      return { title: cleanTitle }
    }
    
    // 非浏览器程序使用同步方法
    return { title: extractDisplayTitle(path, title) }
  }

  /**
   * 从域名提取主域名（如 gemini.google.com → google.com）
   */
  function getMainDomain(domain: string): string {
    const parts = domain.split('.')
    if (parts.length >= 2) {
      return parts.slice(-2).join('.')
    }
    return domain
  }

  /**
   * 使用规则表处理浏览器标题（兜底方案）
   */
  function extractBrowserTitleByRules(cleanTitle: string, originalTitle: string): string {
    // 已知网站的精确匹配规则（基于实际浏览历史分析）
    // keepMatch: 保留匹配的内容（如编号），不移除
    const knownSitePatterns: Array<{ pattern: RegExp; prefix: string; siteName: string; clearContent?: boolean; keepMatch?: boolean }> = [
        // ==================== 视频网站 ====================
        // B站/哔哩哔哩 - 多种格式
        { pattern: /_哔哩哔哩_bilibili$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /-哔哩哔哩_bilibili$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /_哔哩哔哩$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /-哔哩哔哩$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: / - 哔哩哔哩$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /-bilibili$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: / - bilibili$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /-哔哩哔哩视频$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        { pattern: /-哔哩哔哩弹幕视频网.*$/i, prefix: '[B站]', siteName: '哔哩哔哩' },
        // YouTube
        { pattern: / - YouTube$/i, prefix: '[YouTube]', siteName: 'YouTube' },
        // 抖音
        { pattern: /^抖音-记录美好生活$/i, prefix: '[抖音]', siteName: '抖音', clearContent: true },
        { pattern: /^抖音-/i, prefix: '[抖音]', siteName: '抖音' },
        { pattern: / - 抖音$/i, prefix: '[抖音]', siteName: '抖音' },
        // 腾讯视频
        { pattern: /_腾讯视频$/i, prefix: '[腾讯视频]', siteName: '腾讯视频' },
        // 爱奇艺
        { pattern: /-爱奇艺$/i, prefix: '[爱奇艺]', siteName: '爱奇艺' },
        // 优酷
        { pattern: /-优酷$/i, prefix: '[优酷]', siteName: '优酷' },
        
        // ==================== 社交媒体 ====================
        // 小红书 - 多种格式
        { pattern: /^你的生活兴趣社区.*小红书$/i, prefix: '[小红书]', siteName: '小红书', clearContent: true },
        { pattern: /^小红书.*你的生活兴趣社区$/i, prefix: '[小红书]', siteName: '小红书', clearContent: true },
        { pattern: /^小红书 - /i, prefix: '[小红书]', siteName: '小红书' },
        { pattern: / - 小红书搜索$/i, prefix: '[小红书]', siteName: '小红书' },
        { pattern: / - 小红书$/i, prefix: '[小红书]', siteName: '小红书' },
        { pattern: /_小红书$/i, prefix: '[小红书]', siteName: '小红书' },
        // 微博
        { pattern: /^微博$/i, prefix: '[微博]', siteName: '微博', clearContent: true },
        { pattern: /^微博 – 随时随地发现新鲜事$/i, prefix: '[微博]', siteName: '微博', clearContent: true },
        { pattern: / – 随时随地发现新鲜事$/i, prefix: '[微博]', siteName: '微博' },
        { pattern: / - 微博$/i, prefix: '[微博]', siteName: '微博' },
        // Twitter/X
        { pattern: /^x\.com$/i, prefix: '[X]', siteName: 'X', clearContent: true },
        { pattern: / \/ X$/i, prefix: '[X]', siteName: 'X' },
        { pattern: / on X$/i, prefix: '[X]', siteName: 'X' },
        // Instagram
        { pattern: /^Instagram$/i, prefix: '[Instagram]', siteName: 'Instagram', clearContent: true },
        
        // ==================== AI 工具 ====================
        // ChatGPT
        { pattern: /^ChatGPT$/i, prefix: '[ChatGPT]', siteName: 'ChatGPT', clearContent: true },
        { pattern: /^ChatGPT - /i, prefix: '[ChatGPT]', siteName: 'ChatGPT' },
        // Consensus (ChatGPT GPT 插件)
        { pattern: /^Consensus$/i, prefix: '[ChatGPT]', siteName: 'Consensus', clearContent: true },
        { pattern: /^Consensus - /i, prefix: '[ChatGPT]', siteName: 'Consensus' },
        // Kimi
        { pattern: /^Kimi - 会推理解析，能深度思考的AI助手$/i, prefix: '[Kimi]', siteName: 'Kimi', clearContent: true },
        { pattern: / - Kimi$/i, prefix: '[Kimi]', siteName: 'Kimi' },
        { pattern: /^Kimi \|/i, prefix: '[Kimi]', siteName: 'Kimi' },
        { pattern: /^Kimi - /i, prefix: '[Kimi]', siteName: 'Kimi' },
        // Kiro (AWS IDE)
        { pattern: /^Kiro: Agentic AI development from prototype to production$/i, prefix: '[Kiro]', siteName: 'Kiro', clearContent: true },
        { pattern: /^Kiro$/i, prefix: '[Kiro]', siteName: 'Kiro', clearContent: true },
        { pattern: / - Kiro$/i, prefix: '[Kiro]', siteName: 'Kiro' },
        // Google Gemini - 任何包含 Gemini 的标题都转为 [Gemini]
        { pattern: /Gemini/i, prefix: '[Gemini]', siteName: 'Gemini', clearContent: true },
        // 豆包
        { pattern: / - 豆包$/i, prefix: '[豆包]', siteName: '豆包' },
        { pattern: /^豆包 - /i, prefix: '[豆包]', siteName: '豆包' },
        
        // ==================== 搜索引擎 ====================
        // Bing
        { pattern: / - 搜索$/i, prefix: '[Bing]', siteName: 'Bing' },
        // Google
        { pattern: / - Google 搜索$/i, prefix: '[Google]', siteName: 'Google' },
        { pattern: / - Google Search$/i, prefix: '[Google]', siteName: 'Google' },
        // 百度
        { pattern: /_百度搜索$/i, prefix: '[百度]', siteName: '百度' },
        { pattern: /百度一下.*$/i, prefix: '[百度]', siteName: '百度' },
        
        // ==================== 知识/问答 ====================
        // 知乎
        { pattern: / - 知乎$/i, prefix: '[知乎]', siteName: '知乎' },
        // CSDN
        { pattern: /-CSDN博客$/i, prefix: '[CSDN]', siteName: 'CSDN' },
        { pattern: /_.*?的博客-CSDN博客$/i, prefix: '[CSDN]', siteName: 'CSDN' },
        // Stack Overflow
        { pattern: / - Stack Overflow$/i, prefix: '[StackOverflow]', siteName: 'Stack Overflow' },
        // 掘金
        { pattern: / - 掘金$/i, prefix: '[掘金]', siteName: '掘金' },
        // 简书
        { pattern: / - 简书$/i, prefix: '[简书]', siteName: '简书' },
        // 百度贴吧
        { pattern: /_百度贴吧$/i, prefix: '[贴吧]', siteName: '百度贴吧' },
        { pattern: /【.*?吧】_百度贴吧$/i, prefix: '[贴吧]', siteName: '百度贴吧' },
        // 中国知网
        { pattern: /-中国知网$/i, prefix: '[知网]', siteName: '中国知网' },
        // MC百科
        { pattern: / - MC百科.*$/i, prefix: '[MC百科]', siteName: 'MC百科' },
        
        // ==================== 电商 ====================
        // 淘宝
        { pattern: /-淘宝网$/i, prefix: '[淘宝]', siteName: '淘宝' },
        // 天猫
        { pattern: /-tmall\.com天猫$/i, prefix: '[天猫]', siteName: '天猫' },
        { pattern: /-天猫$/i, prefix: '[天猫]', siteName: '天猫' },
        // 京东
        { pattern: /【图片 价格 品牌 报价】-京东$/i, prefix: '[京东]', siteName: '京东' },
        { pattern: /-京东$/i, prefix: '[京东]', siteName: '京东' },
        // 闲鱼
        { pattern: /_闲鱼$/i, prefix: '[闲鱼]', siteName: '闲鱼' },
        { pattern: / - 闲不住？上闲鱼！$/i, prefix: '[闲鱼]', siteName: '闲鱼', clearContent: true },
        // PikPak
        { pattern: / \| PikPak$/i, prefix: '[PikPak]', siteName: 'PikPak' },
        
        // ==================== 开发工具 ====================
        // GitHub
        { pattern: /^GitHub - /i, prefix: '[GitHub]', siteName: 'GitHub' },
        { pattern: / · GitHub$/i, prefix: '[GitHub]', siteName: 'GitHub' },
        // IEEE
        { pattern: / \| IEEE Xplore$/i, prefix: '[IEEE]', siteName: 'IEEE' },
        { pattern: / - IEEE Xplore.*$/i, prefix: '[IEEE]', siteName: 'IEEE' },
        // AWS Console
        { pattern: / \| us-east-1$/i, prefix: '[AWS]', siteName: 'AWS' },
        { pattern: / \| ap-southeast-2$/i, prefix: '[AWS]', siteName: 'AWS' },
        { pattern: /^AWS Console - /i, prefix: '[AWS]', siteName: 'AWS' },
        
        // ==================== 办公/文档 ====================
        // 飞书
        { pattern: / - 飞书$/i, prefix: '[飞书]', siteName: '飞书' },
        // 语雀
        { pattern: / · 语雀$/i, prefix: '[语雀]', siteName: '语雀' },
        // Notion
        { pattern: / - Notion$/i, prefix: '[Notion]', siteName: 'Notion' },
        // 金山文档
        { pattern: / \| WPS云文档$/i, prefix: '[金山文档]', siteName: '金山文档' },
        // 夸克网盘
        { pattern: /^夸克网盘分享$/i, prefix: '[夸克]', siteName: '夸克', clearContent: true },
        // QQ邮箱
        { pattern: /^QQ邮箱$/i, prefix: '[QQ邮箱]', siteName: 'QQ邮箱', clearContent: true },
        { pattern: / - QQ邮箱$/i, prefix: '[QQ邮箱]', siteName: 'QQ邮箱' },
        
        // ==================== 地图/出行 ====================
        // 高德地图
        { pattern: / - 高德地图$/i, prefix: '[高德]', siteName: '高德地图' },
        { pattern: /^高德地图$/i, prefix: '[高德]', siteName: '高德地图', clearContent: true },
        
        // ==================== 娱乐/阅读 ====================
        // 豆瓣
        { pattern: / - 豆瓣$/i, prefix: '[豆瓣]', siteName: '豆瓣' },
        // 微信读书
        { pattern: / - 微信读书$/i, prefix: '[微信读书]', siteName: '微信读书' },
        // 网易云音乐
        { pattern: / - 网易云音乐$/i, prefix: '[网易云]', siteName: '网易云音乐' },
        // QQ音乐
        { pattern: / - QQ音乐.*$/i, prefix: '[QQ音乐]', siteName: 'QQ音乐' },
        // 看漫画
        { pattern: / - 看漫画手机版$/i, prefix: '[漫画]', siteName: '看漫画' },
        
        // ==================== 游戏 ====================
        // Steam
        { pattern: / :: Steam 社区市场$/i, prefix: '[Steam]', siteName: 'Steam' },
        { pattern: /^Steam 社区 :: /i, prefix: '[Steam]', siteName: 'Steam' },
        // Google Play
        { pattern: / - Google Play.*$/i, prefix: '[Play商店]', siteName: 'Google Play' },
        
        // ==================== 其他 ====================
        // Reddit
        { pattern: / - Reddit$/i, prefix: '[Reddit]', siteName: 'Reddit' },
        // Medium
        { pattern: / \| Medium$/i, prefix: '[Medium]', siteName: 'Medium' },
        // V2EX
        { pattern: / - V2EX$/i, prefix: '[V2EX]', siteName: 'V2EX' },
        // zFrontier
        { pattern: / - zFrontier 装备前线$/i, prefix: '[zFrontier]', siteName: 'zFrontier' },
        { pattern: /^zFrontier 装备前线$/i, prefix: '[zFrontier]', siteName: 'zFrontier', clearContent: true },
        
        // ==================== 特殊格式（网站名在开头） ====================
        // Editorial Manager
        { pattern: /^Editorial Manager.*$/i, prefix: '[投稿系统]', siteName: 'Editorial Manager', clearContent: true },
        { pattern: / - Editorial Manager.*$/i, prefix: '[投稿系统]', siteName: 'Editorial Manager' },
        // AIP Publishing
        { pattern: / \| AIP Publishing$/i, prefix: '[AIP]', siteName: 'AIP Publishing' },
      ]
      
      let sitePrefix = ''
      let matched = false
      let shouldClearContent = false
      
      // 先尝试已知网站的精确匹配
      for (const { pattern, prefix, clearContent, keepMatch } of knownSitePatterns) {
        if (pattern.test(cleanTitle)) {
          sitePrefix = prefix
          shouldClearContent = !!clearContent
          // 移除网站后缀以使标题更简洁（除非 keepMatch 为 true）
          if (!keepMatch) {
            cleanTitle = cleanTitle.replace(pattern, '').trim()
          }
          matched = true
          break
        }
      }
      
      // 如果没有匹配到已知网站，尝试通用规则：检测标题末尾的 " - 网站名" 或 " | 网站名" 格式
      if (!matched) {
        // 匹配 " - 网站名" 或 " | 网站名" 或 " · 网站名" 格式（网站名2-15个字符）
        const genericPattern = /\s*[-|·]\s*([^\-|·]{2,15})$/
        const genericMatch = cleanTitle.match(genericPattern)
        if (genericMatch) {
          let siteName = genericMatch[1].trim()
          // 排除一些不是网站名的情况（如文件路径、数字等）
          if (siteName && !/^[\d\s\\/:.]+$/.test(siteName) && !/\.(com|cn|org|net|html|js|css)$/i.test(siteName)) {
            // 尝试从映射表中获取标准化的站点名称
            const siteNameLower = siteName.toLowerCase()
            for (const [key, value] of Object.entries(SITE_NAME_MAP)) {
              if (siteNameLower.includes(key.toLowerCase())) {
                siteName = value
                break
              }
            }
            sitePrefix = `[${siteName}]`
            cleanTitle = cleanTitle.replace(genericPattern, '').trim()
          }
        }
      }
      
    // 添加前缀
    if (sitePrefix) {
      // 如果需要清空内容，返回前缀+首页
      if (shouldClearContent) {
        return sitePrefix + '首页'
      }
      
      // 处理首页/通用标题的情况
      const homepageTitles = [
        '你的生活兴趣社区',  // 小红书首页
        '通知',  // 小红书通知
        '消息中心',  // B站消息
        '动态首页',  // B站动态
        '主页',  // X/Twitter
        '首页',
        'Home',
      ]
      
      if (!cleanTitle || homepageTitles.some(h => cleanTitle === h || cleanTitle.startsWith(h))) {
        // 首页类标题，显示站点名+首页
        return sitePrefix + '首页'
      }
      
      return sitePrefix + cleanTitle
    }
    
    // 如果清理后标题为空或与原标题相同（未匹配到后缀），返回原标题
    if (cleanTitle && cleanTitle !== originalTitle) {
      return cleanTitle.trim()
    }
    
    return originalTitle
  }

  /**
   * 提取窗口标题的关键部分（用于显示和比较）- 同步版本，用于非浏览器程序
   */
  function extractDisplayTitle(path: string, title: string): string {
    const pathLower = path.toLowerCase()
    let result = title
    
    // 移除未保存标记 ● 或 ◯
    result = result.replace(/^[●◯]\s*/, '')
    
    // Obsidian: 提取笔记名
    if (pathLower.includes('obsidian')) {
      // 如果标题是完整文件路径，提取文件名
      if (result.includes('\\') || result.includes('/')) {
        const lastBackslash = result.lastIndexOf('\\')
        const lastSlash = result.lastIndexOf('/')
        const lastSeparator = Math.max(lastBackslash, lastSlash)
        if (lastSeparator !== -1) {
          let fileName = result.substring(lastSeparator + 1)
          fileName = fileName.replace(/\.md$/i, '')
          return fileName
        }
      }
      
      // 移除 (working) 后缀
      result = result.replace(/\s*\(working\)\s*$/i, '')
      
      // 尝试匹配 "{笔记名} - working - Obsidian vX.X.X" 格式
      const workingMatch = result.match(/^(.+?)\s*-\s*working\s*-\s*Obsidian/i)
      if (workingMatch) {
        return workingMatch[1].trim()
      }
      
      // 尝试匹配 "{笔记名} - {库名} - Obsidian" 格式（3段）
      const fullMatch = result.match(/^(.+?)\s*-\s*(.+?)\s*-\s*Obsidian/i)
      if (fullMatch) {
        const secondPart = fullMatch[2].trim()
        if (secondPart.toLowerCase() === 'working') {
          return fullMatch[1].trim()
        }
        return fullMatch[1].trim()
      }
      
      // 尝试匹配 "{库名} - Obsidian" 格式（2段，没有打开笔记）
      const vaultOnlyMatch = result.match(/^(.+?)\s*-\s*Obsidian/i)
      if (vaultOnlyMatch) {
        return ''  // 返回空，让调用方跳过
      }
      
      // 尝试匹配 "Obsidian - {笔记名}" 格式
      const simpleMatch = result.match(/^Obsidian\s*-\s*(.+)$/i)
      if (simpleMatch) {
        return simpleMatch[1].trim()
      }
      
      // 如果标题就是 "Obsidian"，返回空
      if (result.toLowerCase() === 'obsidian') {
        return ''
      }
      
      return result
    }
    
    // Zotero: 移除 " - Zotero" 后缀
    if (pathLower.includes('zotero')) {
      result = result.replace(/\s*-\s*Zotero$/i, '')
      return result
    }
    
    // Microsoft Word: 移除 " - Word" 后缀和 .docx 扩展名
    if (pathLower.includes('winword') || pathLower.includes('word')) {
      result = result.replace(/\s*-\s*Word$/i, '')
      result = result.replace(/\.docx?$/i, '')
      return result
    }
    
    // Microsoft Excel: 移除 " - Excel" 后缀
    if (pathLower.includes('excel')) {
      result = result.replace(/\s*-\s*Excel$/i, '')
      result = result.replace(/\.xlsx?$/i, '')
      return result
    }
    
    // Microsoft PowerPoint: 移除 " - PowerPoint" 后缀
    if (pathLower.includes('powerpnt') || pathLower.includes('powerpoint')) {
      result = result.replace(/\s*-\s*PowerPoint$/i, '')
      result = result.replace(/\.pptx?$/i, '')
      return result
    }
    
    // MATLAB: 移除版本号
    if (pathLower.includes('matlab')) {
      // "MATLAB R2023b" -> "MATLAB"
      result = result.replace(/\s*R\d{4}[ab]$/i, '')
      return result
    }
    
    // VSCode/Kiro 格式: "file - workspace - Program"
    // 提取工作区名（倒数第二段）
    const workspace = parseVSCodeWorkspaceFromTitle(result)
    if (workspace) {
      // 检查是否是无效的 VSCode 标题
      if (!isValidVSCodeTitle(workspace)) {
        return ''  // 返回空，让调用方记录为无标题
      }
      return workspace
    }
    
    // 检查原始标题是否是无效的 VSCode 标题
    if (pathLower.includes('code.exe') && !isValidVSCodeTitle(result)) {
      return ''
    }
    
    // 如果不是已知格式，直接使用完整标题
    return result
  }

  /**
   * 结束当前 Activity 并写入数据库
   * 现在 title 直接存储在 Activity 表中，不再需要 Remark
   * 
   * 对于浏览器：如果标题没有 [站点名] 前缀，尝试从历史记录更新
   * （因为 Chrome 写入 History 有延迟，在 Activity 结束时历史记录应该已经写入）
   */
  /**
   * 获取某个时间戳所在日期的午夜时间（00:00:00）
   */
  function getMidnight(timestamp: number): number {
    const date = new Date(timestamp)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }

  /**
   * 检查两个时间戳是否在同一天
   */
  function isSameDay(time1: number, time2: number): boolean {
    return getMidnight(time1) === getMidnight(time2)
  }

  async function endCurrentActivity() {
    if (!currentActivity) return
    
    // 保存到局部变量，避免异步操作期间 currentActivity 被修改
    const activity = currentActivity
    currentActivity = null  // 立即清除，防止重复处理
    
    const endTime = Date.now()
    const duration = Math.round((endTime - activity.startTime) / 1000)
    const programName = activity.path.split('\\').pop() || activity.path
    
    // 如果时长太短（< 1秒），跳过
    if (duration < 1) {
      return
    }
    
    // 检查是否跨天，如果跨天则拆分
    if (!isSameDay(activity.startTime, endTime)) {
      await saveActivityWithSplit(activity, endTime, programName)
      return
    }
    
    // 检查程序是否开启了记录窗口标题
    const program = monitor.whiteList.find(p => p.id === activity.programId)
    const shouldRecordTitle = program?.useTitle !== 0  // 默认开启(1)或未设置
    let titleToSave = shouldRecordTitle ? activity.title : ''
    
    // 对于浏览器：尝试从历史记录更新标题和 URL
    // Chrome 写入 History 有 5-10 秒延迟，在 Activity 结束时历史记录应该已经写入
    // 如果开始时已经匹配成功，使用 activity.url
    let urlToSave: string | undefined = activity.url
    
    // 只有在启用 URL 记录时才进行历史匹配
    if (config.value.browserRecordUrl) {
      // 需要匹配的情况：
      // 1. 标题没有 [站点名] 前缀（硬规则也没匹配上）
      // 2. 或者标题有前缀但没有 URL（硬规则匹配了但没获取到 URL）
      const needMatch = !titleToSave.startsWith('[') || !urlToSave
      
      if (shouldRecordTitle && isBrowserProgram(activity.path) && needMatch) {
        const browserType = getBrowserType(activity.path)
        const matchResult = await tryMatchBrowserHistory(activity.originalTitle, browserType, 1)
        
        if (matchResult) {
          const newTitle = `[${matchResult.siteName}]${matchResult.displayTitle}`
          if (!titleToSave.startsWith('[')) {
            titleToSave = newTitle
          }
          urlToSave = matchResult.url
        }
      }
    }
    else {
      // 不记录 URL
      urlToSave = undefined
    }
    
    // 只有在未匹配成功时才保存 originalTitle（用于后续匹配）
    // 匹配成功（有 url）后不需要保存 originalTitle，节省存储空间
    // 如果不记录 URL，也不需要保存 originalTitle
    const originalTitleToSave = (isBrowserProgram(activity.path) && config.value.browserRecordUrl && !urlToSave) ? activity.originalTitle : undefined
    
    try {
      if (activity.activityId) {
        await db.activity.update(activity.activityId, { end: endTime })
        logDebug(`📝 END #${activity.activityId} ${programName} (${duration}s)`, 'muted')
      }
      else {
        const { lastInsertId } = await db.activity.insert({
          programId: activity.programId,
          start: activity.startTime,
          end: endTime,
          title: titleToSave,
          originalTitle: originalTitleToSave,
          url: urlToSave,
        })
        // 关键日志：保存 Activity
        const shortTitle = titleToSave.length > 30 ? titleToSave.substring(0, 30) + '...' : titleToSave
        logKey(`💾 ${programName} "${shortTitle}" (${duration}s)`, 'db')
      }
    }
    catch (e) {
      logWarn(`❌ 保存失败: ${e}`, 'color: #f44336')
    }
  }

  /**
   * 保存跨天的 Activity，拆分成多条记录
   * 例如：23:30 - 01:30 会拆分成 23:30-00:00 和 00:00-01:30
   */
  async function saveActivityWithSplit(
    activity: NonNullable<typeof currentActivity>,
    endTime: number,
    programName: string
  ) {
    const program = monitor.whiteList.find(p => p.id === activity.programId)
    const shouldRecordTitle = program?.useTitle !== 0
    const titleToSave = shouldRecordTitle ? activity.title : ''
    const originalTitleToSave = isBrowserProgram(activity.path) ? activity.originalTitle : undefined
    
    // 计算需要拆分的天数
    let currentStart = activity.startTime
    const segments: Array<{ start: number; end: number }> = []
    
    while (!isSameDay(currentStart, endTime)) {
      // 当前段结束于当天的 23:59:59.999
      const dayEnd = getMidnight(currentStart) + 24 * 60 * 60 * 1000 - 1
      segments.push({ start: currentStart, end: dayEnd })
      // 下一段从第二天 00:00:00 开始
      currentStart = dayEnd + 1
    }
    // 最后一段
    segments.push({ start: currentStart, end: endTime })
    
    // 保存每一段
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]
      const segDuration = Math.round((seg.end - seg.start) / 1000)
      
      // 跳过时长太短的段
      if (segDuration < 1) continue
      
      try {
        await db.activity.insert({
          programId: activity.programId,
          start: seg.start,
          end: seg.end,
          title: titleToSave,
          originalTitle: originalTitleToSave,
        })
      }
      catch (e) {
        logWarn(`❌ 跨天保存失败: ${e}`, 'color: #f44336')
      }
    }
    
    logKey(`🌙 跨天拆分完成，共 ${segments.length} 段`, 'info')
  }

  /**
   * 开始新的 Activity
   * @param originalTitle 原始标题（浏览器用于后续历史匹配）
   * @param url 历史匹配成功时的 URL
   */
  function startNewActivity(path: string, displayTitle: string, programId: number, originalTitle?: string, url?: string) {
    const programName = path.split('\\').pop() || path
    const finalOriginalTitle = (originalTitle && originalTitle.trim()) ? originalTitle : displayTitle
    
    currentActivity = {
      path,
      title: displayTitle,
      originalTitle: finalOriginalTitle,
      programId,
      startTime: Date.now(),
      url,
    }
    
    // 关键日志：开始新 Activity
    const shortTitle = displayTitle.length > 35 ? displayTitle.substring(0, 35) + '...' : displayTitle
    logKey(`▶ ${programName} "${shortTitle}"`, 'success')
  }

  /**
   * 处理窗口变化事件
   * 核心逻辑：窗口/标题变化 = Activity 切换
   */
  async function handleWindowChanged(payload: WindowChangedPayload) {
    const { title, path } = payload
    const pathLower = path.toLowerCase()
    const programName = path.split('\\').pop() || path

    // 检查是否是白名单中的程序
    const program = monitor.whiteList.find(p => {
      const whitePath = p.path.toLowerCase()
      if (whitePath === pathLower) return true
      const whiteExe = whitePath.split(/[\\\/]/).pop()
      const currentExe = pathLower.split(/[\\\/]/).pop()
      return whiteExe === currentExe
    })
    
    if (!program) {
      if (currentActivity) {
        logDebug(`⏭ 非白名单: ${programName}`, 'muted')
        await endCurrentActivity()
      }
      return
    }

    // 检查程序是否开启了记录窗口标题
    const shouldRecordTitle = program.useTitle !== 0

    // 提取显示标题
    let displayTitle = ''
    let originalTitle = ''
    let matchedUrl: string | undefined
    if (shouldRecordTitle) {
      if (isBrowserProgram(path)) {
        // 检查是否启用浏览器标题记录
        if (!config.value.browserRecordTitle) {
          // 不记录浏览器标题，只记录程序
          displayTitle = ''
          originalTitle = ''
        }
        else {
          originalTitle = cleanBrowserTitle(title)
          // 检查是否启用 URL 记录
          if (config.value.browserRecordUrl) {
            // 启用 URL 记录，进行历史匹配
            const result = await extractDisplayTitleAsync(path, title)
            displayTitle = result.title
            matchedUrl = result.url
          }
          else {
            // 不记录 URL，只使用硬规则处理标题
            const cleanTitle = cleanBrowserTitle(title)
            const rulesResult = extractBrowserTitleByRules(cleanTitle, title)
            if (rulesResult !== title && rulesResult !== cleanTitle) {
              displayTitle = rulesResult
            }
            else {
              displayTitle = cleanTitle
            }
          }
        }
      }
      else if (isMatlabProgram(path)) {
        // MATLAB 追踪
        if (config.value.matlabTrackingEnabled) {
          // 尝试从状态文件获取工作目录和当前文件
          logKey(`[MATLAB] 检测到 MATLAB 窗口, PID=${payload.processId}`, 'info')
          const matlabStatus = await getMatlabStatusByPid(payload.processId)
          logKey(`[MATLAB] 状态文件结果: ${matlabStatus ? JSON.stringify(matlabStatus) : 'null'}`, 'info')
          if (matlabStatus) {
            // 使用自定义层级显示
            displayTitle = formatMatlabTitle(
              matlabStatus.file,
              matlabStatus.pwd,
              config.value.matlabCustomPath,
              config.value.matlabPathStartLevel,
              config.value.matlabPathLevels
            )
            originalTitle = displayTitle
            logDebug(`[MATLAB] 格式化标题: ${displayTitle}`, 'info')
          }
          else {
            // 没有状态文件，使用原始标题但需要过滤
            const rawTitle = extractDisplayTitle(path, title)
            if (!isValidMatlabTitle(rawTitle)) {
              // 无效标题（Figure、变量名等），清空标题但仍记录软件使用
              logKey(`[MATLAB] 过滤无效标题，记录为无标题: ${rawTitle}`, 'muted')
              displayTitle = ''
              originalTitle = ''
            } else {
              logKey(`[MATLAB] 没有找到状态文件，使用原始标题: ${rawTitle}`, 'warning')
              displayTitle = rawTitle
              originalTitle = displayTitle
            }
          }
        }
        else {
          // MATLAB 追踪未启用，清空标题但仍记录软件使用时间
          logDebug(`[MATLAB] 追踪未启用，记录为无标题`, 'muted')
          displayTitle = ''
          originalTitle = ''
        }
      }
      else {
        // 其他程序
        displayTitle = extractDisplayTitle(path, title)
        originalTitle = displayTitle
      }
    }
    
    // 全局屏蔽的无效标题列表（系统窗口、临时窗口、浏览器新标签页等）
    const blockedTitles = [
      '系统托盘溢出窗口',
      'System Tray Overflow',
      '任务切换',
      'Task Switching',
      '运行',
      'Run',
      '新建文件夹',
      'New Folder',
      // 浏览器新标签页/无效页面
      '新建标签页',
      'New Tab',
      '新标签页',
      '起始页',
      'Start Page',
      '无标题',
      'Untitled',
      '无标签',
      // 加载中/错误页面
      'Just a moment...',
      '502: Bad gateway',
      // Chrome 内部页面（不会被记录到 History 数据库）
      '历史记录',
      'History',
      '下载内容',
      'Downloads',
      '书签',
      'Bookmarks',
      '设置',
      'Settings',
      '扩展程序',
      'Extensions',
      // Office 三件套对话框
      '另存为',
      'Save As',
      '确认另存为',
      'Confirm Save As',
      '打开',
      'Open',
      '插入图片',
      'Insert Picture',
      '打印',
      'Print',
    ]
    
    // 如果开启了标题记录，过滤掉空标题或无效标题
    if (shouldRecordTitle && (!displayTitle || displayTitle.trim().length < 2 || displayTitle === 'Unknown')) {
      logDebug(`⏭ 无效标题: "${displayTitle}"`, 'muted')
      return
    }
    
    // 检查是否在全局屏蔽列表中
    if (shouldRecordTitle && blockedTitles.some(blocked => displayTitle.includes(blocked))) {
      logDebug(`⏭ 屏蔽标题: "${displayTitle}"`, 'muted')
      return
    }
    
    // 检查是否是 URL 格式的标题（页面还没加载完成时的临时状态）
    // 例如: "xiaohongshu.com/user/profile/..." 或 "myaccount.google.com/..."
    if (shouldRecordTitle && isBrowserProgram(path)) {
      const urlPattern = /^[a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z]{2,}\//
      if (urlPattern.test(displayTitle)) {
        logDebug(`⏭ URL格式标题: "${displayTitle.substring(0, 40)}..."`, 'muted')
        return
      }
    }

    // 应用过滤规则
    if (shouldRecordTitle && program.filterRules) {
      const rules = parseFilterRules(program.filterRules)
      if (rules.length > 0) {
        const result = applyFilterRules(displayTitle, rules)
        if (result.blocked) {
          return
        }
        if (result.title !== displayTitle) {
          displayTitle = result.title || ''
        }
      }
    }

    // 检查是否需要切换 Activity
    let needSwitch = false
    if (!currentActivity) {
      // 没有当前 Activity，需要开始新的
      needSwitch = true
    }
    else if (currentActivity.path.toLowerCase() !== pathLower) {
      // 程序切换，需要切换 Activity
      needSwitch = true
    }
    else if (shouldRecordTitle && currentActivity.title !== displayTitle) {
      // 开启了标题记录，且标题变化，需要切换 Activity
      needSwitch = true
    }
    // 如果没有开启标题记录，只要是同一个程序就不切换

    if (!needSwitch) {
      // 同一个程序、同一个窗口标题（或不记录标题），无需操作
      return
    }

    // 结束旧 Activity
    if (currentActivity) {
      await endCurrentActivity()
    }

    // 开始新 Activity
    startNewActivity(path, displayTitle, program.id, originalTitle, matchedUrl)
  }

  /**
   * 启动窗口变化监控
   */
  async function startWindowMonitor() {
    if (windowMonitorStarted) {
      return
    }

    try {
      // 启动 Rust 后台监控线程
      await invoke('start_window_monitoring')

      // 监听窗口变化事件
      windowChangedUnlisten = await listen<WindowChangedPayload>('window-changed', (event) => {
        handleWindowChanged(event.payload)
      })

      windowMonitorStarted = true
      logKey('🚀 窗口监控已启动', 'success')
    }
    catch (e) {
      logWarn(`❌ 窗口监控启动失败: ${e}`, 'color: #f44336')
    }
  }

  /**
   * 停止窗口变化监控
   */
  async function stopWindowMonitor() {
    if (!windowMonitorStarted) {
      return
    }

    try {
      // 停止 Rust 后台监控线程
      await invoke('stop_window_monitoring')

      // 取消事件监听
      if (windowChangedUnlisten) {
        windowChangedUnlisten()
        windowChangedUnlisten = null
      }

      windowMonitorStarted = false
      debug('[Window Monitor] Stopped')
    }
    catch (e) {
      debug(`[Window Monitor] Failed to stop: ${e}`)
    }
  }

  // ==================== Watcher 状态变化处理（仅用于自动添加程序） ====================
  // 注意：Activity 的记录现在完全由 x-win 控制，onStatusChanged 仅用于自动发现新程序
  // Watcher 监控音频状态变化，但不再用于时间统计

  onStatusChanged(async ({ payload }) => {
    const { active, path, time } = payload
    const programName = path.split('\\').pop() || path
    
    // 防止 store 未完全初始化时报错
    if (!monitor.whiteList || !config.value?.watcherWhitelist) {
      return
    }
    
    // 检查是否在白名单中
    const exist = monitor.whiteList.find(i => i.path == path)
    if (exist) {
      return // 已在白名单，无需处理
    }
    
    // 检查是否匹配监控目录，自动添加新程序
    const isStartsWith = config.value.watcherWhitelist.find(folder => path.startsWith(folder))
    if (isStartsWith) {
      logKey(`🆕 自动添加: ${programName}`, 'success')
      const program = await getProgramByPath(path)
      if (program) {
        await db.program.transactionInsert(program)
        await monitor.refresh()
      }
    }
  })

  onAppSuspend(async () => {
    // 挂起时保存当前 Activity
    await endCurrentActivity()
    timer.destroy()
  })

  onAppResume(handleResume)

  onAppClose(async () => {
    timer.destroy()
    await stopWindowMonitor()
    // 关闭时保存当前 Activity
    await endCurrentActivity()
  })

  // 启动时开始窗口监控
  // 延迟启动以确保白名单已加载
  setTimeout(async () => {
    await monitor.refresh()  // 确保白名单已加载
    logKey(`📋 白名单: ${monitor.whiteList.length} 个程序`, 'info')
    startWindowMonitor()
  }, 1000)
  resume()

  // ==================== 后台自动匹配未匹配的浏览器 Activity ====================
  
  // 上次检查 History 文件的时间
  let lastHistoryCheckTime = 0
  const HISTORY_CHECK_INTERVAL = 10000 // 每 10 秒检查一次
  
  /**
   * 获取浏览器程序的 ID 列表
   */
  function getBrowserProgramIds(): number[] {
    return monitor.whiteList
      .filter(p => isBrowserProgram(p.path))
      .map(p => p.id)
  }
  
  /**
   * 后台匹配未匹配的浏览器 Activity
   * 查询有 originalTitle 但没有 url 的 Activity，尝试从历史记录匹配
   */
  /**
   * 检查标题是否是视频格式：内容 - 作者名
   * 返回 { isVideo, content, author } 或 null
   */
  function parseVideoTitleFormat(title: string): { content: string; author: string } | null {
    // 格式：xxx - 作者名（作者名 1-30 字符，允许包含 - 等特殊字符）
    // 使用最后一个 " - " 作为分隔符
    const lastSeparatorIndex = title.lastIndexOf(' - ')
    if (lastSeparatorIndex === -1 || lastSeparatorIndex < 5) return null
    
    const content = title.substring(0, lastSeparatorIndex).trim()
    const author = title.substring(lastSeparatorIndex + 3).trim()
    
    // 作者名长度检查（1-30 字符）
    if (author.length < 1 || author.length > 30) return null
    
    // 排除已知网站后缀（这些不是作者名）
    const knownSuffixes = ['哔哩哔哩', 'bilibili', 'YouTube', '知乎', 'CSDN', 
                          '淘宝', '京东', 'GitHub', 'Google', 'Bing', '百度',
                          '腾讯视频', '爱奇艺', '优酷', '微博', '小红书',
                          '抖音旗下优质视频平台']
    if (knownSuffixes.some(suffix => author.toLowerCase().includes(suffix.toLowerCase()))) {
      return null
    }
    
    return { content, author }
  }

  async function matchUnmatchedActivities() {
    // 如果不记录 URL，跳过后台匹配
    if (!config.value.browserRecordUrl) return
    
    const browserProgramIds = getBrowserProgramIds()
    if (browserProgramIds.length === 0) return
    
    try {
      // 先触发一次 history 同步（确保本地 history 表是最新的）
      await historyStore.pullActiveBrowsers()
      
      // 查询未匹配的 Activity（最多 50 条）
      const unmatchedList = await db.activity.selectUnmatchedBrowser({
        programIdList: browserProgramIds,
        limit: 50,
      })
      
      if (unmatchedList.length === 0) return
      
      // 获取浏览器历史记录（同时查询 Chrome 和 Edge）
      const [chromeHistory, edgeHistory] = await Promise.all([
        invoke<BrowserHistoryItem[]>('get_recent_browser_history', { browser: 'chrome', limit: 500 }),
        invoke<BrowserHistoryItem[]>('get_recent_browser_history', { browser: 'edge', limit: 500 }),
      ])
      
      // 合并历史记录
      const historyItems = [...chromeHistory, ...edgeHistory]
      
      if (historyItems.length === 0) return
      
      // 构建标题到历史记录的映射，加速查找
      const titleToHistory = new Map<string, BrowserHistoryItem>()
      // 构建域名到访问时间的映射（用于时间近似匹配）
      const domainVisits: Map<string, Array<{ time: number; url: string }>> = new Map()
      
      for (const item of historyItems) {
        if (!titleToHistory.has(item.title)) {
          titleToHistory.set(item.title, item)
        }
        // 记录域名访问时间
        const domain = item.domain.toLowerCase()
        if (!domainVisits.has(domain)) {
          domainVisits.set(domain, [])
        }
        domainVisits.get(domain)!.push({ time: item.visitTime, url: item.url })
      }
      
      /**
       * 前缀匹配：处理被截断的标题（Windows 窗口标题有长度限制约 254 字符）
       * 使用前 150 个字符进行前缀匹配，降低计算量同时提高匹配成功率
       */
      function findByPrefix(originalTitle: string): BrowserHistoryItem | undefined {
        // 如果标题较短（< 100），不太可能是被截断的
        if (originalTitle.length < 100) return undefined
        
        // 使用前 150 个字符进行匹配（足够唯一识别，又能处理截断情况）
        const prefixLen = Math.min(150, originalTitle.length)
        const prefix = originalTitle.substring(0, prefixLen)
        
        for (const [title, item] of titleToHistory) {
          // 只检查历史记录中较长的标题（可能是完整版本）
          if (title.length > originalTitle.length && title.substring(0, prefixLen) === prefix) {
            return item
          }
        }
        return undefined
      }
      
      // 匹配并更新
      const updates: Array<{ id: number; title?: string; url: string; originalTitle?: string }> = []
      let exactMatchCount = 0
      let prefixMatchCount = 0  // 前缀匹配的数量
      let urlOnlyCount = 0  // 只更新 URL 的数量
      let domainMatchCount = 0
      let notFoundCount = 0
      let skippedWithPrefix = 0  // 已有前缀但无法获取 URL 的（如抖音视频）
      
      for (const activity of unmatchedList) {
        if (!activity.originalTitle) continue
        
        // 检查是否已经有 [站点名] 前缀（硬规则匹配过的）
        const hasPrefix = activity.title?.startsWith('[')
        
        // 清理原始标题（移除零宽空格和浏览器后缀），用于匹配历史记录
        const cleanedOriginalTitle = cleanBrowserTitle(activity.originalTitle)
        
        // 策略1: 精确标题匹配（Chrome/Edge History）
        // 先尝试清理后的标题匹配
        let matched = titleToHistory.get(cleanedOriginalTitle)
        // 如果没匹配到，再尝试原始标题（兼容旧数据）
        if (!matched) {
          matched = titleToHistory.get(activity.originalTitle)
        }
        
        // 策略1.5: 前缀匹配（处理被截断的标题）
        if (!matched) {
          matched = findByPrefix(cleanedOriginalTitle)
          if (matched) {
            prefixMatchCount++
          }
        }
        
        // 策略1.6: 从本地 history 表查询（Chrome History 可能不包含所有记录）
        if (!matched) {
          // 先尝试清理后的标题
          let localHistory = await db.history.findByTitle(cleanedOriginalTitle)
          // 如果没找到，再尝试原始标题
          if ((!localHistory || localHistory.length === 0) && cleanedOriginalTitle !== activity.originalTitle) {
            localHistory = await db.history.findByTitle(activity.originalTitle)
          }
          if (localHistory && localHistory.length > 0 && localHistory[0].url) {
            const { url, domainPattern } = localHistory[0]
            if (hasPrefix) {
              // 已有前缀，只更新 URL，清除 originalTitle
              updates.push({
                id: activity.id,
                url,
                originalTitle: '',  // 匹配成功，清除 originalTitle
              })
              urlOnlyCount++
            }
            else {
              // 没有前缀，使用域名清理
              const cleanTitle = cleanBrowserTitle(activity.originalTitle)
              const siteName = DOMAIN_TO_SITE[domainPattern?.toLowerCase() || ''] 
                || domainPattern
                || ''
              
              let displayTitle = cleanTitleByDomain(cleanTitle, domainPattern || '', siteName)
              if (!displayTitle) {
                displayTitle = '首页'
              }
              const finalTitle = `[${siteName}]${displayTitle}`
              
              updates.push({
                id: activity.id,
                title: finalTitle,
                url,
                originalTitle: '',  // 匹配成功，清除 originalTitle
              })
              exactMatchCount++
            }
            continue
          }
        }
        
        if (matched) {
          if (hasPrefix) {
            // 已有前缀，只更新 URL，清除 originalTitle
            updates.push({
              id: activity.id,
              url: matched.url,
              originalTitle: '',  // 匹配成功，清除 originalTitle
            })
            urlOnlyCount++
          }
          else {
            // 没有前缀，使用硬规则处理标题（与实时匹配保持一致）
            // 这样可以正确提取站点前缀等信息
            const cleanTitle = cleanBrowserTitle(activity.originalTitle)
            const newTitle = extractBrowserTitleByRules(cleanTitle, activity.originalTitle)
            
            // 如果硬规则没有匹配到（返回原标题），则使用域名清理
            let finalTitle = newTitle
            if (newTitle === activity.originalTitle || newTitle === cleanTitle) {
              const siteName = DOMAIN_TO_SITE[matched.domain.toLowerCase()] 
                || DOMAIN_TO_SITE[getMainDomain(matched.domain).toLowerCase()]
                || matched.domain
              
              let displayTitle = cleanTitleByDomain(cleanTitle, matched.domain, siteName)
              if (!displayTitle) {
                displayTitle = '首页'
              }
              finalTitle = `[${siteName}]${displayTitle}`
            }
            
            updates.push({
              id: activity.id,
              title: finalTitle,
              url: matched.url,
              originalTitle: '',  // 匹配成功，清除 originalTitle
            })
            exactMatchCount++
          }
          continue
        }
        
        // 策略2: 时间近似匹配 + 标题格式判断（仅对没有前缀的记录）
        if (hasPrefix) {
          // 已有前缀但没匹配到历史（如抖音视频），这是正常情况，不报错
          skippedWithPrefix++
          continue
        }
        
        // 找时间最接近的域名
        let bestDomain: string | null = null
        let bestTimeDiff = Infinity
        let bestUrl: string | null = null
        
        for (const [domain, visits] of domainVisits) {
          for (const { time, url } of visits) {
            const timeDiff = Math.abs(time - activity.start)
            if (timeDiff < bestTimeDiff) {
              bestTimeDiff = timeDiff
              bestDomain = domain
              bestUrl = url
            }
          }
        }
        
        // 检查是否可以使用域名匹配
        // 条件：时间差 < 30分钟 且 标题是视频格式 且 域名是视频网站
        const MAX_TIME_DIFF = 30 * 60 * 1000 // 30分钟
        const videoSiteDomains = ['douyin.com', 'bilibili.com', 'xiaohongshu.com', 'youtube.com']
        const isVideoSite = bestDomain && videoSiteDomains.some(d => bestDomain!.includes(d))
        const videoInfo = parseVideoTitleFormat(activity.originalTitle)
        
        if (bestTimeDiff < MAX_TIME_DIFF && isVideoSite && videoInfo) {
          const siteName = DOMAIN_TO_SITE[bestDomain!] 
            || DOMAIN_TO_SITE[getMainDomain(bestDomain!)]
            || bestDomain!
          
          // 生成新标题：[站点名]作者-内容（只更新标题，不设置通用 URL）
          const newTitle = `[${siteName}]${videoInfo.author}-${videoInfo.content}`
          updates.push({
            id: activity.id,
            title: newTitle,
            url: '', // 不设置通用 URL，保持为空
          })
          domainMatchCount++
        }
        else {
          notFoundCount++
        }
      }
      
      if (updates.length > 0) {
        await db.activity.batchUpdateTitleAndUrl(updates)
        const parts: string[] = []
        if (exactMatchCount > 0) parts.push(`精确${exactMatchCount}`)
        if (prefixMatchCount > 0) parts.push(`前缀${prefixMatchCount}`)
        if (urlOnlyCount > 0) parts.push(`URL${urlOnlyCount}`)
        if (domainMatchCount > 0) parts.push(`域名${domainMatchCount}`)
        logKey(`🔄 后台匹配: ${parts.join(' ')}`, 'success')
      }
      
      // 详细日志
      if (notFoundCount > 0) {
        logDebug(`⚠ ${notFoundCount} 条无法匹配`, 'warning')
      }
    }
    catch (e) {
      logWarn(`❌ 后台匹配失败: ${e}`, 'color: #f44336')
    }
  }
  
  // 监听浏览器历史插入事件
  let historyInsertDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let pendingHistoryInserts = 0
  
  db.on('history.insert', () => {
    pendingHistoryInserts++
    
    if (historyInsertDebounceTimer) {
      clearTimeout(historyInsertDebounceTimer)
    }
    
    historyInsertDebounceTimer = setTimeout(async () => {
      if (pendingHistoryInserts > 0) {
        pendingHistoryInserts = 0
        await matchUnmatchedActivities()
      }
      historyInsertDebounceTimer = null
    }, 2000)
  })

  // 定时后台匹配（每 30 秒检查一次未匹配的记录）
  const matchTimer = new Timer(async () => {
    await matchUnmatchedActivities()
  }, 30000)

  // 定时清理过期的浏览器历史（每天检查一次）
  const cleanupTimer = new Timer(async () => {
    await cleanupExpiredBrowserHistory()
  }, 24 * 60 * 60 * 1000) // 24 小时

  // 清理过期的浏览器历史记录
  async function cleanupExpiredBrowserHistory() {
    const retentionDays = config.value.browserHistoryRetentionDays
    // 0 表示永久保留；配置尚未加载时为 undefined，此时不能算出截止时间
    if (!Number.isFinite(retentionDays) || retentionDays <= 0)
      return
    
    const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000
    try {
      const result = await invoke<{ historyDeleted: number; urlsCleared: number }>('cleanup_browser_history', { 
        cutoffTime 
      })
      if (result.historyDeleted > 0 || result.urlsCleared > 0) {
        logKey(`🧹 自动清理: 删除 ${result.historyDeleted} 条历史, 清除 ${result.urlsCleared} 个 URL`, 'info')
      }
    }
    catch (e) {
      logWarn(`❌ 自动清理失败: ${e}`, 'color: #f44336')
    }
  }

  // 启动时执行一次清理（等配置加载完，否则保留天数是 undefined）
  whenever(() => configStore.ready, () => cleanupExpiredBrowserHistory(), { immediate: true, once: true })

  onAppSuspend(() => {
    matchTimer.destroy()
    cleanupTimer.destroy()
  })

  onAppResume(() => {
    matchTimer.restart()
    cleanupTimer.restart()
  })

  return {
    restart,
    flushActivities: endCurrentActivity,  // 导出保存当前 Activity 的方法
    matchUnmatchedActivities,  // 导出手动触发匹配的方法
  }
})
