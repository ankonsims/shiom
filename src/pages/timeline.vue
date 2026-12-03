<script setup lang="ts">
import { addHours, endOfDay, isSameDay, startOfDay, subHours } from 'date-fns'
import type { ComponentExposed } from 'vue-component-type-helpers'

import type { SelectActivity, SelectDimensionLabel, SelectDimensionProgram, SelectHistory, SelectNote } from '@/modules/database'
import { db } from '@/modules/database'
import type { TimeLineNode } from '@/interfaces'
import type { Filter } from '@/components/timeline/types'

import TimelineGraph from '@/components/timeline/graph/TimelineGraph.vue'
import TimelineFilter from '@/components/timeline/TimelineFilter.vue'
import Calendar from '@/components/timeline/calendar/Calendar.vue'
import { timelineProvide } from '@/components/timeline/inject'
import type { StepCounter } from '@/utils'
import type { ObsidianNote } from '@/hooks/useObsidian'

defineOptions({
  name: 'timeline',
})

type computedTimeLineNode = TimeLineNode & { compressGroupId: string }
type TimelineGraphExposed = ComponentExposed<typeof TimelineGraph>
type TimelineFilterExposed = ComponentExposed<typeof TimelineFilter>
type CalendarExposed = ComponentExposed<typeof Calendar>

const configStore = useConfigStore()
const historyStore = useHistoryStore()

const route = useRoute()
const router = useRouter()
const { onRefresh, loading, refresh } = usePageRefresh()
const { success } = useNotify()
const { getList: getObsidianNoteList } = useObsidian()

const { config } = storeToRefs(configStore)

const { pullActiveBrowsers } = historyStore

const noteList = ref<Array<SelectNote>>([])
const activityList = ref<Array<SelectActivity>>([])
const historyList = ref<Array<SelectHistory>>([])
const momentList = ref<Array<ObsidianNote>>([])
const dimensionLabelList = ref<Array<SelectDimensionLabel>>([])
const dimensionProgramList = ref<Array<SelectDimensionProgram>>([])
// 支持从 URL 参数初始化日期
const initialDate = route.query.date ? new Date(route.query.date as string) : new Date()
const date = ref(initialDate)
const filterCategory = ref(route.query.category as Filter['category'])
const filterTargetId = ref<Filter['id']>(route.query.id ? Number(route.query.id) : undefined)
const timelineGraphRef = ref<TimelineGraphExposed>()
const timelineFilterRef = ref<TimelineFilterExposed>()
const calendarRef = ref<CalendarExposed>()

// 分段加载相关状态
const CHUNK_HOURS = 1 // 每次加载的小时数
const loadedRange = ref<{ start: number; end: number } | null>(null) // 已加载的时间范围
const isLoadingMore = ref(false) // 是否正在加载更多数据

// 分组状态：默认压缩
const getDefaultCompressed = () => {
  return true
}

const [compressed, toggleCompressed] = useToggle(getDefaultCompressed())
const [searchVisible, toggleSearchVisible] = useToggle()
const [historyVisible, toggleHistoryVisible] = useToggle(true)

timelineProvide({
  handleSuccess,
  setFilter,
  filter: computed(() => ({
    category: filterCategory.value,
    id: filterTargetId.value,
  })),
})

function setFilter(category: Filter['category'], id: Filter['id']) {
  filterCategory.value = category
  filterTargetId.value = id
  // 同步到 URL，使导航组件能检测到过滤状态
  syncFilterToUrl()
}

// 将过滤状态同步到 URL
function syncFilterToUrl() {
  const query: Record<string, string | undefined> = {}
  if (filterCategory.value) {
    query.category = filterCategory.value
  }
  if (filterTargetId.value !== undefined) {
    query.id = String(filterTargetId.value)
  }
  router.replace({ query })
}

