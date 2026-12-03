<script setup lang="ts">
import SVG from 'svg.js'

import type { TimeLineNode, TimeLineNodeGraphData } from '@/interfaces'
import type { SelectActivity, SelectHistory, SelectNote, SelectRemark } from '@/modules/database'
import type { ObsidianNote } from '@/hooks/useObsidian'

interface GraphItem extends TimeLineNodeGraphData {
  color: string
  start: PointWithTime
  end: PointWithTime
  titles?: string[]
  urls?: (string | null)[]
  index: number
}

interface Point {
  x: number
  y: number
}

interface PointWithTime extends Point {
  time: number
}

const props = defineProps<{
  list: Array<TimeLineNode>
  loadingMore?: boolean
}>()

const emit = defineEmits<{
  (e: 'load-more', direction: 'before' | 'after'): void
}>()

const { format } = useDateFns()
const { textColor, backgorundColor, isDark } = useVuetifyTheme()

const listRef = ref<HTMLElement | null>(null)

const minPointDistance = 70
const titleLineHeight = 22 // 每行标题的高度
const programNameHeight = 28 // 程序名称行高度
const charsPerLine = 70 // 每行大约能显示的字符数（中文算2个）
const pointSize = 50
const pointOffset = pointSize / 4
const pointRadius = pointSize / 2
const offsetLeft = 100
const textOffsetLeft = 70
const lineWidth = 10
const secondaryLineOffset = textOffsetLeft - lineWidth * 2
const outerOffset = 4

const graphItemAttrs = {
  style: {
    top: `${outerOffset * 2}px`,
    left: `${offsetLeft + (pointOffset + outerOffset) / 2}px`,
  },
  class: 'w-[16px] h-[16px] absolute pointer-events-auto',
}

const primary = ref<SVG.Doc>()
const secondary = ref<SVG.Doc>()
const graphItemRef = useTemplateRefsList<HTMLElement>()
const contentRefs = useTemplateRefsList<HTMLElement>()

// 估算字符串显示宽度（中文算2，英文算1）
function estimateCharWidth(str: string): number {
  let width = 0
  for (const char of str) {
    // 中文、日文、韩文等宽字符
    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(char)) {
      width += 2
    } else {
      width += 1
    }
  }
  return width
}

// 估算标题需要的行数
function estimateTitleLines(title: string): number {
  const charWidth = estimateCharWidth(title)
  return Math.ceil(charWidth / charsPerLine)
}

// 计算每个节点需要的高度（根据标题数量和长度）
function calcNodeHeight(item: TimeLineNode): number {
  let totalLines = 0
  const titles = item.titles || (item.title ? [item.title] : [])
  for (const title of titles) {
    totalLines += estimateTitleLines(title)
  }
  // 程序名 + 标题总行数 * 行高
  const contentHeight = programNameHeight + totalLines * titleLineHeight
  return Math.max(minPointDistance, contentHeight)
}

// 计算每个时间点的 Y 坐标（基于内容高度累积）
const timePointYPositions = computed(() => {
  const positions = new Map<number, number>()
  const sortedList = [...props.list].sort((a, b) => a.start - b.start)
  
  // 收集所有时间点及其对应的节点高度
  const timeToHeight = new Map<number, number>()
  for (const item of sortedList) {
    const height = calcNodeHeight(item)
    const existing = timeToHeight.get(item.start) || 0
    timeToHeight.set(item.start, Math.max(existing, height))
  }
  
  // 获取所有唯一时间点并排序
  const allTimes = new Set<number>()
  for (const item of props.list) {
    allTimes.add(item.start)
    if (item.start !== item.end) {
      allTimes.add(item.end)
    }
  }
  const sortedTimes = Array.from(allTimes).sort((a, b) => a - b)
  
  // 累积计算 Y 坐标
  let currentY = pointRadius
  for (const time of sortedTimes) {
    positions.set(time, currentY)
    const height = timeToHeight.get(time) || minPointDistance
    currentY += height
  }
  
  return positions
})

const timeline = computed(() => {
  const times = new Float64Array(props.list.length * 2)
  let count = 0
  for (let i = 0; i < props.list.length; i++) {
    const item = props.list[i]
    times[count++] = item.start
    if (item.start !== item.end) {
      times[count++] = item.end
    }
  }
  return new Float64Array(times.buffer, 0, count).sort()
})

