<script setup lang="ts">
import { isSameDay, isSameHour, subDays, addDays } from 'date-fns'

import { db } from '@/modules/database'
import type { SelectActivity, SelectLabel, SelectNote, SelectOverview, SelectProgram } from '@/modules/database'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

interface TitleWithDuration {
  title: string
  duration: number
}

const props = defineProps<{
  selectedDate: Date
  data: SelectOverview['data']
  dateRefreshKey: number
}>()

const { selectedDate: selectedDateVModel, dateRefreshKey: dateRefreshKeyVModel } = useVModels(props)

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { formatHHmmss, formatYYYYmmdd, format } = useDateFns()
const { theme, fontFamily, getTooltipPosition } = useEcharts()
const router = useRouter()

const noteList = ref<Array<SelectNote>>([])
const labelList = ref<Array<SelectLabel>>([])
const activityList = ref<Array<SelectActivity>>([])
const programList = ref<Array<SelectProgram>>([])
const datePickerVisible = ref(false)
let currentSeriesName = ''
let currentHour = -1

const vertical = computed(() => props.data.fields?.vertical || false)

// 当天总时长统计
const totalTime = computed(() => {
  const dayActivities = activityList.value.filter(i => isSameDay(selectedDateVModel.value, i.start))
  return dayActivities.reduce((acc, cur) => acc + (cur.end - cur.start), 0)
})

/**
 * 规范化标题：提取文件名，去除路径和后缀
 */
function normalizeTitle(title: string): string {
  if (!title) return ''
  let normalized = title
  const lastBackslash = normalized.lastIndexOf('\\')
  const lastSlash = normalized.lastIndexOf('/')
  const lastSeparator = Math.max(lastBackslash, lastSlash)
  if (lastSeparator !== -1) {
    normalized = normalized.substring(lastSeparator + 1)
  }
  normalized = normalized.replace(/\.(md|txt|doc|docx|pdf|html|htm)$/i, '')
  return normalized
}

// 缓存当天按小时分组的活动数据
const hourlyActivityCache = computed(() => {
  const transformActivityList = splitByHour(activityList.value).filter(i => isSameDay(selectedDateVModel.value, i.start))
  const cache = new Map<string, TitleWithDuration[]>()
  
  for (const program of programList.value) {
    const showTitle = (program as any).showTitle !== 0
    if (!showTitle) continue
    
    for (let hour = 0; hour < 24; hour++) {
      const key = `${program.name}-${hour}`
      const activities = transformActivityList.filter(i => 
        i.program.id === program.id && 
        isSameHour(new Date(selectedDateVModel.value).setHours(hour), i.start)
      )
      
      const titleDurationMap = new Map<string, number>()
      for (const activity of activities) {
        const rawTitle = (activity as any).title as string
        const title = normalizeTitle(rawTitle)
        if (title) {
          const duration = activity.end - activity.start
          titleDurationMap.set(title, (titleDurationMap.get(title) || 0) + duration)
        }
      }
      
      const minMs = (config.value.minActivityDuration ?? 5) * 1000
      const result = [...titleDurationMap.entries()]
        .map(([title, duration]) => ({ title, duration }))
        .filter(({ duration }) => duration >= minMs)
        .sort((a, b) => b.duration - a.duration)
      
      if (result.length > 0) {
        cache.set(key, result)
      }
    }
  }
  
  return cache
})

// 获取指定小时和程序的活动标题（使用缓存）
function getActivityTitlesWithDuration(hour: number, programName: string): TitleWithDuration[] {
  return hourlyActivityCache.value.get(`${programName}-${hour}`) || []
}

// 根据程序名获取程序 ID
function getProgramIdByName(programName: string): number | undefined {
  return programList.value.find(p => p.name === programName)?.id
}

// 日期导航
function prevDay() {
  selectedDateVModel.value = subDays(selectedDateVModel.value, 1)
}

function nextDay() {
  selectedDateVModel.value = addDays(selectedDateVModel.value, 1)
}

async function goToday() {
  const today = new Date()
  const wasToday = isSameDay(selectedDateVModel.value, today)
  // 总是设置为今天并刷新
  selectedDateVModel.value = today
  // 如果之前已经是今天，watch 不会触发，需要手动刷新
  if (wasToday) {
    await init(today)
    // 递增 dateRefreshKey 通知其他共享 selectedDate 的组件刷新（仅柱状图和饼图）
    dateRefreshKeyVModel.value++
  }
}

