// import { getVersion } from '@tauri-apps/plugin-app'
import { getVersion } from '@tauri-apps/api/app'
import { LazyStore } from '@tauri-apps/plugin-store'
import i18next from 'i18next'
import { invoke } from '@tauri-apps/api/core'
import mergeOptions from 'merge-options'

import { FaviconService } from '@/modules/favicon'
import { ColorMode } from '@/hooks/useVuetifyTheme'

interface Config {
  version: string
  locale: 'zh-CN' | 'en-US'
  checkUpdate: boolean
  autostart: boolean
  runAsAdmin: boolean
  launchVisible: boolean
  timelineMinMinute: number
  timelineGroupGapMinute: number
  timeblockMinMinute: number
  timeblockMaxParallel: number
  themeColor: string
  tour: boolean
  autoShowChangelogDisable: boolean
  watcherWhitelist: Array<string>
  faviconService: FaviconService
  scheduledExport: boolean
  scheduledExportPath: string
  scheduledExportPeriod: number
  lastExport: number
  serverPort: number
  colorMode: ColorMode
  announcement: {
    lastVisited: number
  }
  welcomeShown: boolean  // 是否已显示欢迎弹窗
  autoRefreshInterval: number
  timeblockMergeMinutes: number
  timelineMergeMinutes: number
  refreshOnFocus: boolean
  watcherTimeout: number
  heatmapCellGap: number  // 热力图格子间距（0-5，默认2）
  widgetGap: number       // 模块之间的间距（8-32，默认20）
  widgetPadding: number   // 模块内部边距（4-24，默认16）
  minActivityDuration: number  // 最小记录时长（秒），小于此时长的活动不显示在tooltip中
  fontFamilyCN: string    // 中文字体
  fontFamilyEN: string    // 英文字体
  chartAnimation: boolean // 图表动画
  // 控制台日志设置
  consoleLogEnabled: boolean      // 是否启用控制台日志收集（默认关闭）
  consoleLogPath: string          // 日志保存目录（默认为应用日志目录）
  consoleLogAutoSaveOnExit: boolean  // 关闭软件时是否自动保存（默认关闭）
  // MATLAB 追踪设置
  matlabTrackingEnabled: boolean  // 是否启用 MATLAB 追踪
  matlabCustomPath: boolean       // 是否启用自定义路径显示
  matlabPathStartLevel: number    // 路径显示起始层级（从根目录往下数，0=第一层）
  matlabPathLevels: number        // 显示的路径层级数量
  // 浏览器记录设置
  browserRecordTitle: boolean     // 是否记录浏览器窗口标题（格式化后的标题）
  browserRecordUrl: boolean       // 是否记录具体的 URL 链接
  browserHistoryRetentionDays: number  // 浏览器历史保留天数（0=永久保留）
}

const PATH = 'config.json'

