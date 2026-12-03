<script setup lang="ts" generic="T extends { id: number }">
import type { Layout } from 'grid-layout-plus'
import { GridItem, GridLayout } from 'grid-layout-plus'

const props = defineProps<{
  items: Layout
  componentProps: Array<T>
  options?: {
    cellHeight: number
  }
}>()

const emit = defineEmits<{
  (e: 'layoutUpdated', list: number[], layout: Layout): void
  (e: 'columnChanged', col: number): void
}>()

defineSlots<{
  default(props: { componentProps: T }): any
}>()

const { items: layout } = useVModels(props)

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { column } = useGridColumn()
const { toggleDrag, dragged, toggleIsGrid } = layoutInject()

// 模块间距（从配置读取，默认20）
const widgetGap = computed(() => config.value.widgetGap ?? 20)

let inited = false

// 记录这个 Grid 属于哪个路由
const route = useRoute()
const bindRoute = route.path

// 根据当前路由判断是否激活
const isActiveRoute = computed(() => route.path === bindRoute)

// 监听路由变化来控制 isGrid 状态
watch(isActiveRoute, (active) => {
  if (active) {
    toggleIsGrid(true)
  }
  else {
    toggleDrag(false)
    toggleIsGrid(false)
  }
}, { immediate: true })

onMounted(() => {
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
  toggleDrag(false)
  toggleIsGrid(false)
})

// 处理 ESC 按键退出拖拽模式
function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && dragged.value) {
    toggleDrag(false)
  }
}

// 处理背景点击退出拖拽模式
function handleBackgroundClick(e: MouseEvent) {
  // 只在点击 GridLayout 背景时退出（不是点击 GridItem）
  if (dragged.value && (e.target as HTMLElement)?.classList?.contains('vgl-layout')) {
    toggleDrag(false)
  }
}

function handleLayoutUpdated(newLayout: Layout) {
  if (!inited) {
    inited = true
    return
  }
  const list = sortByLocation(newLayout).map(i => Number(i.i))
  emit('layoutUpdated', list, newLayout)
}

function stopClickIfDraggable(e: Event) {
  if (dragged.value)
    e.stopPropagation()
}

watch(column, (v) => {
  emit('columnChanged', v)
})
</script>

<template>
  <GridLayout
    v-model:layout="layout" :col-num="column" :row-height="props.options?.cellHeight" :is-draggable="dragged"
    :is-resizable="false" vertical-compact :use-css-transforms="false" :margin="[widgetGap, widgetGap]"
    @layout-updated="handleLayoutUpdated" @click="handleBackgroundClick"
  >
    <GridItem
      v-for="item in layout" :key="item.i" class="grid-stack-item" :x="item.x" :y="item.y" :w="item.w"
      :h="item.h" :i="item.i" @click.capture="stopClickIfDraggable"
    >
      <slot :component-props="props.componentProps.find(i => i.id == Number(item.i))!" />
    </GridItem>
  </GridLayout>
</template>

<style scoped>
:deep(.grid-stack-item > *) {
  height: 100%;
}
</style>

<style>
.vgl-layout {
  --vgl-placeholder-bg: gray !important;
}
</style>
