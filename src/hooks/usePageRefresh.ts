import { error, debug } from '@tauri-apps/plugin-log'

const loading = ref(false)

// 记录哪些页面注册了刷新功能（用路由路径作为 key）
const registeredPages = new Set<string>()

// 刷新 key，用于触发组件刷新（导出供组件直接使用）
export const refreshKey = ref(0)

// 刷新模式：'smooth' = 无感刷新（数据直接过渡），'reset' = 清空后重新加载（数据长出来）
export const refreshMode = ref<'smooth' | 'reset'>('smooth')

// 存储当前页面的刷新回调
let currentPageRefreshCallback: (() => Promise<unknown>) | null = null

// 全局窗口焦点监听，只初始化一次
let focusWatcherInitialized = false

// 刷新前先将内存中的活动数据写入数据库
async function flushActivitiesToDb() {
  try {
    const activityStore = useActivityStore()
    await activityStore.flushActivities()
    debug('[PageRefresh] Flushed activities to database')
  }
  catch (e) {
    // 忽略错误，继续刷新
    debug('[PageRefresh] Flush activities failed: ' + (e as any).message)
  }
}

function initFocusWatcher() {
  if (focusWatcherInitialized) return
  focusWatcherInitialized = true

  const configStore = useConfigStore()
  const { config, ready } = storeToRefs(configStore)

  const focused = useWindowFocus()

  // 使用防抖避免频繁刷新
  const debouncedRefresh = useDebounceFn(async () => {
    if (currentPageRefreshCallback && !loading.value) {
      loading.value = true
      debug('[PageRefresh] Focus triggered refresh')
      try {
        // 先将活动数据写入数据库
        await flushActivitiesToDb()
        await currentPageRefreshCallback()
        await sleep(300)
      }
      catch (e) {
        error('[PageRefresh] Focus refresh error: ' + (e as any).message)
      }
      finally {
        loading.value = false
      }
    }
  }, 500)

  watch(focused, (isFocused) => {
    if (isFocused && ready.value && config.value.refreshOnFocus) {
      debug('[PageRefresh] Window focused, triggering refresh')
      debouncedRefresh()
    }
  })
}

export function usePageRefresh() {
  const { t } = useI18n()
  const notify = useNotify()
  const route = useRoute()

  // 确保焦点监听器已初始化
  initFocusWatcher()

  // 根据当前路由判断是否显示刷新按钮
  const registered = computed(() => registeredPages.has(route.path))

  async function refresh() {
    if (!currentPageRefreshCallback) {
      debug('[PageRefresh] No callback registered, skip refresh')
      return
    }
    if (loading.value) {
      debug('[PageRefresh] Already loading, skip refresh')
      return
    }
    loading.value = true
    debug('[PageRefresh] Manual refresh triggered')
    try {
      // 先将活动数据写入数据库
      await flushActivitiesToDb()
      await currentPageRefreshCallback()
      // refreshKey 由页面的 handleRefresh 递增
      debug('[PageRefresh] refresh completed, refreshKey is ' + refreshKey.value)
      await sleep(300)
    }
    catch (e) {
      notify.error({
        text: `${t('refresh.error')}: ${e}`,
      })
      error('[PageRefresh] Refresh error: ' + (e as any).message)
    }
    finally {
      loading.value = false
    }
  }

  function onRefresh(cb: () => Promise<unknown>) {
    const path = route.path
    
    // 首次注册
    registeredPages.add(path)
    currentPageRefreshCallback = cb
    debug(`[PageRefresh] Page ${path} registered`)
    
    // 页面从缓存醒来时，恢复回调
    onActivated(() => {
      debug(`[PageRefresh] Page ${path} activated`)
      currentPageRefreshCallback = cb
    })
    
    // 页面真的被销毁时（非缓存页面），才取消注册
    onUnmounted(() => {
      debug(`[PageRefresh] Page ${path} unmounted`)
      registeredPages.delete(path)
      if (currentPageRefreshCallback === cb) {
        currentPageRefreshCallback = null
      }
      loading.value = false
    })
  }

  return {
    refresh,
    onRefresh,
    registered,
    loading,
    refreshKey,
  }
}
