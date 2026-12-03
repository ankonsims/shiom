<script setup lang="ts">
import { appLogDir } from '@tauri-apps/api/path'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import { consoleLogCollector } from '@/hooks/useConsoleLog'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const { visible: visibleVModel } = useVModels(props, emit)

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { t } = useI18n()
const { success, error: notifyError } = useNotify()

// 日志数量
const logCount = ref(0)

// 定期更新日志数量
const updateInterval = setInterval(() => {
  logCount.value = consoleLogCollector.getLogCount()
}, 1000)

onUnmounted(() => {
  clearInterval(updateInterval)
})

// 打开日志文件夹
async function openLogDir() {
  try {
    // 优先使用用户设置的自定义路径，否则使用默认日志目录
    const logDir = config.value.consoleLogPath || await appLogDir()
    // 使用 explorer.exe 打开文件夹
    await invoke('open_with_detached', { path: 'explorer.exe', arg: logDir })
  } catch (e) {
    console.error('Failed to open log dir:', e)
    notifyError({ text: t('message.openLogDirFailed') })
  }
}

// 选择日志保存目录
async function selectLogPath() {
  const selected = await openDialog({
    directory: true,
  })
  if (selected) {
    config.value.consoleLogPath = selected as string
  }
}

// 保存控制台日志
async function saveConsoleLog() {
  try {
    if (consoleLogCollector.getLogCount() === 0) {
      notifyError({ text: t('message.logEmpty') })
      return
    }
    
    const customPath = config.value.consoleLogPath || ''
    const filePath = await consoleLogCollector.saveToFile(customPath)
    success({ text: t('message.logSaved', { path: filePath }) })
  } catch (e) {
    console.error('Failed to save console log:', e)
    notifyError({ text: t('message.logSaveFailed') })
  }
}

// 清空日志
function clearLogs() {
  consoleLogCollector.clearLogs()
  logCount.value = 0
  success({ text: t('message.logCleared') })
}
</script>

<template>
  <advanced-dialog v-model:visible="visibleVModel" :title="$t('logDialog.title')" class="w-[500px]!">
    <v-card-text>
      <v-list lines="two">
        <!-- 打开日志文件夹 -->
        <v-list-item :title="$t('logDialog.openLogDir')" :subtitle="$t('logDialog.openLogDirDesc')" @click="openLogDir">
          <template #prepend>
            <v-icon>mdi-folder-open</v-icon>
          </template>
          <template #append>
            <v-icon size="small">mdi-chevron-right</v-icon>
          </template>
        </v-list-item>

        <v-divider class="my-2" />

        <!-- 控制台日志收集 -->
        <v-list-subheader>{{ $t('logDialog.consoleLog') }}</v-list-subheader>
        
        <v-list-item>
          <template #prepend>
            <v-icon>mdi-record-circle</v-icon>
          </template>
          <v-list-item-title>{{ $t('logDialog.enableCollection') }}</v-list-item-title>
          <v-list-item-subtitle>{{ $t('logDialog.enableCollectionDesc') }}</v-list-item-subtitle>
          <template #append>
            <v-switch v-model="config.consoleLogEnabled" color="primary" hide-details density="compact" />
          </template>
        </v-list-item>

        <template v-if="config.consoleLogEnabled">
          <v-list-item>
            <template #prepend>
              <v-icon>mdi-content-save-outline</v-icon>
            </template>
            <v-list-item-title>{{ $t('logDialog.autoSaveOnExit') }}</v-list-item-title>
            <v-list-item-subtitle>{{ $t('logDialog.autoSaveOnExitDesc') }}</v-list-item-subtitle>
            <template #append>
              <v-switch v-model="config.consoleLogAutoSaveOnExit" color="primary" hide-details density="compact" />
            </template>
          </v-list-item>

          <v-list-item @click="selectLogPath">
            <template #prepend>
              <v-icon>mdi-folder-cog</v-icon>
            </template>
            <v-list-item-title>{{ $t('logDialog.savePath') }}</v-list-item-title>
            <v-list-item-subtitle class="text-truncate">
              {{ config.consoleLogPath || $t('logDialog.defaultPath') }}
            </v-list-item-subtitle>
            <template #append>
              <v-icon size="small">mdi-chevron-right</v-icon>
            </template>
          </v-list-item>

          <v-list-item>
            <template #prepend>
              <v-icon>mdi-counter</v-icon>
            </template>
            <v-list-item-title>{{ $t('logDialog.logCount') }}</v-list-item-title>
            <v-list-item-subtitle>{{ $t('logDialog.logCountDesc', { count: logCount }) }}</v-list-item-subtitle>
          </v-list-item>

          <v-list-item class="mt-2">
            <div class="flex gap-2 w-full">
              <v-btn color="primary" variant="tonal" class="flex-1" @click="saveConsoleLog">
                <v-icon start>mdi-content-save</v-icon>
                {{ $t('logDialog.saveNow') }}
              </v-btn>
              <v-btn color="error" variant="tonal" @click="clearLogs">
                <v-icon start>mdi-delete</v-icon>
                {{ $t('logDialog.clear') }}
              </v-btn>
            </div>
          </v-list-item>
        </template>
      </v-list>
    </v-card-text>
  </advanced-dialog>
</template>
