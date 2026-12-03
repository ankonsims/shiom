<script setup lang="ts">
import { isSameDay, isSameYear, subDays } from 'date-fns'

import { type SelectActivity, type SelectNote, type SelectOverview, type SelectLabel, type SelectProgram, db } from '@/modules/database'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

const props = defineProps<{
  data: SelectOverview['data']
}>()

const router = useRouter()

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { format, formatHHmmss } = useDateFns()
const { theme, getTooltipPosition, fontFamily } = useEcharts()

const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])
// 预加载的标签和程序列表，用于保持 series 结构稳定
const labelList = ref<Array<SelectLabel>>([])
const programList = ref<Array<SelectProgram>>([])
let currentSeriesName = ''

const day = 30
const range = generateRange(day)

const title = computed(() => props.data.widget?.title as string)
const vertical = computed(() => props.data.fields?.vertical || false)

// 从 query 中获取配置的 ID
const configuredLabelId = computed(() => {
  const where = props.data.query?.where as any
  return where?.labelId
})

const configuredProgramId = computed(() => {
  const where = props.data.query?.where as any
  return where?.programId
})

const configuredDimensionId = computed(() => {
  const where = props.data.query?.where as any
  return where?.dimensionId
})

async function init() {
  const { query } = props.data
  if (!query)
    return

  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    noteList.value = []
    activityList.value = []
    await nextTick()
  }

  const { table, where } = query
  const [start, end] = range
  const condition = {
    ...where,
    start: start.getTime(),
    end: end.getTime(),
  } as any
  
  // 同时加载所有数据，确保数据同步更新
  if (table == db.note.table) {
    const [labels, programs, notes] = await Promise.all([
      db.label.select(),
      db.program.select(),
      db.note.select(condition),
    ])
    labelList.value = labels
    programList.value = programs
    noteList.value = notes
  }
  else if (table == db.activity.table) {
    const [labels, programs, activities] = await Promise.all([
      db.label.select(),
      db.program.select(),
      db.activity.select(condition),
    ])
    labelList.value = labels
    programList.value = programs
    activityList.value = activities
  }
  else if (table == db.dimension.table) {
    const [labels, programs, notes, activities] = await Promise.all([
      db.label.select(),
      db.program.select(),
      db.note.selectByDimension(condition),
      db.activity.selectByDimension(condition),
    ])
    labelList.value = labels
    programList.value = programs
    noteList.value = notes
    activityList.value = activities
  }
}

// 缓存 xAxisData，避免每次计算都生成新的时间戳导致 ECharts 认为是全新数据
const xAxisData = computed(() => {
  const today = new Date()
  today.setHours(0, 0, 0, 0) // 标准化到当天 0 点
  const x = new Array(day).fill(0).map((_, i) => subDays(today, i).getTime())
  return vertical.value ? x : x.reverse()
})

