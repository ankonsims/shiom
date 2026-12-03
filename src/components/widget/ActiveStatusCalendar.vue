<script setup lang="ts">
import type { EChartsOption } from 'echarts'
import { addDays, getDay, isBefore, isSameDay, isSameYear } from 'date-fns'
import colors from 'vuetify/util/colors'

import { invoke } from '@tauri-apps/api/core'
import type { ObsidianNote } from '@/hooks/useObsidian'
import type { SelectOverview } from '@/modules/database'
import { generateHeatmapPieces } from '@/utils/heatmapColors'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

interface DailyStatus {
  total: number
  list: Array<{
    total: number
    name: string
    color: string
  }>
}

const props = defineProps<{
  selectedDate: Date
  data?: SelectOverview['data']
}>()

const CELL_SIZE = 17

const { selectedDate: selectedDateVModel } = useVModels(props)

const configStore = useConfigStore()
const extensionStore = useExtensionStore()

const { t } = useI18n()
const { format, formatHHmmss } = useDateFns()
const { theme, fontFamily, getTooltipPosition } = useEcharts()
const { isDark } = useVuetifyTheme()
const { getList: getObsidianNoteList, getObsidianProgramColor } = useObsidian()

const { config } = storeToRefs(configStore)
const { ready: isExtensionReady } = storeToRefs(extensionStore)

const momentList = ref<Array<ObsidianNote>>([])
const chartRef = ref()
const obsidianColor = ref('#9c27b0') // 默认紫色，会被实际颜色替换

const dailyStatusMap = ref<Map<string, DailyStatus>>(new Map())

// 从组件配置读取是否显示详情（默认为 true）
const showDetail = computed(() => props.data?.fields?.showMarkerDetail ?? true)

const { width, height } = useElementBounding(chartRef)

const day = ref(30)
const range = computed(() => generateRange(day.value))

