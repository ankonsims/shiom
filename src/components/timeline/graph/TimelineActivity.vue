<script setup lang="ts">
import { open } from '@tauri-apps/plugin-shell'
import type { TimeLineNodeCommonGraphData } from '@/interfaces'
import type { SelectActivity } from '@/modules/database'
import { timelineInject } from '../inject'

const MAX_TITLES_DISPLAY = Infinity // 显示所有标题

const props = defineProps<{
  data: TimeLineNodeCommonGraphData
  raw: SelectActivity
  titles?: string[] // 合并显示时的多个标题
  urls?: (string | null)[] // 合并显示时每个标题对应的 URL
}>()

defineOptions({
  inheritAttrs: false,
})

const { t } = useI18n()
const { formatHHmmss } = useDateFns()

const timeline = timelineInject()

// 格式化持续时间
const durationText = computed(() => {
  const totalTime = props.data.totalTime
  if (!totalTime || totalTime <= 0) return ''
  return formatHHmmss(totalTime)
})

function goToFilter() {
  timeline?.setFilter('monitor', props.raw.program.id)
}

// 计算要显示的标题
const displayTitles = computed(() => {
  // 如果有多个标题（合并显示）
  if (props.titles && props.titles.length > 0) {
    return props.titles.slice(0, MAX_TITLES_DISPLAY)
  }
  // 单个标题
  if (props.raw.title && props.raw.title !== props.raw.program.name) {
    return [props.raw.title]
  }
  return []
})

// 是否有更多标题
const hasMoreTitles = computed(() => {
  return props.titles && props.titles.length > MAX_TITLES_DISPLAY
})

// 剩余标题数量
const remainingCount = computed(() => {
  return props.titles ? props.titles.length - MAX_TITLES_DISPLAY : 0
})

// 是否有可点击的 URL（单标题模式）
const hasUrl = computed(() => {
  return !!props.raw.url
})

// 获取指定索引的 URL（多标题模式）
function getUrlForIndex(index: number): string | null {
  if (props.urls && props.urls[index]) {
    return props.urls[index]
  }
  return null
}

// 打开 URL（单标题模式）
async function openUrl() {
  if (props.raw.url) {
    await open(props.raw.url)
  }
}

// 打开指定索引的 URL（多标题模式）
async function openUrlByIndex(index: number) {
  const url = getUrlForIndex(index)
  if (url) {
    await open(url)
  }
}
</script>

<template>
  <div v-bind="$attrs">
    <v-tooltip :text="t('timelineGraph.activity.filterTip')" location="top">
      <template #activator="{ props: tooltipProps }">
        <v-img
          v-bind="tooltipProps"
          :src="props.raw.program.icon"
          :width="16"
          :height="16"
          class="cursor-pointer"
          @click.stop="goToFilter"
        />
      </template>
    </v-tooltip>
  </div>
  <div>
    <div class="font-bold text-lg flex items-center">
      <span>{{ props.raw.program.name }}</span>
      <span v-if="durationText" class="text-sm font-bold op-70 ml-2">
        · ⏱{{ durationText }}
      </span>
    </div>
    <template v-if="displayTitles.length > 0">
      <!-- 单标题模式：使用 raw.url -->
      <template v-if="displayTitles.length === 1 && !props.urls">
        <div 
          class="flex text-sm font-normal mt-0.5"
          :class="hasUrl ? 'cursor-pointer hover:text-primary pointer-events-auto' : 'op-60'"
          @click="hasUrl ? openUrl() : undefined"
        >
          <span class="shrink-0 mr-1">•</span>
          <span class="whitespace-pre-wrap">{{ displayTitles[0] }}</span>
          <v-icon v-if="hasUrl" size="14" class="ml-1 op-50">mdi-open-in-new</v-icon>
          <v-tooltip v-if="hasUrl" activator="parent" :text="t('timelineGraph.activity.openUrl', '点击打开网页')" location="top" />
        </div>
      </template>
      <!-- 多标题模式：使用 urls 数组 -->
      <template v-else>
        <div 
          v-for="(title, index) in displayTitles" 
          :key="index" 
          class="flex text-sm font-normal mt-0.5"
          :class="getUrlForIndex(index) ? 'cursor-pointer hover:text-primary pointer-events-auto' : 'op-60'"
          @click="getUrlForIndex(index) ? openUrlByIndex(index) : undefined"
        >
          <span class="shrink-0 mr-1">•</span>
          <span class="whitespace-pre-wrap">{{ title }}</span>
          <v-icon v-if="getUrlForIndex(index)" size="14" class="ml-1 op-50">mdi-open-in-new</v-icon>
          <v-tooltip v-if="getUrlForIndex(index)" activator="parent" :text="t('timelineGraph.activity.openUrl', '点击打开网页')" location="top" />
        </div>
      </template>
      <div v-if="hasMoreTitles" class="flex text-xs font-normal op-40 italic mt-0.5">
        <span class="shrink-0 mr-1">&nbsp;</span>
        <span>+{{ remainingCount }} more...</span>
      </div>
    </template>
  </div>
</template>