// 监听过滤状态变化，同步到 URL
watch([filterCategory, filterTargetId], async (newVal, oldVal) => {
  syncFilterToUrl()
  
  // 如果是从有筛选变为无筛选（清除筛选），滚动到当前时间
  const [newCategory] = newVal
  const [oldCategory] = oldVal
  if (oldCategory && !newCategory) {
    await nextTick()
    await until(loading).toBe(false)
    await nextTick()
    // 滚动日历和时间线到当前时间
    calendarRef.value?.scrollTo(Date.now())
    if (isSameDay(date.value, new Date())) {
      timelineGraphRef.value?.scrollTo(Date.now(), 'center')
    }
  }
})

async function handleSuccess() {
  success({})
  refresh()
}

/**
 * 从标题中提取规范化的显示名称
 * 处理 Obsidian 等应用的不同标题格式：
 * - 完整路径：D:\Notes\vault\weekly\plan.md -> plan
 * - 文件名带后缀：plan.md -> plan
 * - 纯文件名：plan -> plan
 */
function normalizeTitle(title: string): string {
  if (!title) return ''
  
  // 提取路径中的文件名（处理 Windows 和 Unix 路径）
  let normalized = title
  
  // 如果包含路径分隔符，提取最后的文件名
  const lastBackslash = normalized.lastIndexOf('\\')
  const lastSlash = normalized.lastIndexOf('/')
  const lastSeparator = Math.max(lastBackslash, lastSlash)
  if (lastSeparator !== -1) {
    normalized = normalized.substring(lastSeparator + 1)
  }
  
  // 去除常见文件后缀
  normalized = normalized.replace(/\.(md|txt|doc|docx|pdf|html|htm)$/i, '')
  
  return normalized
}

/**
 * 获取 Activity 的显示标题
 * Activity 现在直接包含 title 字段
 * 如果有 title 且程序设置了显示标题：
 * - 非筛选模式或筛选多个程序时显示 "程序名 - 标题"
 * - 筛选单个程序时只显示 "标题"（不需要重复显示程序名）
 * 否则只显示程序名
 */
function getActivityTitle(activity: SelectActivity): string {
  const programName = activity.program?.name || 'Unknown'
  const rawTitle = (activity as any).title as string
  
  // 规范化标题（提取文件名，去除后缀）
  const title = normalizeTitle(rawTitle)
  
  // 检查程序是否设置了显示标题（showTitle），默认显示
  const showTitle = (activity.program as any)?.showTitle ?? 1
  
  // 如果不显示标题，或者标题为空，或者标题与程序名相同，则只显示程序名
  if (!showTitle || !title || title === programName) {
    return programName
  }
  
  // 如果正在筛选单个程序（monitor），只显示标题，不需要重复显示程序名
  if (filterCategory.value === 'monitor' && typeof filterTargetId.value === 'number') {
    return title
  }
  
  return `${programName} - ${title}`
}

/**
 * 获取 Activity 的压缩分组 ID
 * 使用 program-programId-title 作为分组 ID
 * 相同程序+相同标题的 Activity 可以被合并统计
 * 如果程序设置了不显示标题，则只按程序分组
 */
function getActivityCompressGroupId(activity: SelectActivity): string {
  const showTitle = (activity.program as any)?.showTitle ?? 1
  
  if (!showTitle) {
    // 不显示标题时，只按程序分组
    return `program-${activity.programId}`
  }
  
  const title = getActivityTitle(activity)
  return `program-${activity.programId}-${title}`
}

