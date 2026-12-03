<script setup lang="ts">
const { railWidth, footerHeight, headerHeight } = layoutInject()

const style = computed(() => ({
  left: `${railWidth}px`,
  top: `${headerHeight}px`,
  bottom: `${footerHeight}px`,
}))
</script>

<template>
  <main
    absolute right-0 overflow-y-auto overflow-x-hidden
    :style="style"
  >
    <slot />
  </main>
</template>
