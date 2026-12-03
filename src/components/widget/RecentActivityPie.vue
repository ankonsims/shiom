<script setup lang="ts">
import { startOfDay, subDays } from 'date-fns'
import type { EChartsOption } from 'echarts'

import { db } from '@/modules/database'
import type { SelectActivity, SelectNote } from '@/modules/database'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { theme, getTooltipPosition, fontFamily } = useEcharts()
const { formatHHmmss } = useDateFns()
const { t } = useI18n()

const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])

const list = computed(() => {
  const total = [...noteList.value.map(i => i.end - i.start), ...activityList.value.map(i => i.end - i.start)].reduce((acc, cur) => acc += cur, 0)

  const map = new Map<string, {
    name: string
    color: string
    value: number
    ratio: number
  }>()
  for (const note of noteList.value) {
    const key = `plan-${note.plan.id}`
    const data = (map.get(key) || {
      name: note.plan.name,
      color: note.plan.color,
      value: 0,
      ratio: 0,
    })
    data.value += note.end - note.start
    data.ratio = data.value / total
    map.set(key, data)
  }
  for (const activity of activityList.value) {
    const key = `program-${activity.program.id}`
    const data = (map.get(key) || {
      name: activity.program.name,
      color: activity.program.color,
      value: 0,
      ratio: 0,
    })
    data.value += activity.end - activity.start
    data.ratio = data.value / total
    map.set(key, data)
  }

  return [...map.values()].sort((a, b) => b.value - a.value)
})

async function init() {
  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    noteList.value = []
    activityList.value = []
    await nextTick()
  }

  const end = new Date().getTime()
  const start = subDays(startOfDay(end), 6).getTime()
    ;[noteList.value, activityList.value] = await Promise.all([
    db.note.select({
      start,
      end,
    }),
    db.activity.select({
      start,
      end,
    }),
  ])
}

const option = computed<EChartsOption>(() => {
  return {
    animation: config.value.chartAnimation ?? true,
    textStyle: {
      fontFamily: fontFamily.value,
    },
    legend: {
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      selectedMode: false,
      textStyle: {
        overflow: 'truncate',
        width: 120,
      },
      itemWidth: 10,
      itemHeight: 10,
      itemGap: 12,
      data: list.value.slice(0, 6).map(({ name }) => name),
      formatter: (name: string) => name,
    },
    tooltip: {
      borderColor: 'transparent',
      appendToBody: true,
      confine: false,
      position: getTooltipPosition,
      extraCssText: 'max-width:300px; background-color: rgba(255, 255, 255, 0.6); backdrop-filter: blur(8px);',
      formatter(params) {
        const { marker, value, name } = params
        const [time, ratio] = value
        return `<div class="flex items-center"><div class="shrink-0">${marker}</div>  <span style="font-size:14px;color:#666;font-weight:400;margin-left:6px" class="text-ellipsis overflow-hidden">${name}</span> <div style="min-width: 10px; flex-grow: 1;"></div> <span style="float:right;font-size:14px;color:#666;font-weight:900;margin-right:4px;">${formatHHmmss(time)}</span><span>(${(ratio * 100).toFixed(1)}%)</span></div>`
      },
    },
    series: [
      {
        type: 'pie',
        itemStyle: {
          borderRadius: 4,
        },
        label: {
          show: false,
        },
        radius: ['30%', '65%'],
        center: ['50%', '45%'],
        data: list.value.map(({ value, name, color, ratio }) => ({
          value: [value, ratio],
          name,
          itemStyle: {
            color,
          },
        })),
      },
    ],
  }
})

init()

// 监听页面刷新 key
watch(() => refreshKey.value, () => {
  init()
})
</script>

<template>
  <div class="relative h-full">
    <!-- 外部标题，z-index 降低避免遮挡操作按钮 -->
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center h-7">
      <span class="text-sm font-bold shrink-0">{{ $t('widget.recentActivityPie.title') }}</span>
    </div>
    <vue-echarts class="w-full h-full" :option="option" autoresize :theme="theme" />
  </div>
</template>
