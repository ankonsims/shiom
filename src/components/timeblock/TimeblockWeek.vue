<script lang="ts">
// 模块级别变量，在组件实例之外保存滚动位置
let moduleScrollTop = 0
</script>

<script setup lang="ts">
import { addDays, getHours, getMinutes, isSameDay, isThisYear, isToday, subDays } from 'date-fns'

import type { TimeblockEventNode, TimeblockNode, TitleWithDuration } from './types'
import { Pool } from './node'
import type { SelectActivity } from '@/modules/database'

// 带缓存标题的时间块类型
interface TimeblockEventNodeWithCache extends TimeblockEventNode {
  cachedTitles?: TitleWithDuration[]
}

const props = defineProps<{
  date: Date
  list: Array<TimeblockNode>
  activityList?: Array<SelectActivity>
  scale?: number // 比例尺，默认 1.5
}>()

const { date: dateVModel } = useVModels(props)
const { locale } = useI18n()
const { formatHHmmss, format } = useDateFns()
const router = useRouter()

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const timeline = new Array(24).fill(0).map((_, i) => i)
const CELL_HEIGHT = 60
// 比例尺：每分钟对应的像素高度
const ratio = computed(() => props.scale ?? 1.5)

const calendar = ref<HTMLElement | null>(null)

const [switchDateVisible, toggleSwitchDateVisible] = useToggle()

const { y } = useScroll(calendar)

const weekdaysDate = computed(() => new Array(7).fill(0).map((_, i) => subDays(dateVModel.value, 6 - i)))
const weekdays = computed(() => weekdaysDate.value.map(i => i.getDay()))
const weekdaysName = computed(() => weekdays.value.map(i => dayFullMap[locale.value][i]))

// 优化：预先计算所有数据和标题，按日期-小时分组
const blocksByDateHour = computed(() => {
  const pool = new Pool()
  for (const node of props.list)
    pool.add(node)

  const eventNodeList = pool.calcLayout()
  
  // 处理同一列中同程序块的 canvasEnd 重叠问题：自动合并
  const mergedList = mergeOverlappingBlocks(eventNodeList)
  
  // 应用最大并行数量限制
  const maxParallel = config.value.timeblockMaxParallel || 0
  const limitedList = maxParallel > 0
    ? mergedList.map(item => ({
        ...item,
        parallelCount: Math.min(item.parallelCount, maxParallel),
      })).filter(item => item.parallelLine <= maxParallel)
    : mergedList

  // 预先计算每个块的标题并缓存
  const blocksWithTitles: TimeblockEventNodeWithCache[] = limitedList.map(block => ({
    ...block,
    cachedTitles: computeBlockTitles(block),
  }))

  // 按 "日期-小时" 分组，避免运行时计算
  const map = new Map<string, TimeblockEventNodeWithCache[]>()
  for (const block of blocksWithTitles) {
    for (const date of weekdaysDate.value) {
      if (isSameDay(block.start, date)) {
        const hour = getHours(block.start)
        const key = `${date.getDate()}-${hour}`
        if (!map.has(key)) {
          map.set(key, [])
        }
        map.get(key)!.push(block)
      }
    }
  }
  return map
})

// 获取指定日期和小时的时间块（直接从预计算的 Map 中获取）
function getBlockList(date: Date, hour: number): TimeblockEventNodeWithCache[] {
  const key = `${date.getDate()}-${hour}`
  return blocksByDateHour.value.get(key) || []
}

// 合并同一列中 canvasEnd 重叠的同程序块
function mergeOverlappingBlocks(list: TimeblockEventNode[]): TimeblockEventNode[] {
  // 按 parallelLine（列）和 compressGroupId（程序）分组
  const groupKey = (item: TimeblockEventNode) => `${item.parallelLine}-${(item as any).compressGroupId || ''}`
  const groupMap = new Map<string, TimeblockEventNode[]>()
  
  for (const item of list) {
    const key = groupKey(item)
    if (!groupMap.has(key)) {
      groupMap.set(key, [])
    }
    groupMap.get(key)!.push(item)
  }

  const result: TimeblockEventNode[] = []
  
  for (const [_, groupItems] of groupMap) {
    // 按开始时间排序
    const sorted = [...groupItems].sort((a, b) => a.start - b.start)
    
    let i = 0
    while (i < sorted.length) {
      let current = { ...sorted[i] }
      
      // 尝试合并后续重叠的块
      while (i + 1 < sorted.length) {
        const next = sorted[i + 1]
        // 如果当前块的 canvasEnd 与下一个块重叠，合并它们
        if (current.canvasEnd >= next.start) {
          current = {
            ...current,
            end: Math.max(current.end, next.end),
            canvasEnd: Math.max(current.canvasEnd, next.canvasEnd),
          }
          i++
        } else {
          break
        }
      }
      
      result.push(current)
      i++
    }
  }
  
  return result
}

