<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import type { TimeLineNodeCommonGraphData } from '@/interfaces'
import type { SelectRemark } from '@/modules/database'
import { timelineInject } from '@/components/timeline/inject'

const props = defineProps<{
  data: TimeLineNodeCommonGraphData
  raw: SelectRemark
}>()

defineOptions({
  inheritAttrs: false,
})

const notify = useNotify()
const { t } = useI18n()
const timeline = timelineInject()

async function openFile() {
  // 检查必要的属性是否存在
  if (!props.raw?.program?.path || !props.raw?.arg) {
    notify.error({
      text: t('timelineGraph.remark.missingPath', 'Cannot open file: missing path information'),
    })
    return
  }

  notify.info({
    text: t('timelineGraph.remark.wait'),
  })
  // 使用 VSCode 打开具体文件
  await invoke('open_with_detached', {
    path: props.raw.program.path,
    arg: props.raw.arg,
  })
}

function filterByProgram() {
  if (props.raw?.programId) {
    timeline?.setFilter('monitor', props.raw.programId)
  }
}
</script>

<template>
  <div v-bind="$attrs" i-mdi:file-document-edit cursor-pointer @click="openFile">
    <v-tooltip activator="parent" :text="$t('timelineGraph.remark.tooltip')" location="start" />
  </div>
  <div>
    <div 
      :class="props.data.children ? 'line-clamp-2' : 'line-clamp-1'" 
      break-all 
      cursor-pointer
      hover:text-primary
      transition-colors
      @click="filterByProgram"
    >
      {{ props.data.title }}
      <v-tooltip activator="parent" :text="$t('timelineGraph.remark.filterTip')" location="top" />
    </div>
    <div v-if="props.raw?.desc" text-sm opacity-70>
      {{ props.raw.desc }}
    </div>
  </div>
</template>
