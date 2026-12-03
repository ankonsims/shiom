<script setup lang="ts">
import { startOfDay, subDays, addDays, isSameDay } from 'date-fns'
import type { EChartsOption } from 'echarts'

import { db } from '@/modules/database'
import type { SelectActivity, SelectNote } from '@/modules/database'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

const props = defineProps<{
  selectedDate: Date
  dateRefreshKey: number
}>()

const { selectedDate: selectedDateVModel, dateRefreshKey: dateRefreshKeyVModel } = useVModels(props)

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const router = useRouter()
const { theme, getTooltipPosition, fontFamily } = useEcharts()
const { formatHHmmss, formatYYYYmmdd } = useDateFns()
const { t } = useI18n()

const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])
const hasError = ref(false)
const datePickerVisible = ref(false)

// 日期导航函数
function prevDay() {
  selectedDateVModel.value = subDays(selectedDateVModel.value, 1)
}

function nextDay() {
  selectedDateVModel.value = addDays(selectedDateVModel.value, 1)
}

async function goToday() {
  const today = new Date()
  const wasToday = isSameDay(selectedDateVModel.value, today)
  // 总是设置为今天
  selectedDateVModel.value = today
  // 如果之前已经是今天，watch 不会触发，需要手动刷新
  if (wasToday) {
    await init()
    // 递增 dateRefreshKey 通知其他共享 selectedDate 的组件刷新（仅柱状图和饼图）
    dateRefreshKeyVModel.value++
  }
}

// 总时间统计
const totalTime = computed(() => {
  return [...noteList.value.map(i => i.end - i.start), ...activityList.value.map(i => i.end - i.start)].reduce((acc, cur) => acc += cur, 0)
})

const list = computed(() => {
  const total = totalTime.value

  const map = new Map<string, {
    name: string
    color: string
    value: number
    ratio: number
    programId?: number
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
      programId: activity.program.id,
    })
    data.value += activity.end - activity.start
    data.ratio = data.value / total
    map.set(key, data)
  }

  return [...map.values()].sort((a, b) => b.value - a.value)
})

// 按程序分组的窗口标题统计
const programTitlesMap = computed(() => {
  const map = new Map<number, Array<{ title: string; total: number; color: string }>>()
  const minDurationMs = (config.value.minActivityDuration ?? 5) * 1000
  
  for (const activity of activityList.value) {
    const programId = activity.program.id
    if (!map.has(programId)) {
      map.set(programId, [])
    }
    const titles = map.get(programId)!
    const duration = activity.end - activity.start
    const title = activity.title || activity.program.name
    
    const existing = titles.find(t => t.title === title)
    if (existing) {
      existing.total += duration
    } else {
      titles.push({
        title,
        total: duration,
        color: activity.program.color,
      })
    }
  }
  
  // 排序并过滤
  for (const [programId, titles] of map) {
    map.set(programId, titles
      .filter(t => t.total >= minDurationMs)
      .sort((a, b) => b.total - a.total))
  }
  
  return map
})

async function init() {
  hasError.value = false
  
  // reset 模式：先清空数据，让数据"长出来"
  if (refreshMode.value === 'reset') {
    noteList.value = []
    activityList.value = []
    await nextTick()
  }
  
  try {
    // 确保 selectedDate 有效
    if (!selectedDateVModel.value) {
      noteList.value = []
      activityList.value = []
      return
    }
    const dayStart = startOfDay(selectedDateVModel.value).getTime()
    const dayEnd = dayStart + 24 * 60 * 60 * 1000
    ;[noteList.value, activityList.value] = await Promise.all([
      db.note.select({
        start: dayStart,
        end: dayEnd,
      }),
      db.activity.select({
        start: dayStart,
        end: dayEnd,
      }),
    ])
  } catch (e) {
    console.error('[TodayActivityPie] init error:', e)
    hasError.value = true
    noteList.value = []
    activityList.value = []
  }
}

const buildMarker = (color: string) => `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${color};" class="shrink-0"></span>`

