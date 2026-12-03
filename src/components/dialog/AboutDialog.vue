<script setup lang="ts">
import { open } from '@tauri-apps/plugin-shell'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { invoke } from '@tauri-apps/api/core'

import { SHIOM_REPOSITORY, UPSTREAM_REPOSITORY } from '@/stores/useUpdateStore'

const props = defineProps<{
  visible: boolean
}>()

const { visible: visibleVModel } = useVModels(props)
const { info } = useNotify()
const { t } = useI18n()

const configStore = useConfigStore()
const updateStore = useUpdateStore()
const { config } = storeToRefs(configStore)
const { start } = updateStore
const repository = SHIOM_REPOSITORY
const upstream = UPSTREAM_REPOSITORY
const { updating } = storeToRefs(updateStore)

const version = computed(() => `v${config.value.version}`)

async function update() {
  const open = await start(true)
  if (open) {
    visibleVModel.value = false
    open()
  }
}

async function copySystemInfo() {
  const locale = await invoke<string>('get_sys_locale')
  const data = `version: ${version.value}\nlocale: ${locale}\nuserAgent: ${navigator.userAgent}`
  await writeText(data)
  info({
    text: t('about.copy'),
  })
}
</script>

<template>
  <advanced-dialog v-model:visible="visibleVModel" :title="$t('titleBar.help.about')">
    <v-card-text flex flex-col items-center class="max-h-[290px]">
      <dynamic-logo />
      <div flex items-baseline my-4>
        <div text-6 font-bold>
          SHIOM
        </div>
        <div>
          ({{ version }})
        </div>
      </div>
      <div text-3 op-70 mb-4>
        {{ $t('about.basedOn') }}
      </div>
      <div flex space-x-4>
        <v-btn color="primary" :text="$t('about.checkUpdate')" :loading="updating" @click="update" />
        <v-btn :text="$t('about.appInfo')" @click="copySystemInfo" />
      </div>
    </v-card-text>
    <v-card-actions class="justify-center!">
      <tooltip-button location="bottom" :tooltip="$t('about.github')" icon="mdi-github" @click="open(repository)" />
      <tooltip-button location="bottom" :tooltip="$t('about.upstream')" icon="mdi-source-fork" @click="open(upstream)" />
    </v-card-actions>
  </advanced-dialog>
</template>