const list = computed(() => {
  const list = filterCategory.value
    ? [
        ...(
          filterCategory.value == 'plan'
            ? noteList.value
              .filter(i => typeof filterTargetId.value == 'number' ? i.planId == filterTargetId.value : true)
              .map<computedTimeLineNode>(i => ({
                start: i.start,
                end: i.end,
                title: i.plan.name,
                color: i.plan.color,
                compressGroupId: `plan-${i.planId}`,
                type: 'note',
                raw: i,
              }))
            : (filterCategory.value == 'label' || filterCategory.value == 'dimension')
                ? noteList.value
                  .filter(i => typeof filterTargetId.value == 'number'
                    ? filterCategory.value == 'label'
                      ? i.labelId == filterTargetId.value
                      : !!dimensionLabelList.value.find(d => d.dimensionId == filterTargetId.value && i.labelId == d.labelId)
                    : true)
                  .map<computedTimeLineNode>(i => ({
                    start: i.start,
                    end: i.end,
                    title: i.label?.name || 'Unknown',
                    color: i.label?.color || '#ccc',
                    compressGroupId: `label-${i.labelId}`,
                    type: 'note',
                    raw: i,
                  }))
                : []
        ),
        ...(
          (filterCategory.value == 'monitor' || filterCategory.value == 'dimension')
            ? [
                // Activity 现在直接包含 title 字段
                ...activityList.value
                  .filter(i => typeof filterTargetId.value == 'number'
                    ? filterCategory.value == 'monitor'
                      ? i.programId == filterTargetId.value
                      : !!dimensionProgramList.value.find(d => d.dimensionId == filterTargetId.value && i.programId == d.programId)
                    : true)
                  .map<computedTimeLineNode>(i => ({
                    start: i.start,
                    end: i.end,
                    title: getActivityTitle(i),
                    color: i.program?.color || '#ccc',
                    compressGroupId: getActivityCompressGroupId(i),
                    type: 'activity',
                    raw: i,
                  })),
              ]
            : []
        ),
        ...(filterCategory.value == 'history'
          ? historyList.value
            .filter(i => typeof filterTargetId.value == 'number' ? i.domainId == filterTargetId.value : true)
            .map<computedTimeLineNode>(i => ({
              start: i.lastVisited,
              end: i.lastVisited,
              title: `${i.title} (🌐${new URL(i.url).hostname})`,
              color: i.domain?.color || '#ccc',
              compressGroupId: `domain-${i.domainId}`,
              type: 'history',
              raw: i,
            }))
          : []
        ),
        ...(filterCategory.value == 'moment'
          ? momentList.value
            .filter(i => typeof filterTargetId.value == 'number' ? i.groupId == filterTargetId.value : true)
            .map<computedTimeLineNode>(i => {
              // 使用最近的活动时间：如果修改时间 > 创建时间，则用修改时间
              const activeTime = i.updated > i.created ? i.updated : i.created
              return {
                start: activeTime,
                end: activeTime,
                title: i.name,
                color: i.color,
                compressGroupId: `moment-${i.groupId}`,
                type: 'moment',
                raw: i,
              }
            })
          : []
        ),
      ]
    : [
        ...noteList.value.map<computedTimeLineNode>(i => ({
          start: i.start,
          end: i.end,
          title: i.label?.name || 'Unknown',
          color: i.label?.color || '#ccc',
          compressGroupId: `label-${i.labelId}`,
          type: 'note',
          raw: i,
        })),
        // Activity 现在直接包含 title 字段
        ...activityList.value.map<computedTimeLineNode>(i => ({
          start: i.start,
          end: i.end,
          title: getActivityTitle(i),
          color: i.program?.color || '#ccc',
          compressGroupId: getActivityCompressGroupId(i),
          type: 'activity',
          raw: i,
        })),
        ...(historyVisible.value
          ? historyList.value.map<computedTimeLineNode>(i => ({
            start: i.lastVisited,
            end: i.lastVisited,
            title: `${i.title} (🌐${new URL(i.url).hostname})`,
            color: i.domain?.color || '#ccc',
            compressGroupId: `domain-${i.domainId}`,
            type: 'history',
            raw: i,
          }))
          : []),
        ...momentList.value.map<computedTimeLineNode>(i => {
          // 使用最近的活动时间：如果修改时间 > 创建时间，则用修改时间
          const activeTime = i.updated > i.created ? i.updated : i.created
          return {
            start: activeTime,
            end: activeTime,
            title: i.name,
            color: i.color,
            compressGroupId: `moment-${i.groupId}`,
            type: 'moment',
            raw: i,
          }
        }),
      ]
  // i.end == i.start history两者相同
  const data = list.filter(i => i.end == i.start || i.end - i.start > calcDuration(config.value.timelineMinMinute, 'minute')).sort((a, b) => a.start - b.start)
  
  // 时间线合并：合并相同标题且间隔小于设定值的相邻块
  const mergeMinutes = config.value.timelineMergeMinutes || 0
  const mergedData = mergeMinutes > 0 ? mergeAdjacentBlocks(data, mergeMinutes) : data
  
  const compressedData = compressed.value ? compress(mergedData) : mergedData.map(i => ({
    title: i.title,
    color: i.color,
    start: i.start,
    end: i.end,
    children: [],
    type: i.type,
    raw: i.raw,
  }))
  
  return compressedData.sort((a, b) => a.start - b.start)
})

