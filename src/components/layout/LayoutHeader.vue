<script setup lang="ts">
const { headerHeight } = layoutInject()

const style = computed(() => ({
  height: `${headerHeight}px`,
}))
</script>

<template>
  <header
    id="header"
    absolute bottom-0 left-0 right-0 top-0
    :style="style"
  >
    <slot />
  </header>
</template>
