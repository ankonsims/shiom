<script setup lang="ts">
import colors from 'vuetify/util/colors'
import type { EChartsOption } from 'echarts'

import { addDays, getDay, isBefore, isSameYear } from 'date-fns'
import { type SelectActivity, type SelectOverview, db } from '@/modules/database'
import { generateHeatmapPieces } from '@/utils/heatmapColors'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

interface DailyStatus {
  total: number
  list: Array<{
    total: number
    name: string
    color: string
    key: string
  }>
}

const props = defineProps<{
  data: SelectOverview['data']
}>()

const configStore = useConfigStore()

const { config } = storeToRefs(configStore)

const { format, formatHHmmss } = useDateFns()
const { theme, fontFamily, getTooltipPosition } = useEcharts()
const { isDark } = useVuetifyTheme()

const CELL_SIZE = 17

const chartRef = ref()
const activityList = ref<Array<SelectActivity>>([])
// 所有历史活动数据（用于统计总时长）
const allActivityList = ref<Array<SelectActivity>>([])
const day = ref(30)

// 根据语言动态计算边距：中文星期标签短（一/二），英文标签长（Mon/Tue）
const reservedLeft = computed(() => config.value.locale === 'zh-CN' ? 36 : 42)
const reservedRight = computed(() => 12)
// 顶部留给标题和月份标签的空间
const reservedTop = 50
const reservedBottom = 4

// 计算总体汇总统计（使用所有历史数据）
const summaryStats = computed(() => {
  const totalMs = allActivityList.value.reduce((sum, a) => sum + (a.end - a.start), 0)
  // 计算活跃天数
  const activeDaysSet = new Set<string>()
  for (const a of allActivityList.value) {
    activeDaysSet.add(format(a.start, 'yyyy-MM-dd'))
  }
  return {
    total: totalMs,
    activeDays: activeDaysSet.size,
  }
})

const { width, height } = useElementBounding(chartRef)

// 动态计算 cellSize，根据容器高度自适应，保持正方形
const cellSize = computed(() => {
  if (!height.value) return CELL_SIZE
  const usableH = Math.max(80, height.value - reservedTop - reservedBottom)
  const maxSize = Math.floor(usableH / 7)
  return Math.min(CELL_SIZE, maxSize)
})

// 时间范围配置
const timeRange = computed(() => props.data.fields?.timeRange as string || 'auto')

// 根据时间范围计算天数
function getTimeRangeDays(rangeType: string, autoDay: number): number {
  switch (rangeType) {
    case 'month1': return 30
    case 'month3': return 90
    case 'month6': return 180
    case 'year1': return 365
    default: return autoDay // auto
  }
}

const range = computed(() => {
  const effectiveDay = timeRange.value === 'auto' ? day.value : getTimeRangeDays(timeRange.value, day.value)
  return generateRange(effectiveDay)
})

const dailyStatusMap = computed(() => {
  const transformactivityList = splitByDay(activityList.value, range.value).map(({ start, end, program }) => ({ start, end, color: program.color, key: `program-${program.id}`, name: program.name }))

  const map = new Map<string, DailyStatus>()

  for (const { start, end, key, color, name } of transformactivityList) {
    const date = format(start, 'yyyy-MM-dd')
    if (!map.get(date)) {
      map.set(date, {
        total: 0,
        list: [],
      })
    }
    const group = map.get(date)!
    const spend = end - start
    group.total += spend
    const target = group.list.find(i => i.key == key)
    if (target) {
      target.total += spend
    }
    else {
      group.list.push({
        total: spend,
        name,
        color,
        key,
      })
    }
  }

  return map
})

const calendarList = computed(() => {
  const [start, end] = range.value
  for (let time = start; isBefore(time, end); time = addDays(time, 1)) {
    const date = format(time, 'yyyy-MM-dd')
    if (!dailyStatusMap.value.get(date)) {
      dailyStatusMap.value.set(date, {
        total: 0,
        list: [],
      })
    }
  }
  return [...dailyStatusMap.value.entries()].map(([date, { total }]) => [date, total])
})

const title = computed(() => props.data.widget?.title as string)
const color = computed(() => props.data.widget?.color as string || '#1976D2')

// 空白格子颜色：浅色模式用浅灰，暗色模式用稍浅的深灰以显示网格
const emptyColor = computed(() => isDark.value ? '#303030' : colors.grey.lighten2)

// 动态最大值：使用当前显示范围内的最大时长
const maxHours = computed(() => {
  const values = calendarList.value.map(([_, total]) => total as number).filter(v => v > 0)
  if (values.length === 0) return 1
  const maxMs = Math.max(...values)
  const maxH = maxMs / (1000 * 60 * 60)
  return Math.max(maxH, 1)
})

// 使用新的颜色工具生成 pieces
function generateLogPieces(baseColor: string, maxHour: number) {
  const maxMs = calcDuration(maxHour, 'hour')
  return generateHeatmapPieces(baseColor, maxMs, emptyColor.value)
}

async function refresh() {
  const { query } = props.data
  if (!query)
    return

  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    activityList.value = []
    await nextTick()
  }

  const { where } = query
  const [start, end] = range.value
  const condition = {
    ...where,
    start: start.getTime(),
    end: end.getTime(),
  } as any

  // 获取多个程序的活动数据
  activityList.value = await db.activity.select(condition)
}

