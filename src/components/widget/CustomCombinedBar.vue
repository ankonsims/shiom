<script setup lang="ts">
import { isSameDay, isSameYear, subDays, addDays } from 'date-fns'

import { type SelectActivity, type SelectOverview, type SelectProgram, db } from '@/modules/database'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

const props = defineProps<{
  data: SelectOverview['data']
}>()

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { format, formatHHmmss } = useDateFns()
const { theme, getTooltipPosition, fontFamily } = useEcharts()

const activityList = ref<Array<SelectActivity>>([])
// 所有历史活动数据（用于统计总时长）
const allActivityList = ref<Array<SelectActivity>>([])
// 预加载的程序列表，用于保持 series 结构稳定
const programList = ref<Array<SelectProgram>>([])
const chartRef = ref()
let currentSeriesName = ''

const day = 30
// 页面偏移量（0 表示当前页，1 表示前一页，-1 表示后一页）
const pageOffset = ref(0)

// 根据页面偏移量计算时间范围
const range = computed(() => {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const endDate = subDays(today, pageOffset.value * day)
  const startDate = subDays(endDate, day - 1)
  return [startDate, addDays(endDate, 1)] as [Date, Date]
})

const title = computed(() => props.data.widget?.title as string)
const vertical = computed(() => props.data.fields?.vertical || false)
// 选择的前缀列表（浏览器网站）
const customPrefixes = computed(() => (props.data.fields?.customPrefixes as string[]) || [])

// 总时长统计（使用所有历史数据）
const totalTime = computed(() => {
  return allActivityList.value.reduce((acc, cur) => acc + (cur.end - cur.start), 0)
})

// 今日时长统计
const todayTime = computed(() => {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayStart = today.getTime()
  const todayEnd = todayStart + 24 * 60 * 60 * 1000
  
  return allActivityList.value
    .filter(a => a.start >= todayStart && a.start < todayEnd)
    .reduce((acc, cur) => acc + (cur.end - cur.start), 0)
})

// 是否可以翻到下一页（更早的数据）
const canGoNext = computed(() => {
  // 检查是否有更早的数据
  if (allActivityList.value.length === 0) return false
  const earliestActivity = Math.min(...allActivityList.value.map(a => a.start))
  const [rangeStart] = range.value
  return earliestActivity < rangeStart.getTime()
})

// 是否可以翻到上一页（更新的数据）
const canGoPrev = computed(() => pageOffset.value > 0)

// 翻页函数
function goNextPage() {
  if (canGoNext.value) {
    pageOffset.value++
  }
}

function goPrevPage() {
  if (canGoPrev.value) {
    pageOffset.value--
  }
}

// 从 query 中获取配置的程序ID和标题列表
const configuredProgramIds = computed(() => {
  const where = props.data.query?.where as any
  return where?.programIdList || []
})

// 从 fields 中获取配置的标题列表（解析 customTitles）
const configuredTitlePairs = computed(() => {
  // 优先从 fields.customTitles 解析
  const customTitles = props.data.fields?.customTitles as string[] | undefined
  if (customTitles && customTitles.length > 0) {
    return customTitles.map(t => {
      const parts = t.split(':')
      return { programId: parseInt(parts[0]), title: parts.slice(1).join(':') }
    })
  }
  // 兼容旧数据：从 query.where.titlePairs 读取
  const where = props.data.query?.where as any
  return where?.titlePairs || []
})

/**
 * 从标题中提取 [] 前缀
 * 例如: "[B站]视频标题" -> "B站"
 *       "shion-dev" -> null (无前缀时返回 null)
 */
function extractPrefix(title: string): string | null {
  const match = title.match(/^\[([^\]]+)\]/)
  return match ? match[1] : null
}

/**
 * 获取选中前缀的颜色和程序名（从活动中获取）
 */
function getPrefixInfo(prefix: string, activities: SelectActivity[], programs: SelectProgram[]): { color: string; programName: string } {
  for (const activity of activities) {
    const activityTitle = activity.title || ''
    const activityPrefix = extractPrefix(activityTitle)
    if (activityPrefix === prefix) {
      const program = programs.find(p => p.id === activity.program?.id)
      return { 
        color: program?.color || '#999',
        programName: program?.name || ''
      }
    }
  }
  return { color: '#999', programName: '' }
}

