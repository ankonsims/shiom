<script setup lang="ts">
import { ModalsContainer } from 'vue-final-modal'
import { consoleLogCollector } from '@/hooks/useConsoleLog'

const configStore = useConfigStore()
useExtensionStore()
useUpdateStore()
useTimerStore()
useMonitorStore()
useActivityStore()
useExportStore()
useAnnouncementStore()

const { config } = storeToRefs(configStore)

const { theme } = useVuetifyColorMode()

useTour()

useHotkey('*', (keyboardEvent) => {
  const disableKeys = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']
  if (disableKeys.includes(keyboardEvent.key))
    return false

  return !keyboardEvent.ctrlKey
})

useDandanplay()

// 控制台日志收集
// 监听配置变化，自动开始/停止收集
watch(() => config.value.consoleLogEnabled, (enabled) => {
  if (enabled) {
    consoleLogCollector.startCollecting()
  } else {
    consoleLogCollector.stopCollecting()
  }
}, { immediate: true })

// 应用关闭时自动保存日志
onAppClose(async () => {
  if (config.value.consoleLogEnabled && config.value.consoleLogAutoSaveOnExit) {
    try {
      const customPath = config.value.consoleLogPath || ''
      await consoleLogCollector.saveToFile(customPath)
      console.log('[ConsoleLog] Auto-saved on exit')
    } catch (e) {
      console.error('[ConsoleLog] Failed to auto-save on exit:', e)
    }
  }
})

// 动态应用自定义字体
const fontStyle = computed(() => {
  const fonts: string[] = []
  if (config.value.fontFamilyEN) fonts.push(config.value.fontFamilyEN)
  if (config.value.fontFamilyCN) fonts.push(config.value.fontFamilyCN)
  if (fonts.length === 0) return undefined
  // 添加系统默认字体作为 fallback
  fonts.push('system-ui', 'sans-serif')
  return fonts.join(', ')
})
</script>

<template>
  <v-locale-provider :locale="config.locale">
    <v-theme-provider with-background :theme="theme">
      <div :style="fontStyle ? { fontFamily: fontStyle } : undefined" class="h-full">
        <layout />
        <ModalsContainer />
        <notification-container />
      </div>
    </v-theme-provider>
  </v-locale-provider>
</template>