/**
 * 检查两个时间点之间是否有其他程序的活动记录
 * 用于判断是否被"打断"
 */
function hasOtherActivityBetween(startTime: number, endTime: number, currentProgramId: number | undefined): boolean {
  if (!currentProgramId) return false
  
  // 检查全局 activityList 中是否有其他程序的记录在这个时间段内
  return activityList.value.some(a => 
    a.programId !== currentProgramId &&  // 其他程序
    a.start < endTime &&                  // 活动开始时间在区间结束前
    a.end > startTime                     // 活动结束时间在区间开始后
  )
}

/**
 * 从 compressGroupId 中提取 programId
 */
function getProgramIdFromGroupId(groupId: string): number | undefined {
  const match = groupId.match(/^program-(\d+)/)
  return match ? parseInt(match[1]) : undefined
}

/**
 * 合并相同标题且间隔小于指定分钟的相邻块
 * 如果中间被其他程序打断，则不合并
 */
function mergeAdjacentBlocks(data: Array<computedTimeLineNode>, mergeMinutes: number): Array<computedTimeLineNode> {
  if (data.length === 0) return data
  
  const mergeThreshold = calcDuration(mergeMinutes, 'minute')
  const result: Array<computedTimeLineNode> = []
  
  let current = { ...data[0] }
  
  for (let i = 1; i < data.length; i++) {
    const next = data[i]
    
    // 检查是否可以合并：
    // 1. 相同的 compressGroupId（相同程序+标题组）
    // 2. 间隔小于阈值
    // 3. 中间没有被其他程序打断
    const gap = next.start - current.end
    const programId = getProgramIdFromGroupId(current.compressGroupId)
    const isInterrupted = gap > 0 && hasOtherActivityBetween(current.end, next.start, programId)
    
    const canMerge = current.compressGroupId === next.compressGroupId 
      && gap >= 0 
      && gap <= mergeThreshold
      && !isInterrupted
    
    if (canMerge) {
      // 合并：扩展当前块的结束时间
      current.end = Math.max(current.end, next.end)
    } else {
      // 不能合并：保存当前块，开始新块
      result.push(current)
      current = { ...next }
    }
  }
  
  // 添加最后一个块
  result.push(current)
  
  return result
}