const option = computed<EChartsOption>(() => {
  // 错误状态
  if (hasError.value) {
    return {
      title: {
        text: '加载失败',
        left: 'center',
        top: 'center',
        textStyle: {
          color: '#f44336',
          fontSize: 14,
        },
      },
    }
  }
  // 如果没有数据，返回空配置
  if (list.value.length === 0) {
    return {
      title: {
        text: '暂无数据',
        left: 'center',
        top: 'center',
        textStyle: {
          color: '#999',
          fontSize: 14,
        },
      },
    }
  }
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
      extraCssText: 'max-width:350px; background-color: rgba(255, 255, 255, 0.6); backdrop-filter: blur(8px);',
      formatter(params: any) {
        const { value, name, data } = params
        const [time, ratio] = value
        const programId = data?.programId
        
        const MAX_ITEMS = 8
        const moreText = config.value.locale === 'zh-CN' ? '更多...' : 'more...'
        
        // 标题行：软件名称和时间
        let result = `<div style="margin-bottom: 6px;">
          <span style="font-size:14px;font-weight:600;">${name}</span>
          <span style="float:right;margin-left:20px;font-size:14px;color:#666;font-weight:900">${formatHHmmss(time)}</span>
          <span style="float:right;color:#888;">(${(ratio * 100).toFixed(1)}%)</span>
        </div>`
        
        // 如果是程序，显示窗口标题详情
        if (programId) {
          const titles = programTitlesMap.value.get(programId) || []
          if (titles.length > 0) {
            const displayItems = titles.slice(0, MAX_ITEMS)
            const remainingCount = titles.length - MAX_ITEMS
            
            const detailTemplate = displayItems.map(({ title, total, color: itemColor }) => {
              return `<div style="display: flex; align-items: center;">${buildMarker(itemColor)}<span style="margin-left: 6px;" class="text-ellipsis overflow-hidden">${title}</span><div style="min-width: 40px; flex-grow: 1;"></div><span>${formatHHmmss(total)}</span></div>`
            }).join('')
            
            result += `<div style="border-top: 1px solid #eee; padding-top: 4px;">${detailTemplate}</div>`
            if (remainingCount > 0) {
              result += `<div style="color:#888;font-size:11px;margin-top:4px;">+${remainingCount} ${moreText}</div>`
            }
          }
        }
        
        return result
      },
    },
    series: [
      {
        type: 'pie',
        itemStyle: {
          borderRadius: 4,
        },
        radius: ['30%', '65%'],
        center: ['50%', '45%'],
        avoidLabelOverlap: false,
        label: {
          show: false,
          position: 'center',
        },
        emphasis: {
          itemStyle: {
            shadowBlur: 10,
            shadowColor: 'rgba(0, 0, 0, 0.3)',
          },
        },
        cursor: 'pointer',
        data: list.value.map(({ name, color, value, ratio, programId }) => ({
          name,
          value: [value, ratio],
          programId,
          itemStyle: {
            color,
          },
        })),
      },
    ],
  }
})

// 处理饼图点击事件，跳转到时间线页面
function handleChartClick(params: any) {
  if (params.componentType === 'series' && params.seriesType === 'pie') {
    const programId = params.data?.programId
    // 如果没有 programId（可能是 plan），不跳转
    if (!programId) return
    
    // 使用 startOfDay 确保日期正确
    const dateObj = startOfDay(selectedDateVModel.value)
    const year = dateObj.getFullYear()
    const month = String(dateObj.getMonth() + 1).padStart(2, '0')
    const day = String(dateObj.getDate()).padStart(2, '0')
    const dateStr = `${year}-${month}-${day}`
    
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

watch(() => selectedDateVModel.value, init, { immediate: true })

// 监听全局页面刷新 key
watch(() => refreshKey.value, () => {
  init()
})

// 监听日期组件专用刷新 key（仅柱状图和饼图之间同步）
watch(dateRefreshKeyVModel, () => {
  init()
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
      <!-- 总时间统计 -->
      <div v-if="totalTime > 0" class="flex items-center gap-1 text-xs opacity-70 whitespace-nowrap ml-1" style="font-size: 11px;">
        <span>{{ $t('widget.activeStatusCalendar.total') }}{{ formatHHmmss(totalTime) }}</span>
      </div>
    </div>
    <vue-echarts class="w-full h-full" :option="option" autoresize :theme="theme" @click="handleChartClick" />
  </div>
</template>
