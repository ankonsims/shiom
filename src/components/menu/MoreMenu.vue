<script setup lang="ts">
import { nanoid } from 'nanoid'

import { emitter } from '@/plugins/mitt'

const props = withDefaults(defineProps<{
  visible?: boolean
}>(), {
  visible: true,
})

const id = nanoid()

// 记录这个菜单属于哪个路由
const route = useRoute()
const bindRoute = route.path

// 根据当前路由判断是否显示
const isActive = computed(() => route.path === bindRoute)

function show(showMenu: boolean) {
  emitter.emit('toggle-more-menu', {
    id,
    show: showMenu,
  })
}

// 监听 isActive 变化来控制菜单按钮显示
watch(isActive, (active) => {
  show(active && props.visible)
}, { immediate: true })

watch(() => props.visible, (visible) => {
  if (isActive.value) {
    show(visible)
  }
})

onUnmounted(() => {
  show(false)
})
</script>

<template>
  <v-menu v-if="isActive" activator="#more-menu" location="right" offset="20" min-width="150">
    <slot />
  </v-menu>
</template>
