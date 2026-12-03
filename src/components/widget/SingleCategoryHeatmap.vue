<script setup lang="ts">
import colors from 'vuetify/util/colors'
import type { EChartsOption } from 'echarts'

import { addDays, getDay, isBefore, isSameYear } from 'date-fns'
import { type SelectActivity, type SelectNote, type SelectOverview, db } from '@/modules/database'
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

// 窗口级别的统计
interface WindowStatus {
  total: number
  title: string
  programName: string
  color: string
}

const props = defineProps<{
  data: SelectOverview['data']
}>()

const configStore = useConfigStore()

const { config } = storeToRefs(configStore)

const router = useRouter()
const { format, formatHHmmss } = useDateFns()
const { theme, fontFamily, getTooltipPosition } = useEcharts()
const { isDark } = useVuetifyTheme()

const CELL_SIZE = 17

const chartRef = ref()
const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])
// 所有历史活动数据（用于统计总时长）
const allNoteList = ref<Array<SelectNote>>([])
const allActivityList = ref<Array<SelectActivity>>([])
const day = ref(30)

const { width, height } = useElementBounding(chartRef)

// 顶部留给标题和月份标签的空间
const reservedTop = 50
const reservedBottom = 4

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
  const transformNoteList = splitByDay(noteList.value, range.value).map(({ start, end, label }) => ({ start, end, color: label.color, key: `label-${label.id}`, name: label.name, title: '' }))
  const transformactivityList = splitByDay(activityList.value, range.value).map(({ start, end, program, title }) => ({ start, end, color: program.color, key: `program-${program.id}`, name: program.name, title: title || '' }))

  const map = new Map<string, DailyStatus>()

  for (const { start, end, key, color, name } of [...transformNoteList, ...transformactivityList]) {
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

// 窗口级别的每日统计（按 Activity.title 分组）
const dailyWindowStatusMap = computed(() => {
  const transformactivityList = splitByDay(activityList.value, range.value).map(({ start, end, program, title }) => {
    // 检查程序的 showTitle 设置，决定是否显示窗口标题
    const showTitle = (program as any).showTitle ?? 1
    // 规范化标题（提取文件名，去除后缀）
    const normalizedTitle = normalizeTitle(title || '')
    const displayTitle = showTitle && normalizedTitle ? normalizedTitle : program.name
    return { 
      start, 
      end, 
      color: program.color, 
      programName: program.name, 
      title: displayTitle
    }
  })

  const map = new Map<string, WindowStatus[]>()

  for (const { start, end, color, programName, title } of transformactivityList) {
    const date = format(start, 'yyyy-MM-dd')
    if (!map.get(date)) {
      map.set(date, [])
    }
    const group = map.get(date)!
    const spend = end - start
    // 使用 title 作为 key 来分组
    const target = group.find(i => i.title === title && i.programName === programName)
    if (target) {
      target.total += spend
    }
    else {
      group.push({
        total: spend,
        title,
        programName,
        color,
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
const color = computed(() => props.data.widget?.color as string)

// 根据语言动态计算边距：中文星期标签短（一/二），英文标签长（Mon/Tue）
const reservedLeft = computed(() => config.value.locale === 'zh-CN' ? 36 : 42)
const reservedRight = computed(() => 12)

// 计算总体汇总统计（使用所有历史数据）
const summaryStats = computed(() => {
  const noteTotalMs = allNoteList.value.reduce((sum, n) => sum + (n.end - n.start), 0)
  const activityTotalMs = allActivityList.value.reduce((sum, a) => sum + (a.end - a.start), 0)
  const totalMs = noteTotalMs + activityTotalMs
  
  // 计算活跃天数
  const activeDaysSet = new Set<string>()
  for (const n of allNoteList.value) {
    activeDaysSet.add(format(n.start, 'yyyy-MM-dd'))
  }
  for (const a of allActivityList.value) {
    activeDaysSet.add(format(a.start, 'yyyy-MM-dd'))
  }
  const activeDays = activeDaysSet.size
  const avgMs = activeDays > 0 ? totalMs / activeDays : 0
  return {
    total: totalMs,
    activeDays,
    avgPerDay: avgMs,
  }
})

// 空白格子颜色：浅色模式用浅灰，暗色模式用稍浅的深灰以显示网格
const emptyColor = computed(() => isDark.value ? '#303030' : colors.grey.lighten2)

// 动态最大值：使用当前显示范围内的最大时长（小时）
const maxHours = computed(() => {
  const values = calendarList.value.map(([_, total]) => total as number).filter(v => v > 0)
  if (values.length === 0) return 1 // 防止除零
  const maxMs = Math.max(...values)
  const maxH = maxMs / (1000 * 60 * 60)
  // 最小为 1 小时，确保有足够的分层
  return Math.max(maxH, 1)
})

// 是否显示详情（从热力图配置中读取，默认 true）
const showDetail = computed(() => {
  const configValue = props.data.fields?.showMarkerDetail
  return configValue !== false
})

// 是否使用窗口标题进行统计（从配置中读取，默认 true）
const useTitle = computed(() => {
  const configValue = props.data.fields?.useTitle
  return configValue !== false
})

// 使用新的颜色工具生成 pieces
function generateLogPieces(baseColor: string, maxHour: number) {
  // 最大值转换为毫秒
  const maxMs = calcDuration(maxHour, 'hour')
  return generateHeatmapPieces(baseColor, maxMs, emptyColor.value)
}

async function refresh() {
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
  const [start, end] = range.value
  const condition = {
    ...where,
    start: start.getTime(),
    end: end.getTime(),
  } as any
  
  // 获取主要数据
  if (table == db.note.table) {
    noteList.value = await db.note.select(condition)
  }
  else if (table == db.activity.table) {
    activityList.value = await db.activity.select(condition)
  }
  else if (table == db.dimension.table) {
    noteList.value = await db.note.selectByDimension(condition)
    activityList.value = await db.activity.selectByDimension(condition)
  }
}

// 加载所有历史数据（用于统计总时长）
async function loadAllData() {
  const { query } = props.data
  if (!query) return
  
  const { table, where } = query
  // 不限制时间范围，获取所有数据
  const condition = { ...where } as any
  
  if (table == db.note.table) {
    allNoteList.value = await db.note.select(condition)
    allActivityList.value = []
  }
  else if (table == db.activity.table) {
    allNoteList.value = []
    allActivityList.value = await db.activity.select(condition)
  }
  else if (table == db.dimension.table) {
    allNoteList.value = await db.note.selectByDimension(condition)
    allActivityList.value = await db.activity.selectByDimension(condition)
  }
}

const buildMarker = color => `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${color};" class="shrink-0"></span>`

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
      appendToBody: true,
      confine: false,
      formatter(params) {
        // 跳过 scatter 系列的 tooltip
        if (!params?.value || params.seriesType === 'scatter') {
          return ''
        }
        const [time, value] = params.value
        const date = new Date(time)
        const dateText = isSameYear(new Date(), date) ? format(date, 'MM-dd') : format(date, 'yyyy-MM-dd')
        const key = format(date, 'yyyy-MM-dd')
        
        // 如果没有时间，返回空
        if (value == 0)
          return ''

        const MAX_ITEMS = 8 // 最多显示8条
        const moreText = config.value.locale === 'zh-CN' ? '更多...' : 'more...'
        const minDurationMs = (config.value.minActivityDuration ?? 5) * 1000

        // 构建 tooltip：日期行
        let result = `<div style="margin-bottom: 6px;">
                  <span>${dateText}</span>
                  <span style="float:right;margin-left:20px;font-size:14px;color:#666;font-weight:900">${formatHHmmss(value)}</span>
                </div>`
        
        // 根据 showDetail 决定是否显示详情列表
        if (showDetail.value) {
          // 根据 useTitle 决定显示窗口详情还是软件详情
          if (useTitle.value) {
            // 显示窗口级别详情（按 title 分组），过滤掉小于最小时长的
            const windowDetail = (dailyWindowStatusMap.value.get(key) || [])
              .filter(i => i.total >= minDurationMs)
              .sort((a, b) => b.total - a.total)
            const displayItems = windowDetail.slice(0, MAX_ITEMS)
            const remainingCount = windowDetail.length - MAX_ITEMS
            
            const windowDetailTemplate = displayItems.map(({
              title, total, color: itemColor,
            }) => {
              return `<div style="display: flex; align-items: center;">${buildMarker(itemColor)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${title}</span><div style="min-width: 40px; flex-grow: 1;"></div><span>${formatHHmmss(total)}</span></div>`
            }).join('')
            
            if (windowDetailTemplate) {
              result += `<div style="border-top: 1px solid #eee; padding-top: 4px;">${windowDetailTemplate}</div>`
              if (remainingCount > 0) {
                result += `<div style="color:#888;font-size:11px;margin-top:4px;">+${remainingCount} ${moreText}</div>`
              }
            }
          } else {
            // 显示软件级别详情，过滤掉小于最小时长的
            const timeDetail = (dailyStatusMap.value.get(key)?.list || [])
              .filter(i => i.total >= minDurationMs)
              .sort((a, b) => b.total - a.total)
            const displayItems = timeDetail.slice(0, MAX_ITEMS)
            const remainingCount = timeDetail.length - MAX_ITEMS
            
            const timeDetailTemplate = displayItems.map(({
              name, total, color: itemColor,
            }) => `<div style="display: flex; align-items: center;">${buildMarker(itemColor)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${name}</span><div style="min-width: 40px; flex-grow: 1;"></div><span>${formatHHmmss(total)}</span></div>`).join('')
            
            if (timeDetailTemplate) {
              result += `<div style="border-top: 1px solid #eee; padding-top: 4px;">${timeDetailTemplate}</div>`
              if (remainingCount > 0) {
                result += `<div style="color:#888;font-size:11px;margin-top:4px;">+${remainingCount} ${moreText}</div>`
              }
            }
          }
        }
        
        return result
      },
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
      // 有数据的单元格显示为可点击
      emphasis: {
        itemStyle: {
          shadowBlur: 10,
          shadowColor: 'rgba(0, 0, 0, 0.3)',
        },
      },
      cursor: 'pointer',
    },
  }
})

// 处理热力图点击事件，跳转到时间线页面
function handleChartClick(params: any) {
  if (params.componentType === 'series' && params.seriesType === 'heatmap') {
    const [dateStr, value] = params.value
    // 如果当天没有数据，不跳转
    if (value === 0) return
    
    // 获取程序 ID（从 query.where 中获取）
    const programId = props.data.query?.where?.programId
    if (!programId) return
    
    // 跳转到时间线页面，带上日期和软件筛选
    router.push({
      path: '/timeline',
      query: {
        category: 'monitor',
        id: String(programId),
        date: dateStr,
      },
    })
  }
}

watch(() => props.data, () => {
  refresh()
  loadAllData()
}, {
  deep: true,
  immediate: true,
})

// 监听页面刷新 key
watch(() => refreshKey.value, () => {
  refresh()
  loadAllData()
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
    <vue-echarts ref="chartRef" class="w-full h-full" :option="option" autoresize :theme="theme" @click="handleChartClick" />
  </div>
</template>