async function handleRefresh(pullHistory = true) {
  const dayStart = startOfDay(date.value).getTime()
  const dayEnd = endOfDay(date.value).getTime()
  const isToday = isSameDay(date.value, new Date())
  
  let initialStart: number, initialEnd: number
  
  // 如果有筛选条件，加载全天数据（筛选后数据量较少）
  // 否则分段加载以提高性能
  if (filterCategory.value) {
    initialStart = dayStart
    initialEnd = dayEnd
  } else if (isToday) {
    // 今天：以当前时间为中心，加载前后各 CHUNK_HOURS 小时的数据
    const now = new Date()
    initialStart = Math.max(dayStart, subHours(now, CHUNK_HOURS).getTime())
    initialEnd = Math.min(dayEnd, addHours(now, CHUNK_HOURS).getTime())
  } else {
    // 历史日期：从当天开始加载 CHUNK_HOURS * 2 小时的数据
    initialStart = dayStart
    initialEnd = Math.min(dayEnd, addHours(new Date(dayStart), CHUNK_HOURS * 2).getTime())
  }
  
  const loadRange = (start: number, end: number) => Promise.all([
    db.note.select({ start, end }),
    db.activity.select({ start, end }),
    db.history.select({ start, end }),
    getObsidianNoteList(start, end),
  ])

  // 并行加载所有数据
  const [_dimensionLabelList, _dimensionProgramList] = await Promise.all([
    db.dimensionLabel.select(),
    db.dimensionProgram.select(),
  ])
  let [_noteList, _activityList, _historyList, _momentList] = await loadRange(initialStart, initialEnd)

  // 初始分段里没有任何记录时（例如历史日期的 0-2 点），页面会显示为空，
  // 也就没有可滚动的内容去触发 loadMore，当天其余数据永远加载不出来。此时直接加载全天。
  const initialEmpty = !_noteList.length && !_activityList.length && !_historyList.length && !_momentList.length
  if (initialEmpty && (initialStart > dayStart || initialEnd < dayEnd)) {
    initialStart = dayStart
    initialEnd = dayEnd
    ;[_noteList, _activityList, _historyList, _momentList] = await loadRange(initialStart, initialEnd)
  }

  // 重置已加载范围
  loadedRange.value = { start: initialStart, end: initialEnd }

  dimensionLabelList.value = _dimensionLabelList
  dimensionProgramList.value = _dimensionProgramList

  const counter = randomStep([
    ..._noteList.flatMap(i => [i.start, i.end]),
    ..._activityList.flatMap(i => [i.start, i.end]),
    ..._historyList.map(i => i.lastVisited),
    ..._momentList.map(i => i.updated > i.created ? i.updated : i.created),
  ])
  noteList.value = deduplicateTimeRange(_noteList, counter)
  activityList.value = deduplicateTimeRange(_activityList, counter)
  historyList.value = deduplicateHistory(_historyList, counter)
  momentList.value = deduplicateMoment(_momentList, counter)

  // 异步拉取浏览器历史，不阻塞主流程
  if (pullHistory) {
    pullActiveBrowsers().then(async (count) => {
      if (count) {
        await handleRefresh(false)
      }
    })
  }
}

/**
 * 加载更多数据（向前或向后扩展）
 * @param direction 'before' 加载更早的数据，'after' 加载更晚的数据
 */
async function loadMore(direction: 'before' | 'after') {
  if (isLoadingMore.value || !loadedRange.value) return
  
  const dayStart = startOfDay(date.value).getTime()
  const dayEnd = endOfDay(date.value).getTime()
  
  // 检查是否已经加载到边界
  if (direction === 'before' && loadedRange.value.start <= dayStart) return
  if (direction === 'after' && loadedRange.value.end >= dayEnd) return
  
  isLoadingMore.value = true
  
  try {
    let start: number, end: number
    
    if (direction === 'before') {
      end = loadedRange.value.start
      start = Math.max(dayStart, subHours(new Date(end), CHUNK_HOURS).getTime())
    } else {
      start = loadedRange.value.end
      end = Math.min(dayEnd, addHours(new Date(start), CHUNK_HOURS).getTime())
    }
    
    const [_noteList, _activityList, _historyList, _momentList] = await Promise.all([
      db.note.select({ start, end }),
      db.activity.select({ start, end }),
      db.history.select({ start, end }),
      getObsidianNoteList(start, end),
    ])
    
    // 创建新的 counter 用于去重
    const existingTimes = [
      ...noteList.value.flatMap(i => [i.start, i.end]),
      ...activityList.value.flatMap(i => [i.start, i.end]),
      ...historyList.value.map(i => i.lastVisited),
      ...momentList.value.map(i => i.updated > i.created ? i.updated : i.created),
    ]
    const newTimes = [
      ..._noteList.flatMap(i => [i.start, i.end]),
      ..._activityList.flatMap(i => [i.start, i.end]),
      ..._historyList.map(i => i.lastVisited),
      ..._momentList.map(i => i.updated > i.created ? i.updated : i.created),
    ]
    const counter = randomStep([...existingTimes, ...newTimes])
    
    // 合并新数据到现有列表
    const newNotes = deduplicateTimeRange(_noteList, counter)
    const newActivities = deduplicateTimeRange(_activityList, counter)
    const newHistories = deduplicateHistory(_historyList, counter)
    const newMoments = deduplicateMoment(_momentList, counter)
    
    if (direction === 'before') {
      noteList.value = [...newNotes, ...noteList.value]
      activityList.value = [...newActivities, ...activityList.value]
      historyList.value = [...newHistories, ...historyList.value]
      momentList.value = [...newMoments, ...momentList.value]
      loadedRange.value.start = start
    } else {
      noteList.value = [...noteList.value, ...newNotes]
      activityList.value = [...activityList.value, ...newActivities]
      historyList.value = [...historyList.value, ...newHistories]
      momentList.value = [...momentList.value, ...newMoments]
      loadedRange.value.end = end
    }
    
  } finally {
    isLoadingMore.value = false
  }
}