const weeks = computed(() => Math.max(1, Math.ceil(day.value / 7)))
// 根据语言动态计算边距：中文星期标签短（一/二），英文标签长（Mon/Tue）
const reservedLeft = computed(() => config.value.locale === 'zh-CN' ? 36 : 42)
const reservedRight = computed(() => 12)
const reservedTop = 50 // 顶部空间（标题 + 月份标签）
const reservedBottom = 4 // 底部空间
const cellSize = computed(() => {
  // 使用固定单元格大小，不超出容器
  if (!height.value) return CELL_SIZE
  // 计算可用高度，留给标题和月份标签空间
  const usableH = Math.max(80, height.value - reservedTop - reservedBottom)
  const maxSize = Math.floor(usableH / 7)
  // 限制最大单元格大小为 17
  return Math.min(CELL_SIZE, maxSize)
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

const buildMarker = color => `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${color};" class="shrink-0"></span>`

const hour = (h: number) => 1000 * 60 * 60 * h

// 自定义颜色或默认绿色
const widgetColor = computed(() => props.data?.widget?.color as string || '#4CAF50')

// 空白格子颜色：浅色模式用浅灰，暗色模式用稍浅的深灰以显示网格
const emptyColor = computed(() => isDark.value ? '#303030' : colors.grey.lighten2)

// 动态最大小时数：使用当前显示范围内的最大时长
const maxHours = computed(() => {
  const values = calendarList.value.map(([_, total]) => total as number).filter(v => v > 0)
  if (values.length === 0) return 1 // 防止除零
  const maxMs = Math.max(...values)
  const maxH = maxMs / (1000 * 60 * 60)
  return Math.max(maxH, 1)
})

// 计算总体汇总统计
const summaryStats = computed(() => {
  const values = calendarList.value.map(([_, total]) => total as number)
  const totalMs = values.reduce((sum, v) => sum + v, 0)
  const activeDays = values.filter(v => v > 0).length
  const avgMs = activeDays > 0 ? totalMs / activeDays : 0
  return {
    total: totalMs,
    activeDays,
    avgPerDay: avgMs,
  }
})

// 使用新的颜色工具生成 pieces
function generateColorPieces(baseColor: string, maxHour: number) {
  const maxMs = hour(maxHour)
  return generateHeatmapPieces(baseColor, maxMs, emptyColor.value)
}

const option = computed<EChartsOption>(() => {
  // 宽度未就绪时返回空配置，避免初始渲染时方块变形
  if (width.value < 100) return {}
  return {
    animation: false, // 热力图禁用动画，避免方块从左上角飞入的奇怪效果
    textStyle: {
      fontFamily: fontFamily.value,
    },
    visualMap: {
      show: false,
      type: 'piecewise',
      pieces: generateColorPieces(widgetColor.value, maxHours.value),
      // 只应用于第一个系列（heatmap），不影响 scatter 系列
      seriesIndex: 0,
    },
    calendar: {
      left: reservedLeft.value,
      right: reservedRight.value,
      top: reservedTop,
      bottom: reservedBottom,
      range: range.value.map(date => format(date, 'yyyy-MM-dd')),
      cellSize: cellSize.value, // 使用单个数值确保正方形
      splitLine: {
        show: false,
      },
      dayLabel: {
        nameMap: dayMap[config.value.locale] || dayMap['en-US'],
        firstDay: 1, // 始终周一开始
      },
      monthLabel: {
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
        // 跳过 scatter 系列的 tooltip（使用 heatmap 的 tooltip）
        if (!params?.value || params.seriesType === 'scatter') {
          return ''
        }
        const [time, value] = params.value
        const date = new Date(time)
        const dateText = isSameYear(new Date(), date) ? format(date, 'MM-dd') : format(date, 'yyyy-MM-dd')
        const key = format(date, 'yyyy-MM-dd')
        const minDurationMs = (config.value.minActivityDuration ?? 5) * 1000
        // 过滤掉小于最小时长的记录
        const timeDetail = (dailyStatusMap.value.get(key)?.list || [])
          .filter(i => i.total >= minDurationMs)
          .sort((a, b) => b.total - a.total)
        // 筛选在该日期创建或修改的笔记
        const momentDetail = momentList.value.filter(i => isSameDay(i.created, date) || isSameDay(i.updated, date))
        if (timeDetail.length == 0 && momentDetail.length == 0)
          return ''

        const MAX_ITEMS = 8 // 最多显示8条
        const moreText = config.value.locale === 'zh-CN' ? '更多...' : 'more...'

        // 分隔线样式
        const separator = `<div style="border-top: 1px solid ${isDark.value ? '#444' : '#ddd'}; margin: 6px 0;"></div>`

        // 时间统计项（限制数量）
        const displayTimeDetail = timeDetail.slice(0, MAX_ITEMS)
        const remainingTimeCount = timeDetail.length - MAX_ITEMS
        
        const timeDetailTemplate = displayTimeDetail.map(({
          name, total, color,
        }) => `<div style="display: flex; align-items: center;">${buildMarker(color)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${name}</span><div style="min-width: 40px; flex-grow: 1;"></div><span>${formatHHmmss(total)}</span></div>`).join('')

        // Obsidian 笔记项（使用 obsidianColor，也限制数量）
        const displayMomentDetail = momentDetail.slice(0, MAX_ITEMS)
        const remainingMomentCount = momentDetail.length - MAX_ITEMS
        
        const momentDetailTemplate = displayMomentDetail.map(({ name }) => `<div style="display: flex; align-items: center;">${buildMarker(obsidianColor.value)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${name}</span><div style="min-width: 40px; flex-grow: 1;"></div></div>`).join('')

        // 日期标题带分隔线
        let result = `<div style="margin-bottom: 6px;">
                  <span>${dateText}</span>
                  <span style="float:right;margin-left:20px;font-size:14px;color:#666;font-weight:900">${formatHHmmss(value)}</span>
                </div>`
        result += separator

        // 时间统计
        if (timeDetailTemplate) {
          result += `<div>${timeDetailTemplate}</div>`
          if (remainingTimeCount > 0) {
            result += `<div style="color:#888;font-size:11px;margin-top:4px;">+${remainingTimeCount} ${moreText}</div>`
          }
        }

        // Obsidian 笔记（如果有，添加分隔线）- 根据配置决定是否显示
        if (momentDetailTemplate && showDetail.value) {
          if (timeDetailTemplate) {
            result += separator
          }
          result += `<div>${momentDetailTemplate}</div>`
          if (remainingMomentCount > 0) {
            result += `<div style="color:#888;font-size:11px;margin-top:4px;">+${remainingMomentCount} ${moreText}</div>`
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
    },
  }
})

async function refresh() {
  const [start, end] = range.value.map(date => date.getTime())
  
  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    dailyStatusMap.value = new Map()
    momentList.value = []
    // 等待一帧让 UI 更新
    await nextTick()
  }
  
  // 先获取 Obsidian 程序颜色，确保在数据加载前颜色已就绪
  const color = await getObsidianProgramColor()
  if (color) {
    obsidianColor.value = color
  }
  ;[dailyStatusMap.value, momentList.value] = await Promise.all([getDailyStatusMap(start, end), getObsidianData(start, end)])
}

async function getDailyStatusMap(start: number, end: number) {
  return new Map(Object.entries(await invoke<Record<string, DailyStatus>>('get_active_status_calendar_map', {
    start,
    end,
  })))
}

async function getObsidianData(start: number, end: number) {
  await until(isExtensionReady).toBe(true)
  try {
    const notes = await getObsidianNoteList(start, end)
    return notes
  } catch (e) {
    console.error('[ActiveStatusCalendar] Failed to load Obsidian notes:', e)
    return []
  }
}

function handleClick(params) {
  const [dateText] = params.value
  selectedDateVModel.value = new Date(dateText)
}

// 监听 props.data 变化和页面刷新 key（与其他热力图保持一致）
watch(() => props.data, refresh, {
  deep: true,
  immediate: true,
})

watch(() => refreshKey.value, () => {
  refresh()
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
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center gap-3 h-7">
      <span class="text-sm font-bold shrink-0">{{ data?.widget?.title || $t('widget.activeStatusCalendar.defaultTitle') }}</span>
      <div class="flex items-center gap-2 text-xs opacity-70" style="font-size: 11px;">
        <span>{{ summaryStats.activeDays }}{{ $t('widget.activeStatusCalendar.days') }}</span>
        <span>{{ $t('widget.activeStatusCalendar.total') }}{{ formatHHmmss(summaryStats.total) }}</span>
        <span>{{ $t('widget.activeStatusCalendar.avg') }}{{ formatHHmmss(summaryStats.avgPerDay) }}/{{ $t('widget.activeStatusCalendar.day') }}</span>
      </div>
    </div>
    <vue-echarts ref="chartRef" class="w-full h-full" :option="option" autoresize :theme="theme" @click="handleClick" />
  </div>
</template>