const indexOf = (arr: Float64Array, val: number) => {
  let l = 0, r = arr.length - 1
  while (l <= r) {
    const mid = (l + r) >>> 1
    if (arr[mid] === val) return mid
    if (arr[mid] < val) l = mid + 1
    else r = mid - 1
  }
  return -1
}

function getYPosition(time: number, _index: number): number {
  return timePointYPositions.value.get(time) || _index * minPointDistance + pointRadius
}

const graph = computed(() => {
  const primaryItems: Array<GraphItem> = []
  const secondaryItems: Array<GraphItem> = []
  const timelineArr = timeline.value

  for (let i = 0; i < props.list.length; i++) {
    const item = props.list[i]
    const startIndex = indexOf(timelineArr, item.start)
    const endIndex = indexOf(timelineArr, item.end)
    
    const isSibling = endIndex - startIndex <= 1
    const graphItem: GraphItem = {
      color: item.color,
      start: {
        x: 0,
        y: getYPosition(item.start, startIndex),
        time: item.start,
      },
      end: {
        x: 0,
        y: getYPosition(item.end, endIndex),
        time: item.end,
      },
      common: {
        title: item.title,
        children: item.children?.length || 0,
        totalTime: item.children && item.children.length > 0
          ? item.children.reduce((acc, prev) => acc += prev.end - prev.start, 0)
          : item.end - item.start,
      },
      type: item.type,
      raw: item.raw,
      titles: item.titles,
      urls: item.urls,
      index: i,
    }
    if (isSibling)
      primaryItems.push(graphItem)
    else
      secondaryItems.push(graphItem)
  }

  return { primary: primaryItems, secondary: secondaryItems }
})

const nodeList = computed(() => {
  const { primary, secondary } = graph.value
  return [...primary, ...secondary].filter(item => item && item.type && item.raw)
})

const totalHeight = computed(() => {
  if (timePointYPositions.value.size > 0) {
    const positions = Array.from(timePointYPositions.value.values())
    return Math.max(...positions) + minPointDistance
  }
  const pointCount = timeline.value.length
  // 确保高度至少为 pointSize，避免负值
  return Math.max((pointCount - 1) * minPointDistance + pointSize, pointSize)
})



function draw() {
  const height = totalHeight.value
  primary.value = primary.value!.size('100%', `${height}px`)
  secondary.value = secondary.value!.size('100%', `${height}px`)
  drawPrimaryPath(height, primary.value)
  drawSecondaryPath(secondary.value)
}

function drawPrimaryPath(height: number, svg: SVG.Doc) {
  svg.line(0, pointRadius, 0, height - pointRadius).stroke({ width: lineWidth, color: textColor.value }).opacity(0.6).translate(offsetLeft, 0)
  for (const item of graph.value.primary) {
    svg.line(item.start.x, item.start.y, item.end.x, item.end.y).stroke({ width: lineWidth, color: item.color }).translate(offsetLeft, 0)
    drawPoint(svg, item)
  }
  for (const item of graph.value.secondary)
    drawPoint(svg, item)
}

function createSecondaryPath(start: Point, end: Point) {
  const startY = start.y + pointOffset
  const startX = start.x
  const distance = (end.y - startY) / 2
  const xDistance = secondaryLineOffset
  const yDistance = distance / 2
  const controlYDistance = distance / 4
  const startControlPoint1: Point = { x: startX, y: startY + controlYDistance }
  const midPoint1: Point = { x: startX + xDistance, y: startY + yDistance }
  const startControlPoint2: Point = { x: midPoint1.x, y: midPoint1.y - controlYDistance }
  const midPoint2: Point = { x: end.x + xDistance, y: end.y - yDistance }
  const endControlPoint1: Point = { x: midPoint2.x, y: midPoint2.y + controlYDistance }
  const endControlPoint2: Point = { x: end.x, y: end.y - controlYDistance }
  let path = `M ${startX} ${startY} `
  path += `C ${startControlPoint1.x} ${startControlPoint1.y} ${startControlPoint2.x} ${startControlPoint2.y} ${midPoint1.x} ${midPoint1.y} `
  path += `L ${midPoint2.x} ${midPoint2.y} `
  path += `C ${endControlPoint1.x} ${endControlPoint1.y} ${endControlPoint2.x} ${endControlPoint2.y} ${end.x} ${end.y} `
  return path
}