async function init() {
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
  
  // 同时加载程序列表和活动数据，确保数据同步更新
  const [programs, activities] = await Promise.all([
    db.program.select(),
    db.activity.select(condition),
  ])
  
  programList.value = programs
  activityList.value = activities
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

// 缓存 xAxisData，避免每次计算都生成新的时间戳导致 ECharts 认为是全新数据
const xAxisData = computed(() => {
  const [start, end] = range.value
  const x: number[] = []
  let current = new Date(start)
  while (current < end) {
    x.push(current.getTime())
    current = addDays(current, 1)
  }
  return vertical.value ? x.reverse() : x
})

const option = computed(() => {
  // 如果程序列表还没加载，返回空配置，避免 series 从空到有的动画
  if (programList.value.length === 0) {
    return {}
  }
  
  const transformactivityList = splitByDay(activityList.value, range.value)

  // 判断配置情况
  const hasTitlePairs = configuredTitlePairs.value.length > 0
  const hasPrefixes = customPrefixes.value.length > 0
  
  // 获取有配置窗口标题的程序 ID 列表
  const programsWithTitles = new Set(configuredTitlePairs.value.map((p: { programId: number }) => p.programId))
  
  // 获取选择了前缀的浏览器程序 ID（从活动数据中推断）
  const programsWithPrefixes = new Set<number>()
  if (hasPrefixes) {
    for (const activity of activityList.value) {
      const activityTitle = activity.title || ''
      const activityPrefix = extractPrefix(activityTitle)
      if (activityPrefix && customPrefixes.value.includes(activityPrefix)) {
        programsWithPrefixes.add(activity.program?.id)
      }
    }
  }
  
  // 获取没有任何配置（窗口标题或前缀）的程序 ID 列表
  const programsWithoutConfig = configuredProgramIds.value.filter((id: number) => 
    !programsWithTitles.has(id) && !programsWithPrefixes.has(id)
  )
  
  let seriesData: Array<any> = []
  
  // 如果选择了窗口标题或前缀
  if (hasTitlePairs || hasPrefixes) {
    // 1. 添加没有任何配置的程序的 series（显示总时长）
    for (const programId of programsWithoutConfig) {
      const program = programList.value.find(p => p.id === programId)
      if (!program) continue
      
      seriesData.push({
        name: program.name,
        type: 'bar',
        stack: 'window',
        data: xAxisData.value.map(day => calcTotalTime(
          transformactivityList.filter(i => 
            i.program.id === programId && 
            isSameDay(new Date(day), i.start)
          )
        )),
        itemStyle: {
          color: program.color,
          borderRadius: [3, 3, 0, 0],
        },
        clip: true,
        emphasis: {
          focus: 'series',
        },
      })
    }
    
    // 2. 添加窗口标题的 series（如果有配置）
    if (hasTitlePairs) {
      configuredTitlePairs.value.forEach((pair: { programId: number; title: string }) => {
        const program = programList.value.find(p => p.id === pair.programId)
        const color = program?.color || '#999'
        const displayName = `${program?.name || ''} - ${pair.title}`
        
        seriesData.push({
          name: displayName,
          type: 'bar',
          stack: 'window',
          data: xAxisData.value.map(day => calcTotalTime(
            transformactivityList.filter(i => 
              i.program.id === pair.programId &&
              (i.title || i.program.name) === pair.title && 
              isSameDay(new Date(day), i.start)
            )
          )),
          itemStyle: {
            color,
            borderRadius: [3, 3, 0, 0],
          },
          clip: true,
          emphasis: {
            focus: 'series',
          },
        })
      })
    }
    
    // 3. 添加前缀的 series（如果有配置）
    if (hasPrefixes) {
      customPrefixes.value.forEach(prefix => {
        const { color, programName } = getPrefixInfo(prefix, activityList.value, programList.value)
        // 显示格式：浏览器名 - [前缀]
        const displayName = programName ? `${programName} - [${prefix}]` : `[${prefix}]`
        
        seriesData.push({
          name: displayName,
          type: 'bar',
          stack: 'window',
          data: xAxisData.value.map(day => calcTotalTime(
            transformactivityList.filter(i => {
              const activityTitle = i.title || ''
              const activityPrefix = extractPrefix(activityTitle)
              if (activityPrefix !== prefix) return false
              if (!isSameDay(new Date(day), i.start)) return false
              
              // 排除已经被窗口标题匹配的活动（避免重复计算）
              if (hasTitlePairs) {
                const matchesTitlePair = configuredTitlePairs.value.some((pair: { programId: number; title: string }) => 
                  i.program.id === pair.programId && activityTitle === pair.title
                )
                if (matchesTitlePair) return false
              }
              
              return true
            })
          )),
          itemStyle: {
            color,
            borderRadius: [3, 3, 0, 0],
          },
          clip: true,
          emphasis: {
            focus: 'series',
          },
        })
      })
    }
  } else {
    // 如果既没有窗口标题也没有前缀，按程序分组显示总时长
    const filteredPrograms = programList.value.filter(p => configuredProgramIds.value.includes(p.id))
    
    seriesData = filteredPrograms.map(({ id, name, color }) => {
      return {
        name,
        type: 'bar',
        stack: 'window',
        data: xAxisData.value.map(day => calcTotalTime(
          transformactivityList.filter(i => 
            i.program.id === id && 
            isSameDay(new Date(day), i.start)
          )
        )),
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
  }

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
        
        // 获取有配置窗口标题的程序 ID 列表
        const programsWithTitlesSet = new Set(configuredTitlePairs.value.map((p: { programId: number }) => p.programId))
        
        // 获取选择了前缀的浏览器程序 ID
        const programsWithPrefixesSet = new Set<number>()
        if (customPrefixes.value.length > 0) {
          for (const activity of activityList.value) {
            const activityTitle = activity.title || ''
            const activityPrefix = extractPrefix(activityTitle)
            if (activityPrefix && customPrefixes.value.includes(activityPrefix)) {
              programsWithPrefixesSet.add(activity.program?.id)
            }
          }
        }
        
        // 按软件分组显示
        const programGroups = new Map<string, { 
          color: string
          total: number
          programId: number | null
          children: Array<{ name: string; value: number }>
        }>()
        
        const sortedParams = params.filter(({ value }) => value != 0).sort((a, b) => b.value - a.value)
        
        for (const { marker, seriesName, value } of sortedParams) {
          // 解析 seriesName，格式可能是 "程序名 - 标题" 或 "程序名 - [前缀]" 或 "程序名"
          const separatorIndex = seriesName.indexOf(' - ')
          let programName = seriesName
          let childName = ''
          
          if (separatorIndex > 0) {
            programName = seriesName.substring(0, separatorIndex)
            childName = seriesName.substring(separatorIndex + 3)
          }
          
          if (!programGroups.has(programName)) {
            // 从 marker 中提取颜色
            const colorMatch = marker.match(/background-color:([^;]+)/)
            const color = colorMatch ? colorMatch[1] : '#999'
            // 查找程序 ID
            const program = programList.value.find(p => p.name === programName)
            programGroups.set(programName, { color, total: 0, programId: program?.id || null, children: [] })
          }
          
          const group = programGroups.get(programName)!
          group.total += value
          
          if (childName) {
            group.children.push({ name: childName, value })
          }
        }
        
        // 对于没有任何配置（窗口标题或前缀）的程序，从原始活动数据中计算子标题
        for (const [programName, group] of programGroups) {
          const hasNoConfig = group.programId && 
            !programsWithTitlesSet.has(group.programId) && 
            !programsWithPrefixesSet.has(group.programId) &&
            group.children.length === 0
          
          if (hasNoConfig) {
            // 这个程序没有任何配置，需要从活动数据中计算子标题
            const dayActivities = activityList.value.filter(a => 
              a.program?.id === group.programId && 
              isSameDay(date, a.start)
            )
            
            // 按标题分组计算时长
            const titleMap = new Map<string, number>()
            for (const activity of dayActivities) {
              const actTitle = activity.title || ''
              // 跳过标题和软件名相同的情况（如 QQ）
              if (!actTitle || actTitle === programName) continue
              const duration = activity.end - activity.start
              titleMap.set(actTitle, (titleMap.get(actTitle) || 0) + duration)
            }
            
            // 转换为子标题数组并排序
            const children = [...titleMap.entries()]
              .map(([name, value]) => ({ name, value }))
              .sort((a, b) => b.value - a.value)
            
            group.children = children
          }
        }
        
        // 生成分层 HTML
        const MAX_CHILDREN = 3
        let content = ''
        const sortedGroups = [...programGroups.entries()].sort((a, b) => b[1].total - a[1].total)
        
        for (const [programName, group] of sortedGroups) {
          const isHighlighted = currentSeriesName.length == 0 || currentSeriesName.includes(programName)
          const opacity = isHighlighted ? '1' : '0.3'
          const fontWeight = isHighlighted ? '600' : '400'
          
          const marker = `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${group.color};" class="shrink-0"></span>`
          
          content += `<div style="opacity:${opacity}; margin-top: 4px;">
            <div class="flex items-center">
              <div class="shrink-0">${marker}</div>
              <span style="font-size:14px;color:#666;font-weight:${fontWeight};margin-left:6px" class="text-ellipsis overflow-hidden">${programName}</span>
              <div style="min-width: 40px; flex-grow: 1;"></div>
              <span style="font-weight:${fontWeight};">${formatHHmmss(group.total)}</span>
            </div>`
          
          // 子标题
          if (group.children.length > 0) {
            const displayChildren = group.children.slice(0, MAX_CHILDREN)
            const remainingChildren = group.children.length - MAX_CHILDREN
            
            for (const child of displayChildren) {
              content += `<div style="display: flex; align-items: center; margin-left: 16px; font-size: 11px; color: #888;">
                <span style="margin-right: 4px;">•</span>
                <span class="text-ellipsis overflow-hidden" style="flex: 1;">${child.name}</span>
                <div style="min-width: 20px; flex-grow: 1;"></div>
                <span>${formatHHmmss(child.value)}</span>
              </div>`
            }
            
            if (remainingChildren > 0) {
              content += `<div style="margin-left: 16px; font-size: 11px; color: #888;">+${remainingChildren} 更多...</div>`
            }
          }
          
          content += '</div>'
        }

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
    series: seriesData,
  }
})

function handleMouseover(event) {
  currentSeriesName = event.seriesName || ''
}

function handleMouseout() {
  currentSeriesName = ''
}

watch(() => props.data, async () => {
  await Promise.all([init(), loadAllActivities()])
  // 数据变化后延迟触发 resize，确保容器尺寸已更新
  await nextTick()
  chartRef.value?.resize()
}, {
  deep: true,
  immediate: true,
})

// 监听页面刷新 key
watch(() => refreshKey.value, () => {
  init()
  loadAllActivities()
})

// 监听翻页
watch(pageOffset, () => {
  init()
})
</script>

<template>
  <div class="relative h-full">
    <!-- 标题和汇总统计在同一行，z-index 降低避免遮挡操作按钮 -->
    <div class="absolute top-0 left-2 right-16 z-1 flex items-center gap-2 h-7">
      <span class="text-sm font-bold truncate shrink-0">{{ title }}</span>
      <div v-if="totalTime > 0" class="flex items-center gap-1 text-xs opacity-70 whitespace-nowrap" style="font-size: 11px;">
        <span>{{ $t('widget.activeStatusCalendar.total') }}{{ formatHHmmss(totalTime) }}</span>
        <span v-if="todayTime > 0" class="ml-1">{{ $t('widget.activeStatusCalendar.today') }}{{ formatHHmmss(todayTime) }}</span>
      </div>
    </div>
    <!-- 左翻页按钮 - 查看更早的数据 -->
    <div 
      class="absolute z-10 transition-opacity"
      :class="canGoNext ? 'cursor-pointer opacity-50 hover:opacity-100' : 'opacity-20 cursor-default'"
      style="bottom: 2px; left: 8px;"
      @click="goNextPage"
    >
      <v-icon size="14">mdi-chevron-left</v-icon>
    </div>
    <!-- 右翻页按钮 - 查看更新的数据 -->
    <div 
      class="absolute z-10 transition-opacity"
      :class="canGoPrev ? 'cursor-pointer opacity-50 hover:opacity-100' : 'opacity-20 cursor-default'"
      style="bottom: 2px; right: -6px;"
      @click="goPrevPage"
    >
      <v-icon size="14">mdi-chevron-right</v-icon>
    </div>
    <vue-echarts
      ref="chartRef"
      class="w-full h-full"
      :option="option" autoresize :theme="theme" @mouseover="handleMouseover"
      @mouseout="handleMouseout"
    />
  </div>
</template>