// 加载所有历史数据（用于统计总时长）
async function loadAllActivities() {
  const { query } = props.data
  if (!query) return
  
  const { where } = query
  // 不限制时间范围，获取所有数据
  const condition = { ...where } as any
  allActivityList.value = await db.activity.select(condition)
}

const buildMarker = (markerColor: string) => `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${markerColor};" class="shrink-0"></span>`

const option = computed<EChartsOption>(() => {
  // 宽度未就绪时返回空配置，避免初始渲染时方块变形
  if (width.value < 100) return {}
  const pieces = generateLogPieces(color.value, maxHours.value)
  return {
    animation: false, // 热力图禁用动画，避免方块从左上角飞入的奇怪效果
    textStyle: {
      fontFamily: fontFamily.value,
    },

    visualMap: {
      show: false,
      type: 'piecewise',
      pieces,
    },
    calendar: {
      left: reservedLeft.value,
      right: reservedRight.value,
      top: reservedTop,
      bottom: reservedBottom,
      range: range.value.map(date => format(date, 'yyyy-MM-dd')),
      cellSize: cellSize.value, // 动态计算保持正方形
      splitLine: {
        show: false,
      },
      dayLabel: {
        nameMap: dayMap[config.value.locale] || dayMap['en-US'],
        firstDay: 1, // 始终周一开始
      },
      monthLabel: {
        show: true,
        nameMap: config.value.locale == 'zh-CN' ? 'ZH' : 'EN',
        margin: 8, // 月份标签与格子的间距
      },
      yearLabel: {
        show: false,
      },
      itemStyle: {
        borderWidth: config.value.heatmapCellGap ?? 2,
        borderColor: isDark.value ? '#212121' : '#ffffff',
        borderRadius: 3,
      },
    },
    tooltip: {
      borderColor: 'transparent',
      formatter(params) {
        const [time, value] = params.value
        const date = new Date(time)
        const dateText = isSameYear(new Date(), date) ? format(date, 'MM-dd') : format(date, 'yyyy-MM-dd')
        if (value == 0)
          return ''

        const key = format(date, 'yyyy-MM-dd')
        const timeDetail = dailyStatusMap.value.get(key)?.list.sort((a, b) => b.total - a.total) || []
        
        // 限制显示数量，超过 10 条显示 "+X 更多"
        const MAX_DISPLAY = 10
        const displayList = timeDetail.slice(0, MAX_DISPLAY)
        const remainingCount = timeDetail.length - MAX_DISPLAY
        
        const timeDetailTemplate = displayList.map(({
          name, total, color: itemColor,
        }) => `<div style="display: flex; align-items: center;">${buildMarker(itemColor)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${name}</span><div style="min-width: 40px; flex-grow: 1;"></div><span>${formatHHmmss(total)}</span></div>`).join('')
        
        const moreTemplate = remainingCount > 0 
          ? `<div style="text-align: center; color: #888; font-size: 12px; margin-top: 4px;">+${remainingCount} 更多</div>` 
          : ''

        return `<div style="margin-bottom: 6px;">
                  <span>${dateText}</span>
                  <span style="float:right;margin-left:20px;font-size:14px;color:#666;font-weight:900">${formatHHmmss(value)}</span>
                </div>
                <div>
                  ${timeDetailTemplate}
                  ${moreTemplate}
                </div>
                `
      },
      appendToBody: true,
      confine: false,
      position: getTooltipPosition,
      extraCssText: 'max-width:350px; background-color: rgba(255, 255, 255, 0.6); backdrop-filter: blur(8px);',
    },
    series: {
      type: 'heatmap',
      coordinateSystem: 'calendar',
      data: calendarList.value,
      itemStyle: {
        borderRadius: 3,
      },
    },
  }
})

watch(() => props.data, () => {
  refresh()
  loadAllActivities()
}, {
  deep: true,
  immediate: true,
})

// 监听页面刷新 key
watch(() => refreshKey.value, () => {
  refresh()
  loadAllActivities()
})

// 监听 day 变化，重新获取数据（宽度变化导致显示天数变化时）
watch(day, () => {
  refresh()
})

watchDebounced(width, (v) => {
  // 只有当宽度有效时才更新 day，避免初始化时方块变形
  if (v < 100) return
  const effectiveCellSize = cellSize.value || CELL_SIZE
  const week = ~~((v - 70) / effectiveCellSize)
  const newDay = week * 7 + getDay(new Date())
  // 只有当 day 变化时才更新，避免不必要的刷新
  if (day.value !== newDay) {
    day.value = newDay
  }
}, {
  debounce: 300,
  immediate: true,
})
</script>

<template>
  <div class="relative h-full">
    <!-- 标题和汇总统计在同一行，z-index 降低避免遮挡操作按钮 -->
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center gap-2 h-7">
      <span class="text-sm font-bold truncate shrink-0">{{ title }}</span>
      <div class="flex items-center gap-1 text-xs opacity-70 whitespace-nowrap" style="font-size: 11px;">
        <span>{{ summaryStats.activeDays }}{{ $t('widget.activeStatusCalendar.days') }}</span>
        <span>{{ $t('widget.activeStatusCalendar.total') }}{{ formatHHmmss(summaryStats.total) }}</span>
      </div>
    </div>
    <vue-echarts ref="chartRef" class="w-full h-full" :option="option" autoresize :theme="theme" />
  </div>
</template>