function drawSecondaryPath(svg: SVG.Doc) {
  for (const item of graph.value.secondary) {
    svg.path(createSecondaryPath(item.start, item.end)).fill('transparent').stroke({ color: item.color, width: lineWidth }).translate(offsetLeft, 0)
  }
}

function drawPoint(svg: SVG.Doc, item: GraphItem) {
  const startPointTranslateX = offsetLeft + item.start.x - pointOffset
  const startPointTranslateY = item.start.y - pointOffset
  const endPointTranslateX = offsetLeft + item.end.x - pointOffset
  const endPointTranslateY = item.end.y - pointOffset
  const textYOffset = pointOffset / 2
  const outerPointRadius = pointRadius + outerOffset * 2
  const fontFamily = 'inherit'
  svg.text(format(item.start.time, 'HH:mm:ss')).fill(textColor.value).font({ family: fontFamily, size: 14 }).translate(0, startPointTranslateY - textYOffset)
  svg.circle(outerPointRadius).fill(item.color).translate(startPointTranslateX - outerOffset, startPointTranslateY - outerOffset)
  svg.circle(pointRadius).fill(backgorundColor.value).translate(startPointTranslateX, startPointTranslateY)
  if (item.start.time != item.end.time) {
    svg.text(format(item.end.time, 'HH:mm:ss')).fill(textColor.value).font({ family: fontFamily, size: 14 }).translate(0, endPointTranslateY - textYOffset)
    svg.circle(pointRadius).fill(item.color).translate(endPointTranslateX, endPointTranslateY)
  }
}

function getViewportTime(): number | null {
  let viewportTime: number | null = null
  let firstElementTop = Infinity
  for (const item of graphItemRef.value) {
    const { top } = item.getBoundingClientRect()
    const time = Number(item.dataset.start)
    if (top > 0 && top < firstElementTop) {
      firstElementTop = top
      viewportTime = time
    }
  }
  return viewportTime
}

async function scrollToViewportTime() {
  let viewportTime = new Date().getTime()
  let firstElementTop = Infinity
  for (const item of graphItemRef.value) {
    const { top } = item.getBoundingClientRect()
    const time = Number(item.dataset.start)
    if (top > 0 && top < firstElementTop) {
      firstElementTop = top
      viewportTime = time
    }
  }
  await sleep(200)
  scrollTo(viewportTime)
}

function scrollTo(time: number, block: ScrollLogicalPosition = 'start') {
  const items = graphItemRef.value
  if (items.length === 0) return
  if (block === 'start') {
    let earliestItem: HTMLElement | undefined
    let earliestTime = Infinity
    for (const item of items) {
      const start = Number(item.dataset.start)
      if (start < earliestTime) {
        earliestTime = start
        earliestItem = item
      }
    }
    earliestItem?.scrollIntoView({ block: 'start', behavior: 'instant' })
    return
  }
  let closest = Infinity
  let closestItem: HTMLElement | undefined
  for (const item of items) {
    const start = Number(item.dataset.start)
    const current = Math.abs(time - start)
    if (current < closest) {
      closest = current
      closestItem = item
    }
  }
  closestItem?.scrollIntoView({ block, behavior: 'instant' })
}

function drawSvg() {
  primary.value?.clear()
  secondary.value?.clear()
  draw()
}

const SCROLL_THRESHOLD = 200
const loadingDirection = ref<'before' | 'after' | null>(null)

function checkAndLoadMore() {
  if (!listRef.value) return
  if (props.loadingMore) return
  const { scrollTop, scrollHeight, clientHeight } = listRef.value
  
  // 如果内容高度小于容器高度，自动加载更多数据（向前加载）
  if (scrollHeight <= clientHeight) {
    loadingDirection.value = 'before'
    emit('load-more', 'before')
    return
  }
  
  if (scrollTop < SCROLL_THRESHOLD) {
    loadingDirection.value = 'before'
    emit('load-more', 'before')
  } else if (scrollHeight - scrollTop - clientHeight < SCROLL_THRESHOLD) {
    loadingDirection.value = 'after'
    emit('load-more', 'after')
  }
}

watch(() => props.loadingMore, (loading) => {
  if (!loading) {
    loadingDirection.value = null
    nextTick(() => checkAndLoadMore())
  }
})

const debouncedCheckScroll = useDebounceFn(checkAndLoadMore, 50)

