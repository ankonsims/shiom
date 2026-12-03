<script setup lang="ts">
import { getCurrentWindow } from '@tauri-apps/api/window'
import { attachConsole } from '@tauri-apps/plugin-log'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-shell'
import { StateFlags, saveWindowState } from '@tauri-apps/plugin-window-state'

import logo from '@/assets/logo.svg'
import LogDialog from '@/components/dialog/LogDialog.vue'
import WelcomeDialog from '@/components/dialog/WelcomeDialog.vue'

const setting = ref(false)
// const sync = ref(false)
const history = ref(false)
const about = ref(false)
const importExport = ref(false)
const extension = ref(false)
const announcement = ref(false)
const report = ref(false)
const logDialog = ref(false)
const welcome = ref(false)

const isMaximized = ref(false)

const dialogStore = useDialogStore()
const configStore = useConfigStore()
const changelogStore = useChangelogStore()
const announcementStore = useAnnouncementStore()

const { dialog } = storeToRefs(dialogStore)
const { config } = storeToRefs(configStore)
const { dialog: changelog } = storeToRefs(changelogStore)
const { hasNew: hasNewAnnouncement, needPopup: needPopupAnnouncement } = storeToRefs(announcementStore)

const currentWindow = getCurrentWindow()

if (isProd)
  attachConsole()

function openDevtools() {
  invoke('open_devtools')
}

function jumpToDocument() {
  const url = config.value.locale == 'zh-CN' ? 'https://shion.app/zh/guide/general' : 'https://shion.app/guide/general'
  open(url)
}



async function toggleMaximize() {
  if (isMaximized.value)
    await currentWindow.unmaximize()
  else
    await currentWindow.maximize()

  await checkIsMaximized()
}

async function checkIsMaximized() {
  isMaximized.value = await currentWindow.isMaximized()
}

function onWindowResized() {
  saveWindowState(StateFlags.MAXIMIZED | StateFlags.POSITION | StateFlags.SIZE)
  checkIsMaximized()
}

function openAnnouncement() {
  announcement.value = true
  announcementStore.readFinish()
}

const onDebounceWindowResized = useDebounceFn(onWindowResized)

currentWindow.onResized(onDebounceWindowResized)

useHotkey('ctrl+shift+i', openDevtools)

// 首次启动显示欢迎弹窗
watch(() => configStore.ready, (ready) => {
  if (ready && !config.value.welcomeShown) {
    welcome.value = true
  }
}, { immediate: true })

// 欢迎弹窗关闭后标记已显示，然后启动使用教程
watch(welcome, (val) => {
  if (!val && configStore.ready && !config.value.welcomeShown) {
    config.value.welcomeShown = true
    // 欢迎弹窗关闭后，启动使用教程（如果是首次）
    // tour 会在 useTour 中自动检测 config.tour 并启动
  }
})

// 非首次启动时，直接显示公告
whenever(() => needPopupAnnouncement.value && config.value.welcomeShown, openAnnouncement)
</script>

<template>
  <div v-if="dialog" data-tauri-drag-region absolute z-10000 inset-0 />
  <div data-tauri-drag-region flex h-full select-none justify-between items-center>
    <div flex>
      <img :src="logo" object-contain width="20" height="20" alt="logo" mx-4>
      <v-btn variant="text" @click="setting = true">
        {{ $t('titleBar.setting') }}
      </v-btn>
      <v-menu>
        <template #activator="{ props }">
          <v-btn variant="text" v-bind="props">
            {{ $t('titleBar.preference.desc') }}
          </v-btn>
        </template>
        <v-list min-width="150">
          <!-- <v-list-item v-if="isDev" value="titleBar.preference.sync" :title="$t('titleBar.preference.sync')" @click="sync = true" /> -->
          <v-list-item
            value="titleBar.preference.importExport" :title="$t('titleBar.preference.importExport')"
            @click="importExport = true"
          />
          <v-list-item
            value="titleBar.preference.extension" :title="$t('titleBar.preference.extension')"
            @click="extension = true"
          />
          <v-list-item
            value="titleBar.preference.report" :title="$t('titleBar.preference.report')"
            @click="report = true"
          />
        </v-list>
      </v-menu>
      <v-menu>
        <template #activator="{ props }">
          <v-btn variant="text" v-bind="props">
            {{ $t('titleBar.help.desc') }}
          </v-btn>
        </template>
        <v-list min-width="150">
          <v-list-item value="titleBar.help.welcome" :title="$t('titleBar.help.welcome')" @click="welcome = true" />
          <v-list-item value="titleBar.help.tour" :title="$t('titleBar.help.tour')" @click="config.tour = true" />
          <v-list-item
            value="titleBar.help.changelog" :title="$t('titleBar.help.changelog')"
            @click="changelog = true"
          />
          <v-divider my-1 />
          <v-list-item value="titleBar.help.about" :title="$t('titleBar.help.about')" @click="about = true" />
          <v-divider my-1 />
          <v-list-item value="titleBar.help.log" :title="$t('titleBar.help.log')" @click="logDialog = true" />
          <v-list-item value="titleBar.help.devtools" :title="$t('titleBar.help.devtools')" @click="openDevtools" />
          <v-divider my-1 />
          <v-list-item value="titleBar.help.problem" :title="$t('titleBar.help.problem')" @click="jumpToDocument">
            <template #append>
              <div i-mdi:link-variant text-4 />
            </template>
          </v-list-item>
        </v-list>
      </v-menu>
      <v-menu>
        <template #activator="{ props }">
          <v-btn variant="text" v-bind="props">
            {{ $t('titleBar.announcement.desc') }}
            <v-badge v-if="hasNewAnnouncement" color="red" dot>
              <div w-4 h-1 />
            </v-badge>
          </v-btn>
        </template>
        <v-list min-width="150">
          <v-list-item
            value="titleBar.announcement.message" :title="$t('titleBar.announcement.message')"
            @click="welcome = true; announcementStore.readFinish()"
          />

        </v-list>
      </v-menu>
    </div>
    <div>
      <v-btn variant="text" @click="() => currentWindow.minimize()">
        <div i-mdi:window-minimize />
      </v-btn>
      <v-btn variant="text" @click="toggleMaximize">
        <div :class="isMaximized ? 'i-mdi:window-restore' : 'i-mdi:window-maximize'" />
      </v-btn>
      <v-btn variant="text" class="hover:bg-red hover:text-white" @click="() => currentWindow.hide()">
        <div i-mdi:close />
      </v-btn>
    </div>
    <setting-dialog v-model:visible="setting" />
    <about-dialog v-model:visible="about" />
    <!-- <sync-dialog v-model:visible="sync" /> -->
    <history-dialog v-model:visible="history" />
    <import-export-dialog v-model:visible="importExport" />
    <changelog-dialog v-model:visible="changelog" />
    <extension-dialog v-model:visible="extension" />
    <announcement-dialog v-model:visible="announcement" />
    <report-dialog v-model:visible="report" />
    <log-dialog v-model:visible="logDialog" />
    <welcome-dialog v-model:visible="welcome" />
  </div>
</template>