// 暴露 loadMore 方法给 TimelineGraph 调用
defineExpose({
  loadMore,
})

/**
 * 获取节点的程序分组 ID（用于合并连续的同一软件）
 */
function getProgramGroupId(node: computedTimeLineNode): string {
  if (node.type === 'activity') {
    const activity = node.raw as SelectActivity
    return `program-${activity.programId}`
  }
  // 其他类型使用原有的 compressGroupId
  return node.compressGroupId
}

function compress(list: Array<computedTimeLineNode>): Array<TimeLineNode> {
  const result: Array<TimeLineNode> = []
  
  let i = 0
  while (i < list.length) {
    const current = list[i]
    const programGroupId = getProgramGroupId(current)
    
    // 收集连续的同一程序的节点
    const group: Array<computedTimeLineNode> = [current]
    let j = i + 1
    
    // 只对 activity 类型进行程序级别的合并
    if (current.type === 'activity') {
      const currentActivity = current.raw as SelectActivity
      const currentProgramId = currentActivity.programId
      
      while (j < list.length && getProgramGroupId(list[j]) === programGroupId) {
        const prevNode = list[j - 1]
        const nextNode = list[j]
        
        // 检查是否被其他程序打断
        const gap = nextNode.start - prevNode.end
        const isInterrupted = gap > 0 && hasOtherActivityBetween(prevNode.end, nextNode.start, currentProgramId)
        
        if (isInterrupted) {
          // 被打断了，停止合并
          break
        }
        
        group.push(nextNode)
        j++
      }
    }
    
    const [first] = group
    const min = Math.min(...group.map(n => n.start))
    const max = Math.max(...group.map(n => n.end))
    
    // 收集所有不同的标题和对应的 URL
    const titleUrlMap = new Map<string, string | null>()
    for (const n of group) {
      if (n.type === 'activity') {
        const activity = n.raw as SelectActivity
        const title = activity.title || ''
        if (title && title !== (first.raw as SelectActivity)?.program?.name) {
          // 如果同一标题有多个 URL，保留第一个非空的
          if (!titleUrlMap.has(title)) {
            titleUrlMap.set(title, activity.url || null)
          } else if (!titleUrlMap.get(title) && activity.url) {
            titleUrlMap.set(title, activity.url)
          }
        }
      }
    }
    const uniqueTitles = [...titleUrlMap.keys()]
    const urls = uniqueTitles.map(t => titleUrlMap.get(t) || null)
    
    result.push({
      title: first.title,
      color: first.color,
      start: min,
      end: max,
      children: group.length === 1
        ? []
        : group.map(n => ({
          start: n.start,
          end: n.end,
          color: n.color,
        })),
      type: first.type,
      raw: first.raw,
      titles: uniqueTitles.length > 0 ? uniqueTitles : undefined,
      urls: urls.length > 0 ? urls : undefined,
    })
    
    i = j
  }
  
  return result
}