const option = computed(() => {
  // 如果标签和程序列表还没加载，返回空配置，避免 series 从空到有的动画
  if (labelList.value.length === 0 && programList.value.length === 0) {
    return {}
  }
  
  const transformNoteList = splitByDay(noteList.value, range)
  const transformactivityList = splitByDay(activityList.value, range)

  // 使用预加载的标签和程序列表，保持 series 结构稳定
  // 根据配置过滤要显示的标签/程序
  const filteredLabels = configuredLabelId.value 
    ? labelList.value.filter(l => l.id === configuredLabelId.value)
    : (configuredDimensionId.value ? labelList.value : [])
    
  const filteredPrograms = configuredProgramId.value
    ? programList.value.filter(p => p.id === configuredProgramId.value)
    : (configuredDimensionId.value ? programList.value : [])

  const labelData = filteredLabels.map(({ id, name, color }) => {
    return {
      name,
      type: 'bar',
      stack: 'label',
      data: xAxisData.value.map(day => calcTotalTime(transformNoteList.filter(i => i.label.id == id && (isSameDay(new Date(day), i.start))))),
      itemStyle: {
        color,
        borderRadius: [3, 3, 0, 0],
      },
      clip: true,
      emphasis: {
        focus: 'series',
      },
    }
  })

  const programData = filteredPrograms.map(({ id, name, color }) => {
    return {
      name,
      type: 'bar',
      stack: 'label',
      data: xAxisData.value.map(day => calcTotalTime(transformactivityList.filter(i => i.program.id == id && (isSameDay(new Date(day), i.start))))),
      itemStyle: {
        color,
        borderRadius: [3, 3, 0, 0],
      },
      clip: true,
      emphasis: {
        focus: 'series',
      },
    }
  })

  const xAxis = {
    type: 'category',
    data: xAxisData.value,
    axisLabel: {
      formatter: time => format(new Date(Number(time)), 'MM-dd'),
      interval: vertical.value ? 3 : 5, // 垂直模式下每隔3天，普通模式每隔5天
    },
    axisLine: {
      show: false,
    },
    axisTick: {
      show: false,
    },
    splitLine: {
      show: false,
    },
  }
  const yAxis = {
    type: 'value',
    axisLabel: {
      // 按整小时显示
      formatter: (value: number) => {
        const hours = Math.floor(value / 3600000)
        return hours > 0 ? formatHHmmss(hours * 3600000) : ''
      },
    },
    axisLine: {
      show: false,
    },
    axisTick: {
      show: false,
    },
    splitLine: {
      show: true,
      lineStyle: {
        color: '#f0f0f0',
        type: 'dashed',
      },
    },
    minInterval: calcDuration(1, 'hour'), // 按整小时间隔
  }

  return {
    animation: config.value.chartAnimation ?? true,
    textStyle: {
      fontFamily: fontFamily.value,
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: 'shadow',
      },
      formatter(params) {
        const sum = params.reduce((acc, prev) => acc += prev.value, 0)
        if (sum == 0)
          return

        const { axisValue } = params[0]
        const date = new Date(Number(axisValue))
        const dateText = isSameYear(new Date(), date) ? format(date, 'MM-dd') : format(date, 'yyyy-MM-dd')
        const titleHtml = `
          <div style="margin-bottom: 6px;">
            <span>${dateText}</span>
            <span style="float:right;margin-left:20px;font-size:14px;color:#666;font-weight:900">${formatHHmmss(sum)}</span>
          </div>`
        const content = params.filter(({ value }) => value != 0).sort((a, b) => b.value - a.value).map(({ marker, seriesName, value }) => {
          return `<div class="flex items-center ${(currentSeriesName.length == 0 || currentSeriesName == seriesName) ? '' : 'opacity-30'}">
              <div class="shrink-0">${marker}</div>
              <span style="font-size:14px;color:#666;font-weight:400;margin-left:6px" class="text-ellipsis overflow-hidden">${seriesName}</span>
              <div style="min-width: 40px; flex-grow: 1;"></div>
              <span>${formatHHmmss(value)}</span>
            </div>`
        }).join('')

        return titleHtml + content
      },
      appendToBody: true,
      confine: false,
      position: getTooltipPosition,
      extraCssText: `max-width:350px; background-color: rgba(255, 255, 255, 0.6); backdrop-filter: blur(8px);`,
    },
    xAxis: (vertical.value ? yAxis : xAxis) as any,
    yAxis: (vertical.value ? xAxis : yAxis) as any,
    grid: {
      top: 38,
      right: vertical.value ? 24 : 8,
      bottom: 4,
      left: 8,
      containLabel: true,
    },
    series: [...labelData, ...programData],
  }
})

function handleMouseover(event) {
  currentSeriesName = event.seriesName || ''
}

function handleMouseout() {
  currentSeriesName = ''
}

// 处理柱状图点击事件，跳转到时间线页面
function handleChartClick(params: any) {
  if (params.componentType === 'series') {
    const { axisValue } = params
    // 如果当天没有数据，不跳转
    if (params.value === 0) return
    
    // 获取程序 ID（从 query.where 中获取）
    const programId = configuredProgramId.value
    if (!programId) return
    
    // 格式化日期
    const date = format(new Date(Number(axisValue)), 'yyyy-MM-dd')
    
    // 跳转到时间线页面，带上日期和软件筛选
    router.push({
      path: '/timeline',
      query: {
        category: 'monitor',
        id: String(programId),
        date,
      },
    })
  }
}

watch(() => props.data, init, {
  deep: true,
  immediate: true,
})

// 监听页面刷新 key
watch(() => refreshKey.value, () => {
  init()
})
</script>

<template>
  <div class="relative h-full">
    <!-- 外部标题，z-index 降低避免遮挡操作按钮 -->
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center h-7">
      <span class="text-sm font-bold truncate shrink-0">{{ title }}</span>
    </div>
    <vue-echarts
      class="w-full h-full"
      :option="option" autoresize :theme="theme" @mouseover="handleMouseover"
      @mouseout="handleMouseout" @click="handleChartClick"
    />
  </div>
</template>
