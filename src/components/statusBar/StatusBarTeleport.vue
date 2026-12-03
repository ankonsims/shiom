<script setup lang="ts">
const props = withDefaults(defineProps<{
  xs?: boolean
}>(), {
  xs: true,
})

const breakpoint = computed(() => props.xs ? 'xs' : 'sm')

// 记录这个 teleport 属于哪个路由
const route = useRoute()
const bindRoute = route.path

// 根据当前路由判断是否显示
// 只有当前路由和绑定路由一致时才显示
const isActive = computed(() => route.path === bindRoute)
</script>

<template>
  <teleport :to="`#status-bar-${breakpoint}`">
    <div :style="{ display: isActive ? 'contents' : 'none' }">
      <slot />
    </div>
  </teleport>
</template>