// 预先计算时间块的标题（在 computed 中调用，结果会被缓存）
function computeBlockTitles(block: TimeblockEventNode): TitleWithDuration[] {
  if (!props.activityList || !block.programId || !block.showTitle) return []
  
  // 按标题聚合时长
  const titleDurationMap = new Map<string, number>()
  
  for (const activity of props.activityList) {
    if (activity.programId !== block.programId) continue
    // 时间重叠判断
    if (activity.start >= block.end || activity.end <= block.start) continue
    
    const title = (activity as any).title as string
    if (title) {
      const overlapStart = Math.max(activity.start, block.start)
      const overlapEnd = Math.min(activity.end, block.end)
      const duration = overlapEnd - overlapStart
      if (duration > 0) {
        titleDurationMap.set(title, (titleDurationMap.get(title) || 0) + duration)
      }
    }
  }
  
  return [...titleDurationMap.entries()]
    .map(([title, duration]) => ({ title, duration }))
    .sort((a, b) => b.duration - a.duration)
}

function calcMinutes(num: number) {
  return ~~(num / 1000 / 60)
}

function moveDate(offset: number) {
  dateVModel.value = addDays(dateVModel.value, offset)
}

// 点击时间块跳转到时间线
function handleBlockClick(block: TimeblockEventNode) {
  // 如果有 programId，跳转到时间线并过滤该程序
  if (block.programId) {
    const date = format(block.start, 'yyyy-MM-dd')
    router.push({
      path: '/timeline',
      query: {
        date,
        category: 'monitor',
        id: String(block.programId),
      },
    })
  }
}

function scrollToCurrentTime(smooth = false) {
  const hour = getHours(Date.now())
  const offset = 16
  const top = CELL_HEIGHT * ratio.value * hour - offset
  if (top) {
    calendar.value?.scrollTo({
      top,
      behavior: smooth ? 'smooth' : 'auto',
    })
  }
}

// 获取当前滚动位置（使用 useScroll 的 y 值，更可靠）
function getScrollTop(): number {
  return y.value || calendar.value?.scrollTop || 0
}

// 设置滚动位置
function setScrollTop(top: number, smooth = false) {
  if (calendar.value) {
    calendar.value.scrollTo({
      top,
      behavior: smooth ? 'smooth' : 'auto',
    })
  }
}

defineExpose({
  scrollToCurrentTime,
  getScrollTop,
  setScrollTop,
})

// 实时保存滚动位置（使用 useScroll 的 y 值）
watch(y, (newY) => {
  if (newY > 0) {
    moduleScrollTop = newY
  }
})

onMounted(() => {
  scrollToCurrentTime()
})

// keep-alive 激活时恢复滚动位置
onActivated(() => {
  const savedPosition = moduleScrollTop
  
  if (savedPosition > 0) {
    // 立即设置滚动位置（无动画）
    if (calendar.value) {
      calendar.value.scrollTop = savedPosition
    }
    
    // 监听一次 list 变化，在数据更新后再次恢复并平滑滚动
    const stopWatch = watch(() => props.list, () => {
      nextTick(() => {
        if (calendar.value) {
          calendar.value.scrollTop = savedPosition
        }
        setTimeout(() => {
          scrollToCurrentTime(true)
        }, 100)
        stopWatch() // 只执行一次
      })
    }, { deep: false })
    
    // 超时保护：如果 list 没有变化，也要滚动
    setTimeout(() => {
      stopWatch()
      scrollToCurrentTime(true)
    }, 1000)
  } else {
    setTimeout(() => scrollToCurrentTime(true), 100)
  }
})
</script>