export const useConfigStore = defineStore('config', () => {
  const changelog = useChangelogStore()

  const { locale, t } = useI18n()

  const store = new LazyStore(PATH)
  const config = ref({} as Config)
  const ready = ref(false)

  async function init() {
    try {
      await store.init()
      const data: Config = {
        // TODO: upgrade
        version: await getVersion(),
        locale: await invoke('get_sys_locale'),
        checkUpdate: false,
        autostart: false,
        runAsAdmin: false,
        launchVisible: true,
        timelineMinMinute: 0,
        timelineGroupGapMinute: 30,
        timeblockMinMinute: 0,
        timeblockMaxParallel: 0,
        themeColor: '#512DA8',
        tour: true,
        autoShowChangelogDisable: false,
        watcherWhitelist: [],
        faviconService: FaviconService.IconHorse,
        scheduledExport: false,
        scheduledExportPath: '',
        scheduledExportPeriod: calcDuration(1, 'week'),
        lastExport: 0,
        serverPort: 15785,
        colorMode: ColorMode.Light,
        announcement: {
          lastVisited: 0,
        },
        welcomeShown: false,
        autoRefreshInterval: 0,
        timeblockMergeMinutes: 0,
        timelineMergeMinutes: 5,
        refreshOnFocus: true,
        watcherTimeout: 300,
        heatmapCellGap: 2,
        widgetGap: 8,
        widgetPadding: 12,
        fontFamilyCN: '',
        fontFamilyEN: '',
        chartAnimation: true,
        minActivityDuration: 5,
        // 控制台日志设置
        consoleLogEnabled: false,
        consoleLogPath: '',
        consoleLogAutoSaveOnExit: false,
        // MATLAB 追踪设置
        matlabTrackingEnabled: false,
        matlabCustomPath: false,   // 默认关闭自定义路径
        matlabPathStartLevel: 2,   // 自定义模式：从第3层开始
        matlabPathLevels: 1,       // 自定义模式：显示1层
        // 浏览器记录设置
        browserRecordTitle: true,  // 默认记录标题
        browserRecordUrl: true,    // 默认记录 URL
        browserHistoryRetentionDays: 0,  // 默认永久保留
      }
      const len = await store.length()
      if (len == 0)
        await create(data)

      await read()
      const isVersionChanged = config.value.version != data.version
      update(data)
      if (isVersionChanged)
        handleVersionChange()
    }
    catch (e) {
      console.error('Config init failed', e)
      // Fallback defaults if init fails
      config.value = {
        version: '0.0.0',
        locale: 'zh-CN',
        checkUpdate: false,
        autostart: false,
        runAsAdmin: false,
        launchVisible: true,
        timelineMinMinute: 0,
        timelineGroupGapMinute: 30,
        timeblockMinMinute: 0,
        timeblockMaxParallel: 0,
        themeColor: '#512DA8',
        tour: false,
        autoShowChangelogDisable: false,
        watcherWhitelist: [],
        faviconService: FaviconService.IconHorse,
        scheduledExport: false,
        scheduledExportPath: '',
        scheduledExportPeriod: 0,
        lastExport: 0,
        serverPort: 15785,
        colorMode: ColorMode.Light,
        announcement: { lastVisited: 0 },
        autoRefreshInterval: 0,
        timeblockMergeMinutes: 0,
        timelineMergeMinutes: 5,
        refreshOnFocus: true,
        watcherTimeout: 300,
        heatmapCellGap: 2,
        widgetGap: 8,
        widgetPadding: 12,
        minActivityDuration: 5,
        fontFamilyCN: '',
        fontFamilyEN: '',
        chartAnimation: true,
        consoleLogEnabled: false,
        consoleLogPath: '',
        consoleLogAutoSaveOnExit: false,
        matlabTrackingEnabled: false,
        matlabCustomPath: false,
        matlabPathStartLevel: 2,
        matlabPathLevels: 1,
        browserRecordTitle: true,
        browserRecordUrl: true,
        browserHistoryRetentionDays: 0,  // 默认永久保留
        welcomeShown: false,
      }
    }
    finally {
      ready.value = true
    }
  }

  async function create(data: Config) {
    for (const key in data)
      store.set(key, data[key as keyof Config])

    store.save()
  }

  async function read() {
    config.value = Object.fromEntries(await store.entries()) as unknown as Config
  }

  function update(data: Config) {
    config.value = mergeOptions(data, config.value, {
      version: data.version,
    })
  }

  async function handleVersionChange() {
    if (!config.value.autoShowChangelogDisable)
      changelog.toggleDialog()
  }

  init()

  watchDebounced(config, (v) => {
    for (const key in v)
      store.set(key, v[key as keyof Config])

    store.save()
  }, {
    deep: true,
  })

  watch(() => config.value.locale, (v) => {
    i18next.changeLanguage(v)
    locale.value = v
    if (isDesktop) {
      invoke('update_tray_menu', {
        data: {
          quit: t('tray.quit'),
        },
      })
    }
  })

  // Sync watcher timeout to plugin
  watch(() => config.value.watcherTimeout, (v) => {
    if (v && isDesktop) {
      invoke('plugin:shion-watcher|set_watcher_timeout', { seconds: v })
    }
  }, { immediate: true })

  return {
    config,
    ready,
  }
})