/**
 * history 浏览器源数据存在访问时间相同的项
 */
function deduplicateHistory(list: Array<SelectHistory>, counter: StepCounter) {
  return list.map(item => ({
    ...item,
    lastVisited: counter.get(item.lastVisited),
  }))
}

function deduplicateMoment(list: Array<ObsidianNote>, counter: StepCounter) {
  return list.map(item => {
    // 使用最近的活动时间
    const activeTime = item.updated > item.created ? item.updated : item.created
    return {
      ...item,
      created: counter.get(item.created),
      updated: counter.get(item.updated),
      // 添加一个 activeTime 用于显示
      activeTime: counter.get(activeTime),
    }
  })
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

async function scrollTo(time: number) {
  if (!isSameDay(date.value, time))
    date.value = new Date(time)

  // wait refresh
  await nextTick()
  await until(loading).toBe(false)
  // wait dom
  await nextTick()

  calendarRef.value?.scrollTo(time)
  timelineGraphRef.value?.scrollTo(time, 'center')
}

/**
 * 切换压缩/展开分组，保持当前滚动位置
 */
async function handleToggleCompressed() {
  // 先获取当前视口中第一个可见元素的时间
  const viewportTime = timelineGraphRef.value?.getViewportTime()
  
  // 切换压缩状态
  toggleCompressed()
  
  // 等待 DOM 完全更新（需要多个 tick）
  await nextTick()
  await nextTick()
  
  // 滚动到之前的时间位置
  if (viewportTime) {
    timelineGraphRef.value?.scrollTo(viewportTime, 'center')
  }
}

/**
 * 切换历史记录显示，保持当前滚动位置
 */
async function handleToggleHistoryVisible() {
  const viewportTime = timelineGraphRef.value?.getViewportTime()
  toggleHistoryVisible()
  await nextTick()
  await nextTick()
  if (viewportTime) {
    timelineGraphRef.value?.scrollTo(viewportTime, 'center')
  }
}

onRefresh(handleRefresh)

// keep-alive 激活时：刷新数据并滚动到合适位置
onActivated(async () => {
  // 先计算目标滚动时间
  let targetScrollTime: number | null = null
  
  // 检查是否有指定小时参数（从活动柱状图跳转）
  const hourParam = route.query.hour
  if (hourParam !== undefined) {
    const hour = parseInt(hourParam as string, 10)
    const targetTime = new Date(date.value)
    targetTime.setHours(hour, 0, 0, 0)
    targetScrollTime = targetTime.getTime()
    // 清除 hour 参数
    router.replace({ query: { ...route.query, hour: undefined } })
  } else if (isSameDay(date.value, new Date()) && !filterCategory.value) {
    // 今天且无筛选：滚动到当前时间
    targetScrollTime = Date.now()
  }
  
  // 立即执行一次滚动（在数据刷新前，使用现有数据）
  if (targetScrollTime !== null) {
    calendarRef.value?.scrollTo(targetScrollTime)
    timelineGraphRef.value?.scrollTo(targetScrollTime, 'center')
  }
  
  // 刷新数据
  refresh()
  
  // 等待数据加载完成后再次滚动（确保新数据渲染后位置正确）
  await nextTick()
  await until(loading).toBe(false)
  await nextTick()
  
  if (targetScrollTime !== null) {
    calendarRef.value?.scrollTo(targetScrollTime)
    timelineGraphRef.value?.scrollTo(targetScrollTime, 'center')
  }
})

// 记录上一次的日期，用于判断是否是日期切换
const previousDate = ref<Date | null>(null)

// 标记是否已经初始化
const isInitialized = ref(false)

watch(date, async (newDate, oldDate) => {
  // 保存旧日期用于后续判断
  previousDate.value = oldDate || null
  
  // 刷新数据
  await refresh()
  
  // 标记已初始化
  isInitialized.value = true
  
  // 等待数据加载完成
  await nextTick()
  await until(loading).toBe(false)
  
  // 确定滚动目标时间
  let scrollTime: number | null = null
  let scrollPosition: 'center' | 'start' = 'center'
  
  // 检查是否有指定小时参数（从活动柱状图跳转）
  const hourParam = route.query.hour
  if (hourParam !== undefined) {
    const hour = parseInt(hourParam as string, 10)
    // 计算指定小时的时间戳
    const targetTime = new Date(newDate)
    targetTime.setHours(hour, 0, 0, 0)
    scrollTime = targetTime.getTime()
    // 清除 hour 参数，避免后续刷新时重复滚动
    router.replace({ query: { ...route.query, hour: undefined } })
  } else if (filterCategory.value === 'monitor' && filterTargetId.value !== undefined) {
    // 有软件筛选：滚动到该软件第一条活动的时间
    const filteredActivities = activityList.value
      .filter(a => a.programId === filterTargetId.value)
      .sort((a, b) => a.start - b.start)
    if (filteredActivities.length > 0) {
      scrollTime = filteredActivities[0].start
    } else {
      // 没有活动，滚动到当天开始
      scrollTime = startOfDay(newDate).getTime()
      scrollPosition = 'start'
    }
  } else if (isSameDay(newDate, new Date())) {
    // 今天且无筛选：滚动到当前时间
    scrollTime = Date.now()
  } else {
    // 其他日期：滚动到当天开始
    scrollTime = startOfDay(newDate).getTime()
    scrollPosition = 'start'
  }
  
  // 同时滚动日历和时间线
  if (scrollTime !== null) {
    // 等待 DOM 完全渲染后再滚动
    // 使用 watchEffect 等待 list 计算完成并渲染
    await nextTick()
    await nextTick()
    // 额外等待确保 TimelineGraph 的 DOM 元素已渲染
    await new Promise(resolve => setTimeout(resolve, 150))
    
    calendarRef.value?.scrollTo(scrollTime)
    timelineGraphRef.value?.scrollTo(scrollTime, scrollPosition)
  }
}, {
  immediate: true,
})


</script>

<template>
  <div h-full flex>
    <div flex-1>
      <TimelineGraph v-show="list.length" ref="timelineGraphRef" :list="list" :loading-more="isLoadingMore" flex-1 @load-more="loadMore" />
      <empty v-show="!list.length" type="timeline" :desc="$t('hint.timeline')" />
    </div>
    <Calendar :id="filterTargetId" ref="calendarRef" v-model:date="date" :category="filterCategory" />
  </div>
  <TimelineFilter ref="timelineFilterRef" v-model:category="filterCategory" v-model:id="filterTargetId" />
  <status-bar-teleport>
    <status-bar-content :title="$t('nav.timeline')" />
  </status-bar-teleport>
  <status-bar-teleport :xs="false">
    <status-bar-button
      :tooltip="compressed ? $t('statusBar.timeline.node.tooltip.decompress') : $t('statusBar.timeline.node.tooltip.compress')"
      :text="compressed ? $t('statusBar.timeline.node.text.decompress') : $t('statusBar.timeline.node.text.compress')"
      :icon="compressed ? 'i-mdi:arrow-split-vertical' : 'i-mdi:arrow-collapse-horizontal'" @click="handleToggleCompressed"
    />
    <status-bar-button
      :tooltip="$t('statusBar.timeline.search.tooltip')" :text="$t('statusBar.timeline.search.text')"
      icon="i-mdi:magnify" @click="() => toggleSearchVisible()"
    />
  </status-bar-teleport>
  <search v-model:visible="searchVisible" @scroll-to="scrollTo" />
  <more-menu>
    <v-list>
      <v-list-item
        value="timeline.filter" :title="$t('timeline.filter')" append-icon="mdi-filter-outline"
        @click="timelineFilterRef?.openFilterForm"
      />
    </v-list>
  </more-menu>
</template>