const option = computed(() => {
  const x = new Array(24).fill(0).map((_, i) => i)
  const xAxisData = vertical.value ? x.reverse() : x

  const transformNoteList = splitByHour(noteList.value).filter(i => isSameDay(selectedDateVModel.value, i.start))
  const transformactivityList = splitByHour(activityList.value).filter(i => isSameDay(selectedDateVModel.value, i.start))

  const labelData = labelList.value.map(({ id, name }) => {
    return {
      name,
      type: 'bar',
      stack: 'label',
      data: xAxisData.map(time => calcTotalTime(transformNoteList.filter(i => i.label.id == id && (isSameHour(new Date(selectedDateVModel.value).setHours(time), i.start))))),
      itemStyle: {
        color: transformNoteList.find(i => i.label.id == id)?.label.color,
        borderRadius: [3, 3, 0, 0], // 圆角
      },
      clip: true,
      emphasis: {
        focus: 'series',
      },
    }
  })

  const programData = programList.value.map(({ id, name }) => {
    return {
      name,
      type: 'bar',
      stack: 'label',
      data: xAxisData.map(time => calcTotalTime(transformactivityList.filter(i => i.program.id == id && (isSameHour(new Date(selectedDateVModel.value).setHours(time), i.start))))),
      itemStyle: {
        color: transformactivityList.find(i => i.program.id == id)?.program.color,
        borderRadius: [3, 3, 0, 0], // 圆角
      },
      clip: true,
      emphasis: {
        focus: 'series',
      },
    }
  })

  const xAxis = [
    {
      type: 'category',
      data: xAxisData,
      axisLabel: {
        formatter: complement,
        interval: vertical.value ? 2 : 0, // 垂直模式下每隔2个显示一个标签
      },
      axisLine: {
        show: false, // 隐藏轴线
      },
      axisTick: {
        show: false, // 隐藏刻度线
      },
      splitLine: {
        show: false, // 隐藏分割线
      },
    },
  ]

  const yAxis = [
    {
      type: 'value',
      axisLabel: {
        formatter: formatHHmmss,
      },
      axisLine: {
        show: false, // 隐藏轴线
      },
      axisTick: {
        show: false, // 隐藏刻度线
      },
      minInterval: calcDuration(0.5, 'hour'),
      splitLine: {
        show: true,
        lineStyle: {
          color: '#f0f0f0',
          type: 'dashed',
        },
      },
    },
  ]

  return {
    animation: config.value.chartAnimation ?? true,
    textStyle: {
      fontFamily: fontFamily.value,
    },
    tooltip: {
      trigger: 'axis',
      appendToBody: true, // 添加到 body 避免被裁剪
      confine: false, // 不限制在容器内
      axisPointer: {
        type: 'shadow',
      },
      formatter(params) {
        // 获取当前 hover 的小时
        const hour = params[0]?.axisValue
        currentHour = typeof hour === 'number' ? hour : parseInt(hour, 10)
        
        const items = params.filter(({ value }) => value != 0).sort((a, b) => b.value - a.value)
        
        return items.map(({ marker, seriesName, value }, index) => {
          // 获取该时间段的活动标题（带时长）
          const titlesWithDuration = getActivityTitlesWithDuration(currentHour, seriesName)
          const titlesHtml = titlesWithDuration.length > 0 
            ? `<div style="font-size:11px;color:#999;margin-left:16px;max-width:250px;">
                ${titlesWithDuration.slice(0, 3).map(t => `<div style="display:flex;align-items:center;"><span style="flex:1;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;margin-right:8px;">• ${t.title}</span><span style="color:#888;flex-shrink:0;">${formatHHmmss(t.duration)}</span></div>`).join('')}
                ${titlesWithDuration.length > 3 ? `<div style="color:#888;">+${titlesWithDuration.length - 3} 更多...</div>` : ''}
              </div>`
            : ''
          
          // 判断是否高亮：当有选中的 series 时，只有选中的才高亮
          const isHighlighted = currentSeriesName.length == 0 || currentSeriesName == seriesName
          // 增强高亮效果：非高亮的更透明
          const opacity = isHighlighted ? '1' : '0.2'
          const fontWeight = isHighlighted ? '600' : '400'
          
          // 在软件之间添加分隔线（除了第一个）
          const separator = index > 0 ? '<div style="border-top:1px solid #e0e0e0;margin:4px 0;"></div>' : ''
          
          return `${separator}
            <div style="opacity:${opacity};">
              <div class="flex items-center">
                <div class="shrink-0">${marker}</div>
                <span style="font-size:14px;color:#666;font-weight:${fontWeight};margin-left:6px" class="text-ellipsis overflow-hidden">${seriesName}</span>
                <div style="min-width: 40px; flex-grow: 1;"></div>
                <span style="font-weight:${fontWeight};">${formatHHmmss(value)}</span>
              </div>
              ${titlesHtml}
            </div>`
        }).join('')
      },
      position: getTooltipPosition,
      extraCssText: `max-width:350px; background-color: rgba(255, 255, 255, 0.6); backdrop-filter: blur(8px);`,
    },
    grid: {
      top: 38,
      right: vertical.value ? 24 : 8,
      bottom: 4,
      left: 8,
      containLabel: true,
      show: false,
      borderWidth: 0,
      borderColor: 'transparent',
    },
    xAxis: (vertical.value ? yAxis : xAxis) as any,
    yAxis: (vertical.value ? xAxis : yAxis) as any,
    series: [...labelData, ...programData],
  }
})

