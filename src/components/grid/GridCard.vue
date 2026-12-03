<script setup lang="ts">
import { vOnLongPress } from '@vueuse/components'

const props = defineProps<{
  title?: string
  subtitle?: string
}>()

defineEmits(['remove', 'edit'])

defineOptions({
  inheritAttrs: false,
})

const { toggleDrag, dragged } = layoutInject()

const mobileMenuVisible = ref(false)

function handleLongpress() {
  // 桌面端长按直接进入拖拽模式
  if (isDesktop) {
    toggleDrag(true)
  } else {
    // 移动端长按显示菜单
    mobileMenuVisible.value = true
  }
}
</script>

<template>
  <v-hover>
    <template #default="{ isHovering, props: hoverProps }">
      <v-card
        v-on-long-press="[handleLongpress, { delay: 400 }]" v-bind="{
          ...hoverProps,
          ...$attrs,
        }" :title="$props.title" :subtitle="$props.subtitle" hover flex-1
        relative
        :class="{
          'vibrate-1': dragged,
        }"
      >
        <template v-if="$slots.prepend" #prepend>
          <slot name="prepend" />
        </template>
        <template v-if="$slots.append" #append>
          <slot name="append" />
        </template>
        <slot :is-hovering="isHovering" />
        <!-- 右上角操作按钮（删除和编辑并排），z-index 设为最高确保不被遮挡 -->
        <div
          v-if="isDesktop && !dragged"
          :class="isHovering ? 'opacity-100' : 'opacity-0'"
          transition-opacity-400
          absolute top-1 right-1 uno-card-surface flex gap-0.5 z-100
        >
          <v-btn
            icon
            size="x-small"
            variant="text"
            @click.stop="$emit('edit')"
          >
            <v-icon size="18">mdi-pencil-outline</v-icon>
          </v-btn>
          <v-btn
            icon
            size="x-small"
            color="red"
            variant="text"
            @click.stop="$emit('remove')"
          >
            <v-icon size="18">mdi-trash-can-outline</v-icon>
          </v-btn>
        </div>
        <v-menu v-if="isMobile && $slots.menu" v-model="mobileMenuVisible" scrim target="parent" offset="10">
          <v-list min-width="100">
            <slot name="menu" />
            <v-list-item v-if="!dragged" value="girdCard.move" :title="$t('gridCard.move')" append-icon="mdi-cursor-move" @click="() => toggleDrag(true)" />
          </v-list>
        </v-menu>
      </v-card>
    </template>
  </v-hover>
</template>
