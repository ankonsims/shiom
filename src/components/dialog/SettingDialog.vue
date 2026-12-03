<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { appDataDir, join } from '@tauri-apps/api/path'
import { remove } from '@tauri-apps/plugin-fs'
import { relaunch } from '@tauri-apps/plugin-process'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { FaviconService } from '@/modules/favicon'

const props = defineProps<{
  visible: boolean
}>()

const { visible: visibleVModel } = useVModels(props)

const store = useConfigStore()

const { config } = storeToRefs(store)

const { autostart, runAsAdmin } = useAutostart()
const { t } = useI18n()

const tab = ref('general')

// 初始化相关
const resetConfirmDialog = ref(false)
const resetting = ref(false)
const relaunching = ref(false)
const devResetComplete = ref(false)
const cleaningHistory = ref(false)

const { success } = useNotify()

async function openDataFolder() {
  const dir = await appDataDir()
  // 使用 explorer.exe 打开文件夹
  await invoke('open_with_detached', { path: 'explorer.exe', arg: dir })
}

async function copyMatlabScript() {
  try {
    const script = await invoke<string>('get_matlab_startup_script')
    await writeText(script)
    success({})
  }
  catch (e) {
    console.error('Failed to copy MATLAB script:', e)
  }
}

async function cleanupBrowserHistory() {
  const retentionDays = config.value.browserHistoryRetentionDays
  if (!Number.isFinite(retentionDays) || retentionDays <= 0)
    return
  
  cleaningHistory.value = true
  try {
    const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000
    const result = await invoke<{ historyDeleted: number; urlsCleared: number }>('cleanup_browser_history', { 
      cutoffTime 
    })
    console.log(`Cleanup complete: ${result.historyDeleted} history records deleted, ${result.urlsCleared} URLs cleared`)
    success({})
  }
  catch (e) {
    console.error('Failed to cleanup browser history:', e)
  }
  finally {
    cleaningHistory.value = false
  }
}

async function handleFullReset() {
  resetting.value = true
  resetConfirmDialog.value = false

  try {
    // 暂停监控并关闭数据库连接
    await suspendApp()

    // 等待一下让数据库连接完全关闭
    await sleep(1000)

    // 获取数据目录并删除
    const dir = await appDataDir()
    await remove(dir, { recursive: true }).catch(() => {})

    resetting.value = false

    // 开发模式下：提示用户手动重启
    if (isDev) {
      devResetComplete.value = true
      return
    }

    // 生产模式：显示重启提示并重启
    relaunching.value = true
    await sleep(3000)
    await relaunch()
  }
  catch (e) {
    console.error('Reset failed:', e)
    resetting.value = false
  }
}

const localeOptions = [
  {
    title: '简体中文',
    value: 'zh-CN',
  },
  {
    title: 'English (United States)',
    value: 'en-US',
  },
]

const colorModeOptions = computed(() => [
  {
    title: t('config.appearance.colorMode.light'),
    value: ColorMode.Light,
  },
  {
    title: t('config.appearance.colorMode.dark'),
    value: ColorMode.Dark,
  },
  {
    title: t('config.appearance.colorMode.auto'),
    value: ColorMode.Auto,
  },
])

// 将秒数转换为分钟（用于滑块显示）
const watcherTimeoutMinutes = computed({
  get: () => Math.round((config.value.watcherTimeout || 300) / 60),
  set: (v) => {
    config.value.watcherTimeout = v * 60
  },
})


</script>