async function init(date: Date) {
  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    noteList.value = []
    activityList.value = []
    await nextTick()
  }

  const range = generateRange(1, date)
  const [start, end] = range.map(date => date.getTime())
    ;[noteList.value, activityList.value, labelList.value, programList.value] = await Promise.all([
    db.note.select({
      start,
      end,
    }),
    db.activity.select({
      start,
      end,
    }),
    db.label.select(),
    db.program.select(),
  ])
}

function handleMouseover(event) {
  if (event.seriesName && event.seriesName !== currentSeriesName) {
    currentSeriesName = event.seriesName
  }
}

function handleMouseout() {
  if (currentSeriesName !== '') {
    currentSeriesName = ''
  }
}

// 点击柱状图跳转到时间线
function handleClick(event: any) {
  if (event.componentType === 'series') {
    const date = format(selectedDateVModel.value, 'yyyy-MM-dd')
    // 获取点击的小时
    const hour = typeof event.name === 'number' ? event.name : parseInt(event.name, 10)
    
    // 判断是点击单个软件还是整个柱状图
    // 如果 currentSeriesName 有值，说明鼠标在某个软件上，跳转到单软件时间线
    // 否则跳转到总时间线
    if (currentSeriesName && event.seriesName === currentSeriesName) {
      // 点击单个软件：跳转到单软件时间线的指定小时
      const programId = getProgramIdByName(event.seriesName)
      if (programId) {
        router.push({
          path: '/timeline',
          query: {
            date,
            category: 'monitor',
            id: String(programId),
            hour: String(hour),
          },
        })
      }
    } else {
      // 点击整个柱状图（所有软件高亮时）：跳转到总时间线的指定小时
      router.push({
        path: '/timeline',
        query: {
          date,
          hour: String(hour),
        },
      })
    }
  }
}

const chartRef = ref()
const route = useRoute()

watchImmediate(selectedDateVModel, init)

// 监听全局页面刷新 key
watch(() => refreshKey.value, () => {
  init(selectedDateVModel.value)
})

// 监听日期组件专用刷新 key（仅柱状图和饼图之间同步）
watch(dateRefreshKeyVModel, () => {
  init(selectedDateVModel.value)
})

// 监听路由变化，重置图表高亮状态（从时间线返回时）
watch(() => route.path, () => {
  nextTick(() => {
    if (chartRef.value) {
      // 取消所有高亮
      chartRef.value.dispatchAction({
        type: 'downplay',
      })
    }
  })
})

// 页面激活时重置图表高亮状态
onActivated(() => {
  nextTick(() => {
    if (chartRef.value) {
      // 取消所有高亮
      chartRef.value.dispatchAction({
        type: 'downplay',
      })
    }
  })
})
</script>

<template>
  <div class="relative h-full">
    <!-- 标题和导航控件在同一行，z-index 降低避免遮挡操作按钮 -->
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center gap-1 h-7">
      <span class="text-sm font-bold shrink-0 leading-7">{{ formatYYYYmmdd(selectedDateVModel) }}</span>
      <div class="flex items-center h-6">
        <v-btn icon variant="text" density="compact" size="x-small" class="h-6! w-6! min-w-6!" @click="prevDay">
          <v-icon size="small">mdi-chevron-left</v-icon>
        </v-btn>
        <v-btn variant="text" density="compact" size="x-small" class="h-6! px-1! leading-6">
          {{ $t('timeblock.today') }}
          <v-dialog activator="parent" v-model="datePickerVisible">
            <v-card>
              <v-card-title class="flex items-center justify-between py-2 px-4">
                <span>{{ $t('timeblock.selectDate') }}</span>
                <v-btn icon size="x-small" variant="text" @click="datePickerVisible = false">
                  <v-icon>mdi-close</v-icon>
                </v-btn>
              </v-card-title>
              <v-date-picker v-model="selectedDateVModel" show-adjacent-months class="w-full!" @update:model-value="datePickerVisible = false" />
            </v-card>
          </v-dialog>
        </v-btn>
        <v-btn icon variant="text" density="compact" size="x-small" class="h-6! w-6! min-w-6!" @click="goToday">
          <v-icon size="small">mdi-restore</v-icon>
        </v-btn>
        <v-btn icon variant="text" density="compact" size="x-small" class="h-6! w-6! min-w-6!" @click="nextDay">
          <v-icon size="small">mdi-chevron-right</v-icon>
        </v-btn>
      </div>
      <div v-if="totalTime > 0" class="flex items-center gap-1 text-xs opacity-70 whitespace-nowrap" style="font-size: 11px;">
        <span>{{ $t('widget.activeStatusCalendar.total') }}{{ formatHHmmss(totalTime) }}</span>
      </div>
    </div>
    <vue-echarts ref="chartRef" :option="option" autoresize :theme="theme" class="w-full h-full" @mouseover="handleMouseover" @mouseout="handleMouseout" @click="handleClick" />
  </div>
</template>

<style scoped>
</style>