onMounted(() => {
  primary.value = SVG('timeline-primary')
  secondary.value = SVG('timeline-secondary')
  draw()
  if (listRef.value) {
    listRef.value.scrollTop = listRef.value.scrollHeight
    listRef.value.addEventListener('scroll', debouncedCheckScroll)
    // 初始加载后检查是否需要加载更多
    nextTick(() => checkAndLoadMore())
  }
})

onUnmounted(() => {
  if (listRef.value) {
    listRef.value.removeEventListener('scroll', debouncedCheckScroll)
  }
})

let previousScrollHeight = 0
let previousScrollTop = 0

watchDeep(() => props.list, (newList, oldList) => {
  if (listRef.value) {
    previousScrollHeight = listRef.value.scrollHeight
    previousScrollTop = listRef.value.scrollTop
  }
  drawSvg()
  nextTick(() => {
    if (listRef.value && oldList && newList.length > oldList.length) {
      const newScrollHeight = listRef.value.scrollHeight
      const heightDiff = newScrollHeight - previousScrollHeight
      if (heightDiff > 0 && previousScrollTop < SCROLL_THRESHOLD * 2) {
        listRef.value.scrollTop = previousScrollTop + heightDiff
      }
    }
  })
})

watch(isDark, drawSvg)

function isActivity(type: string, raw: unknown): raw is SelectActivity { return type == 'activity' }
function isNote(type: string, raw: unknown): raw is SelectNote { return type == 'note' }
function isHistory(type: string, raw: unknown): raw is SelectHistory { return type == 'history' }
function isRemark(type: string, raw: unknown): raw is SelectRemark { return type == 'remark' }
function isMoment(type: string, raw: unknown): raw is ObsidianNote { return type == 'moment' }

defineExpose({ scrollToViewportTime, scrollTo, getViewportTime })
</script>

<template>
  <div ref="listRef" relative h-full overflow-y-auto>
    <div v-if="loadingMore && loadingDirection === 'before'" class="loading-indicator loading-top">
      <v-progress-circular indeterminate size="20" width="2" />
      <span ml-2 text-sm op-60>加载更早的数据...</span>
    </div>
    <div id="timeline-primary" p-4 absolute top-0 left-0 right-0 />
    <div pointer-events-none>
      <div
        v-for="({ start, end, common, type, raw, titles, urls, index }, idx) in nodeList" 
        :key="`${type}-${start.time}-${index}`" 
        :ref="graphItemRef.set" 
        absolute w-full
        :style="{ top: `${start.y}px`, left: `${start.x}px`, minHeight: `${minPointDistance}px` }" 
        :data-start="start.time"
        :data-index="index"
      >
        <div
          :ref="contentRefs.set"
          absolute top-0 left-0 right-0 pr-2 
          :style="{ paddingLeft: `${offsetLeft + pointOffset + textOffsetLeft}px` }"
          :data-time="start.time"
        >
          <timeline-activity v-if="isActivity(type, raw)" v-bind="graphItemAttrs" :data="common" :raw="raw" :titles="titles" :urls="urls" />
          <timeline-note v-else-if="isNote(type, raw)" v-bind="graphItemAttrs" :data="common" :raw="raw" />
          <timeline-history v-else-if="isHistory(type, raw)" v-bind="graphItemAttrs" :data="common" :raw="raw" />
          <timeline-remark v-else-if="isRemark(type, raw)" v-bind="graphItemAttrs" :data="common" :raw="raw" />
          <timeline-moment v-else-if="isMoment(type, raw)" v-bind="graphItemAttrs" :data="common" :raw="raw" />
        </div>
      </div>
    </div>
    <div id="timeline-secondary" p-4 absolute top-0 left-0 right-0 pointer-events-none />
    <div v-if="loadingMore && loadingDirection === 'after'" class="loading-indicator loading-bottom">
      <v-progress-circular indeterminate size="20" width="2" />
      <span ml-2 text-sm op-60>加载更多数据...</span>
    </div>
  </div>
</template>

<style scoped>
.loading-indicator {
  position: sticky;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px 16px;
  background: rgba(var(--v-theme-surface), 0.9);
  border-radius: 20px;
  z-index: 10;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  width: fit-content;
}
.loading-top { top: 8px; }
.loading-bottom { bottom: 8px; }
</style>
