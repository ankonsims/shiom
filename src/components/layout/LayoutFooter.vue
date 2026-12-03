<script setup lang="ts">
const { footerHeight } = layoutInject()

const style = computed(() => ({
  height: `${footerHeight}px`,
}))
</script>

<template>
  <footer
    id="footer"
    absolute bottom-0 left-0 right-0
    :style="style"
  >
    <slot />
  </footer>
</template>
