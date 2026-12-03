<script setup lang="ts">
import { isBefore, subMinutes } from 'date-fns'

import { db } from '@/modules/database'
import type { SelectActivity, SelectNote } from '@/modules/database'
import type { TimeblockNode, TitleWithDuration } from '@/components/timeblock/types'
import type { StepCounter } from '@/utils'
import { refreshMode } from '@/hooks/usePageRefresh'

defineOptions({
  name: 'timeblock',
})

type computedTimeBlockNode = TimeblockNode & { compressGroupId: string }

const configStore = useConfigStore()

const { config } = storeToRefs(configStore)
const { onRefresh, refresh } = usePageRefresh()

const timeblockWeekRef = ref<{ 
  scrollToCurrentTime: (smooth?: boolean) => void
  getScrollTop: () => number
  setScrollTop: (top: number, smooth?: boolean) => void
}>()
const date = ref(new Date())





// 比例尺档位：0.5, 1, 1.5, 2, 3（每分钟对应的像素高度）
const SCALE_LEVELS = [0.5, 1, 1.5, 2, 3]
const scaleIndex = ref(2) // 默认 1.5
const scale = computed(() => SCALE_LEVELS[scaleIndex.value])

function zoomIn() {
  if (scaleIndex.value < SCALE_LEVELS.length - 1) {
    scaleIndex.value++
  }
}

function zoomOut() {
  if (scaleIndex.value > 0) {
    scaleIndex.value--
  }
}
const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])

const range = computed(() => generateRange(7, date.value))

const list = computed(() => {
  const minMinute = config.value.timeblockMinMinute
  const data = [
    ...noteList.value.map(i => ({
      start: i.start,
      end: i.end,
      canvasEnd: i.end,
      name: i.label.name,
      color: i.label.color,
      compressGroupId: `label-${i.labelId}`,
      titles: [] as TitleWithDuration[],
      programId: undefined as number | undefined,
      showTitle: false,
    })),
    ...activityList.value.map(i => {
      const title = (i as any).title as string
      const showTitle = (i.program as any).showTitle !== 0  // 默认显示(1)或未设置
      const duration = i.end - i.start
      return {
        start: i.start,
        end: i.end,
        canvasEnd: i.end,
        name: i.program.name,
        color: i.program.color,
        compressGroupId: `program-${i.programId}`,
        titles: (showTitle && title) ? [{ title, duration }] as TitleWithDuration[] : [] as TitleWithDuration[],
        programId: i.programId,
        showTitle,
      }
    }),
  ].filter(i => minMinute === 0 || i.end - i.start > calcDuration(minMinute, 'minute')).sort((a, b) => a.start - b.start)
  // fix: 合并->切割->补满->排序
  return splitByDay(compress(data), range.value).map(i => ({
    ...i,
    canvasEnd: i.end - i.start > calcDuration(10, 'minute') ? i.end : i.start + calcDuration(10, 'minute'),
  })).sort((a, b) => a.start - b.start)
})

async function handleRefresh() {
  const [start, end] = range.value.map(date => date.getTime())
  const [_noteList, _activityList] = await Promise.all([db.note.select({
    start,
    end,
  }), db.activity.select({
    start,
    end,
  }),
  ])
  const counter = randomStep([
    ..._noteList.flatMap(i => [i.start, i.end]),
    ..._activityList.flatMap(i => [i.start, i.end]),
  ])
  noteList.value = deduplicateTimeRange(_noteList, counter)
  activityList.value = deduplicateTimeRange(_activityList, counter)

  const newCounter = randomStep([
    ..._noteList.flatMap(i => [i.start, i.end]),
    ..._activityList.flatMap(i => [i.start, i.end]),
  ])
  noteList.value = deduplicateTimeRange(_noteList, newCounter)
  activityList.value = deduplicateTimeRange(_activityList, newCounter)
}

function deduplicateTimeRange<T extends {
  start: number
  end: number
}>(list: Array<T>, counter: StepCounter) {
  return list.map(item => ({
    ...item,
    start: counter.get(item.start),
    end: counter.get(item.end),
  }))
}

function compress(list: Array<computedTimeBlockNode>): Array<computedTimeBlockNode> {
  const temp: Array<Array<computedTimeBlockNode>> = []
  for (let i = 0; i < list.length; i++) {
    let groupItemindex = i
    const group: Array<computedTimeBlockNode> = []
    // 相同类别相距1分钟以内，合为一组
    while (list[groupItemindex]?.compressGroupId == list[i].compressGroupId && (groupItemindex == i || isBefore(subMinutes(list[groupItemindex].start, config.value.timeblockMergeMinutes || 1), list[groupItemindex - 1].end))) {
      group.push(list[groupItemindex])
      groupItemindex++
    }
    temp.push(group)
    i = groupItemindex - 1
  }
  return temp.map((list) => {
    const [first] = list
    const min = Math.min(...list.map(i => i.start))
    const max = Math.max(...list.map(i => i.end))
    const canvasMax = Math.max(...list.map(i => i.canvasEnd))
    
    // 合并所有标题并累加时长，然后按时长降序排序
    const titleDurationMap = new Map<string, number>()
    for (const item of list) {
      for (const { title, duration } of item.titles || []) {
        if (title) {
          titleDurationMap.set(title, (titleDurationMap.get(title) || 0) + duration)
        }
      }
    }
    const mergedTitles: TitleWithDuration[] = [...titleDurationMap.entries()]
      .map(([title, duration]) => ({ title, duration }))
      .sort((a, b) => b.duration - a.duration)  // 按时长降序排序
    
    return {
      name: first.name,
      color: first.color,
      start: min,
      end: max,
      canvasEnd: canvasMax,
      compressGroupId: first.compressGroupId,
      titles: mergedTitles,
      programId: first.programId,
      showTitle: first.showTitle,
    }
  })
}

const { pause, resume } = useIntervalFn(() => {
  refresh()
}, computed(() => (config.value.autoRefreshInterval || 0) * 60 * 1000), { immediate: false, immediateCallback: false })

watch(() => config.value.autoRefreshInterval, (v) => {
  if (v > 0) resume()
  else pause()
}, { immediate: true })


onRefresh(handleRefresh)

// keep-alive 激活时：刷新数据
onActivated(() => {
  refresh()
})

watchImmediate(date, refresh)


</script>

<template>
  <timeblock-week ref="timeblockWeekRef" v-model:date="date" :list="list" :activity-list="activityList" :scale="scale" />
  <status-bar-teleport>
    <status-bar-content :title="$t('nav.timeblock')" />
  </status-bar-teleport>
  <status-bar-teleport :xs="false">
    <status-bar-button
      :tooltip="$t('timeblock.zoomOut')"
      text=""
      icon="i-mdi:minus"
      :disabled="scaleIndex === 0"
      @click="zoomOut"
    />
    <div class="text-xs px-2 flex items-center opacity-70">
      {{ scale }}x
    </div>
    <status-bar-button
      :tooltip="$t('timeblock.zoomIn')"
      text=""
      icon="i-mdi:plus"
      :disabled="scaleIndex === SCALE_LEVELS.length - 1"
      @click="zoomIn"
    />
  </status-bar-teleport>
</template>