<template>
  <div ref="calendar" h-full overflow-y-auto>
    <div sticky top-0 uno-card :class="y > 0 ? 'z-2 shadow-lg' : ''">
      <div flex items-center py-1>
        <div text-6 font-bold>
          {{ format(dateVModel, isThisYear(dateVModel) ? 'MMMM' : 'yyyy/MM') }}
        </div>
        <div flex-1 />
        <div flex items-center space-x-2 mr-1>
          <v-btn icon size="x-small" @click="moveDate(-7)">
            <div i-mdi:chevron-left text-5 />
          </v-btn>
          <v-btn color="primary" @click="() => toggleSwitchDateVisible()">
            {{ isToday(dateVModel) ? $t('timeblock.today') : format(dateVModel, 'do') }}
          </v-btn>
          <v-btn icon size="x-small" @click="moveDate(7)">
            <div i-mdi:chevron-right text-5 />
          </v-btn>
        </div>
      </div>
      <div flex class="[&>*]:flex-1">
        <div />
        <div
          v-for="name, index in weekdaysName" :key="name" flex justify-center items-center space-x-2 flex-grow-2
          h-12
        >
          <div>{{ weekdaysDate[index].getDate() }}</div>
          <div>{{ name }}</div>
        </div>
      </div>
    </div>
    <div>
      <div v-for="hour in timeline" :key="hour" flex class="[&>*]:flex-1">
        <div text-center relative>
          <div absolute class="top-[-12px]">
            {{ `${complement(hour)}:00` }}
          </div>
        </div>
        <div
          v-for="currentDate in weekdaysDate" :key="currentDate.getDate()" flex-grow-2 class="border-[#d6dee1]"
          border-r border-t relative :style="{
            height: `${CELL_HEIGHT * ratio}px`,
          }"
        >
          <div
            v-for="block in getBlockList(currentDate, hour)"
            :key="block.start" absolute z-1 overflow-hidden :style="{
              width: `${100 / block.parallelCount}%`,
              height: `${calcMinutes(block.canvasEnd - block.start) * ratio}px`,
              top: `${getMinutes(block.start) * ratio}px`,
              left: `${(block.parallelLine - 1) / block.parallelCount * 100}%`,
              borderRadius: '3px',
              cursor: block.programId ? 'pointer' : 'default',
            }"
            @click="handleBlockClick(block)"
          >
            <div
              class="w-[3px]" absolute left-0 top-0 bottom-0 z-0 :style="{
                backgroundColor: block.color,
              }"
            />
            <div
              class="w-[calc(100%-3px)]" absolute right-0 top-0 bottom-0 z-0 :style="{
                backgroundColor: block.color,
                opacity: 0.2,
              }"
            />
            <div
              h-full relative z-1 class="text-[10px] leading-[12px] p-[1px] pt-[2px] ml-[3px]" :style="{
                color: block.color,
              }"
            >
              <div :class="block.parallelCount == 1 ? 'flex' : ''">
                <div :class="block.parallelCount == 1 ? 'max-w-[70%]' : 'max-w-full'" truncate font-bold>
                  {{ block.name }}
                </div>
                <div flex-1 />
                <div v-if="block.parallelCount == 1 || calcMinutes(block.end - block.start) > ratio * 12">
                  {{ format(block.start, 'HH:mm') }}
                </div>
              </div>
            </div>
            <v-tooltip activator="parent" :max-width="300">
              <div flex>
                <div>
                  {{ block.name }}
                </div>
                <div w-10 />
                <div>{{ format(block.start, 'HH:mm') }}</div>
              </div>
              <div>
                {{ formatHHmmss(block.end - block.start) }}
              </div>
              <template v-if="block.showTitle && block.cachedTitles?.length">
                <div class="border-t border-gray-400 mt-1 pt-1">
                  <div v-for="item in block.cachedTitles.slice(0, 5)" :key="item.title" class="text-xs flex items-center">
                    <span class="truncate flex-1 mr-2">• {{ item.title }}</span>
                    <span class="text-gray-400 shrink-0">{{ formatHHmmss(item.duration) }}</span>
                  </div>
                  <div v-if="block.cachedTitles.length > 5" class="text-xs text-gray-400">
                    +{{ block.cachedTitles.length - 5 }} {{ $t('timeblock.more', '更多') }}...
                  </div>
                </div>
              </template>
            </v-tooltip>
          </div>
        </div>
      </div>
    </div>
  </div>
  <advanced-dialog v-model:visible="switchDateVisible" class="w-[500px]!">
    <v-confirm-edit
      v-model="dateVModel" @save="() => toggleSwitchDateVisible()"
      @cancel="() => toggleSwitchDateVisible()"
    >
      <template #default="{ model: proxyModel, actions }">
        <v-date-picker v-model="proxyModel.value" color="primary" class="w-full!">
          <template #actions>
            <component :is="actions" />
          </template>
        </v-date-picker>
      </template>
    </v-confirm-edit>
  </advanced-dialog>
</template>