<template>
  <advanced-dialog v-model:visible="visibleVModel" :title="$t('titleBar.setting')" class="w-[700px]!">
    <v-card-text class="h-[400px] flex">
      <v-tabs v-model="tab" color="primary" direction="vertical" class="w-[130px] py-2">
        <v-tab prepend-icon="mdi-cog" :text="$t('config.tab.general')" value="general" />
        <v-tab prepend-icon="mdi-palette" :text="$t('config.tab.appearance')" value="appearance" />
        <v-tab prepend-icon="mdi-refresh" :text="$t('config.tab.refresh')" value="refresh" />
        <v-tab prepend-icon="mdi-eye" :text="$t('config.tab.behavior')" value="behavior" />
        <v-tab prepend-icon="mdi-web" :text="$t('config.tab.browser')" value="browser" />
        <v-tab prepend-icon="mdi-puzzle" :text="$t('config.tab.plugin')" value="plugin" />
        <v-tab prepend-icon="mdi-api" :text="$t('config.tab.service')" value="service" />
        <v-tab prepend-icon="mdi-database-cog" :text="$t('config.tab.init')" value="init" />
      </v-tabs>

      <v-tabs-window v-model="tab" class="overflow-y-auto!" w-full>
        <v-tabs-window-item value="appearance">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-item :title="$t('config.themeColor')">
                  <template #append>
                    <color-picker-button v-model="config.themeColor" />
                  </template>
                </v-list-item>
                <v-list-item :title="$t('config.colorMode')">
                  <template #append>
                    <v-select
                      v-model="config.colorMode" :items="colorModeOptions" hide-details class="w-[230px]"
                      color="primary"
                    />
                  </template>
                </v-list-item>
                <v-list-item :title="$t('config.chartAnimation')" :subtitle="$t('config.desc.chartAnimation')">
                  <template #append>
                    <v-switch v-model="config.chartAnimation" color="primary" hide-details />
                  </template>
                </v-list-item>
                <v-divider />
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.font') }}</v-list-subheader>
                <v-list-item :title="$t('config.fontFamilyCN')" :subtitle="$t('config.desc.fontFamilyCN')">
                  <template #append>
                    <v-text-field
                      v-model="config.fontFamilyCN" hide-details density="compact" class="w-[180px]"
                      :placeholder="$t('config.placeholder.fontFamily')" clearable
                    />
                  </template>
                </v-list-item>
                <v-list-item :title="$t('config.fontFamilyEN')" :subtitle="$t('config.desc.fontFamilyEN')">
                  <template #append>
                    <v-text-field
                      v-model="config.fontFamilyEN" hide-details density="compact" class="w-[180px]"
                      :placeholder="$t('config.placeholder.fontFamily')" clearable
                    />
                  </template>
                </v-list-item>
                <v-divider />
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.spacing') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.widgetGap') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.widgetGap') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.widgetGap" px-4 py-2 thumb-label hide-details :min="8" :max="32"
                    :step="4" @touchmove.stop
                  />
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.widgetPadding') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.widgetPadding') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.widgetPadding" px-4 py-2 thumb-label hide-details :min="4" :max="24"
                    :step="4" @touchmove.stop
                  />
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.heatmapCellGap') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.heatmapCellGap') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.heatmapCellGap" px-4 py-2 thumb-label hide-details :min="0" :max="5"
                    :step="1" @touchmove.stop
                  />
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <v-tabs-window-item value="general">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-item>
                  <v-list-item-title>{{ $t('config.locale') }}</v-list-item-title>
                  <template #append>
                    <v-list-item-action>
                      <v-select
                        v-model="config.locale" :items="localeOptions" hide-details class="w-[230px]"
                        color="primary"
                      />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>{{ $t('config.checkUpdate') }}</v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.checkUpdate') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-checkbox-btn v-model="config.checkUpdate" />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>{{ $t('config.autostart') }}</v-list-item-title>
                  <template #append>
                    <v-list-item-action>
                      <v-checkbox-btn v-model="autostart" />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item :disabled="!autostart">
                  <v-list-item-title>
                    <div flex items-center space-x-1>
                      <div>{{ $t('config.runAsAdmin') }}</div>
                      <div i-mdi:information text-4>
                        <v-tooltip activator="parent" :text="$t('config.tooltip.runAsAdmin')" />
                      </div>
                    </div>
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.runAsAdmin') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-checkbox-btn v-model="runAsAdmin" />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>{{ $t('config.launchVisible') }}</v-list-item-title>
                  <template #append>
                    <v-list-item-action>
                      <v-checkbox-btn v-model="config.launchVisible" />
                    </v-list-item-action>
                  </template>
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <v-tabs-window-item value="refresh">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-item>
                  <v-list-item-title>{{ $t('config.autoRefreshInterval') }}</v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.autoRefreshInterval') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.autoRefreshInterval" px-4 py-2 thumb-label hide-details :min="0" :max="60"
                    :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>{{ $t('config.refreshOnFocus') }}</v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.refreshOnFocus') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-checkbox-btn v-model="config.refreshOnFocus" />
                    </v-list-item-action>
                  </template>
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <v-tabs-window-item value="behavior">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.monitor') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.watcherWhitelist') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.watcherWhitelist') }}
                  </v-list-item-subtitle>
                  <watcher-whitelist v-model="config.watcherWhitelist" px-1 />
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.watcherTimeout') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.watcherTimeout') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="watcherTimeoutMinutes" px-4 py-2 thumb-label hide-details :min="1" :max="30"
                    :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-divider />
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.timeline') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timelineMinMinute') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timelineMinMinute') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timelineMinMinute" px-4 py-2 thumb-label hide-details :min="0" :max="10"
                    :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timelineGroupGapMinute') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timelineGroupGapMinute') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timelineGroupGapMinute" px-4 py-2 thumb-label hide-details :min="5"
                    :max="60" :step="5" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timelineMergeMinutes') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timelineMergeMinutes') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timelineMergeMinutes" px-4 py-2 thumb-label hide-details :min="0"
                    :max="30" :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.faviconService') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.faviconService') }}
                  </v-list-item-subtitle>
                  <v-radio-group v-model="config.faviconService" hide-details>
                    <v-radio label="Google" :value="FaviconService.Google" />
                    <v-radio label="Icon Horse" :value="FaviconService.IconHorse" />
                  </v-radio-group>
                </v-list-item>
                <v-divider />
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.timeblock') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timeblockMinMinute') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timeblockMinMinute') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timeblockMinMinute" px-4 py-2 thumb-label hide-details :min="0" :max="10"
                    :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timeblockMergeMinutes') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timeblockMergeMinutes') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timeblockMergeMinutes" px-4 py-2 thumb-label hide-details :min="0" :max="30"
                    :step="1" @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue }}min
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.timeblockMaxParallel') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.timeblockMaxParallel') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.timeblockMaxParallel" px-4 py-2 thumb-label hide-details :min="0" :max="10"
                    :step="1" @touchmove.stop
                  />
                </v-list-item>
                <v-divider />
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.other') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.minActivityDuration') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.minActivityDuration') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.minActivityDuration" px-4 py-2 thumb-label hide-details :min="0" :max="60"
                    :step="1" @touchmove.stop
                  />
                </v-list-item>

              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <v-tabs-window-item value="browser">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.browserRecordTitle') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.browserRecordTitle') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-switch v-model="config.browserRecordTitle" color="primary" hide-details />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item :disabled="!config.browserRecordTitle">
                  <v-list-item-title>
                    {{ $t('config.browserRecordUrl') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.browserRecordUrl') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-switch
                        v-model="config.browserRecordUrl" color="primary" hide-details
                        :disabled="!config.browserRecordTitle"
                      />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.browserHistoryRetentionDays') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.browserHistoryRetentionDays') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.browserHistoryRetentionDays" px-4 py-2 thumb-label hide-details
                    :min="0" :max="365" :step="1"
                    @touchmove.stop
                  >
                    <template #thumb-label="{ modelValue }">
                      {{ modelValue === 0 ? '∞' : modelValue }}
                    </template>
                  </v-slider>
                </v-list-item>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.browserCleanupHistory') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.browserCleanupHistory') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-btn
                        color="primary" variant="outlined" size="small"
                        :loading="cleaningHistory"
                        :disabled="config.browserHistoryRetentionDays === 0"
                        @click="cleanupBrowserHistory"
                      >
                        {{ $t('modal.confirm') }}
                      </v-btn>
                    </v-list-item-action>
                  </template>
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <v-tabs-window-item value="plugin">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-subheader class="text-base! font-bold!">{{ $t('config.header.matlab') }}</v-list-subheader>
                <v-list-item>
                  <v-list-item-title>
                    {{ $t('config.matlabTrackingEnabled') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.matlabTrackingEnabled') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-switch v-model="config.matlabTrackingEnabled" color="primary" hide-details />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item :disabled="!config.matlabTrackingEnabled">
                  <v-list-item-title>
                    {{ $t('config.matlabCustomPath') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.matlabCustomPath') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-switch
                        v-model="config.matlabCustomPath" color="primary" hide-details
                        :disabled="!config.matlabTrackingEnabled"
                      />
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-list-item :disabled="!config.matlabTrackingEnabled || !config.matlabCustomPath">
                  <v-list-item-title>
                    {{ $t('config.matlabPathStartLevel') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.matlabPathStartLevel') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.matlabPathStartLevel" px-4 py-2 thumb-label hide-details
                    :min="0" :max="5" :step="1"
                    :disabled="!config.matlabTrackingEnabled || !config.matlabCustomPath"
                    @touchmove.stop
                  />
                </v-list-item>
                <v-list-item :disabled="!config.matlabTrackingEnabled || !config.matlabCustomPath">
                  <v-list-item-title>
                    {{ $t('config.matlabPathLevels') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.matlabPathLevels') }}
                  </v-list-item-subtitle>
                  <v-slider
                    v-model="config.matlabPathLevels" px-4 py-2 thumb-label hide-details
                    :min="1" :max="5" :step="1"
                    :disabled="!config.matlabTrackingEnabled || !config.matlabCustomPath"
                    @touchmove.stop
                  />
                </v-list-item>
                <v-list-item :disabled="!config.matlabTrackingEnabled">
                  <v-list-item-title>
                    {{ $t('config.matlabCopyScript') }}
                  </v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.matlabCopyScript') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-btn
                        color="primary" variant="outlined" size="small"
                        :disabled="!config.matlabTrackingEnabled"
                        @click="copyMatlabScript"
                      >
                        {{ $t('about.copy') }}
                      </v-btn>
                    </v-list-item-action>
                  </template>
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>

        <api-service />

        <v-tabs-window-item value="init">
          <v-card flat>
            <v-card-text class="py-0!">
              <v-list lines="two">
                <v-list-item>
                  <v-list-item-title>{{ $t('config.openDataFolder') }}</v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.openDataFolder') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-btn color="primary" variant="outlined" size="small" @click="openDataFolder">
                        {{ $t('modal.open') }}
                      </v-btn>
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-divider />
                <v-list-item>
                  <v-list-item-title>{{ $t('config.resetWelcome') }}</v-list-item-title>
                  <v-list-item-subtitle>
                    {{ $t('config.desc.resetWelcome') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-btn
                        color="primary" variant="outlined" size="small"
                        @click="() => { config.welcomeShown = false; config.tour = true }"
                      >
                        {{ $t('modal.reset') }}
                      </v-btn>
                    </v-list-item-action>
                  </template>
                </v-list-item>
                <v-divider />
                <v-list-item>
                  <v-list-item-title class="text-red!">{{ $t('config.fullReset') }}</v-list-item-title>
                  <v-list-item-subtitle class="text-red-300!">
                    {{ $t('config.desc.fullReset') }}
                  </v-list-item-subtitle>
                  <template #append>
                    <v-list-item-action>
                      <v-btn color="error" variant="outlined" size="small" :loading="resetting" @click="resetConfirmDialog = true">
                        {{ $t('config.fullReset') }}
                      </v-btn>
                    </v-list-item-action>
                  </template>
                </v-list-item>
              </v-list>
            </v-card-text>
          </v-card>
        </v-tabs-window-item>
      </v-tabs-window>
    </v-card-text>
  </advanced-dialog>

  <!-- 完全初始化确认对话框 -->
  <v-dialog v-model="resetConfirmDialog" max-width="400">
    <v-card>
      <v-card-title class="text-red">{{ $t('config.fullResetConfirm.title') }}</v-card-title>
      <v-card-text>
        {{ $t('config.fullResetConfirm.message') }}
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="resetConfirmDialog = false">{{ $t('modal.cancel') }}</v-btn>
        <v-btn color="error" variant="flat" @click="handleFullReset">{{ $t('modal.confirm') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <!-- 重启提示对话框 -->
  <advanced-dialog :visible="relaunching" :title="$t('modal.prompt')" persistent>
    <v-card-text mb-4>
      {{ $t('importExport.relaunch') }}
    </v-card-text>
  </advanced-dialog>

  <!-- 开发模式重置完成提示 -->
  <v-dialog v-model="devResetComplete" max-width="450" persistent>
    <v-card>
      <v-card-title>{{ $t('config.devResetComplete.title') }}</v-card-title>
      <v-card-text>
        {{ $t('config.devResetComplete.message') }}
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="devResetComplete = false">
          {{ $t('modal.confirm') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
