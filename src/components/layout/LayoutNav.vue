<script setup lang="ts">
const { railWidth, footerHeight, headerHeight } = layoutInject()

const style = computed(() => ({
  top: `${headerHeight}px`,
  width: `${railWidth}px`,
  bottom: `${footerHeight}px`,
}))
</script>

<template>
  <nav
    id="nav"
    absolute
    left-0
    :style="style"
  >
    <slot />
  </nav>
</template>
