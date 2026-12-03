<script setup lang="ts">
withDefaults(defineProps<{
  vertical?: boolean
  navText?: boolean
}>(), {
  vertical: false,
  navText: false,
})

const router = useRouter()
const route = useRoute()
const navStore = useNavStore()

const { expanded, submenu, menu } = storeToRefs(navStore)

const { openSubmenu } = navStore

function goBack() {
  router.back()
}

function id(key: string) {
  return `nav-${key}`
}

// 检查是否在时间线页面且有过滤状态
function isTimelineFiltered(): boolean {
  return route.path === '/timeline' && !!(route.query.category || route.query.id)
}

// 清除时间线过滤并导航到完整时间线
function clearTimelineFilter() {
  router.replace({ path: '/timeline', query: {} })
}

// 处理导航点击
function handleNavClick(event: MouseEvent, to: string, key: string) {
  // 如果点击的是时间线按钮，且当前在时间线页面且有过滤状态
  if (key === 'timeline' && isTimelineFiltered()) {
    event.preventDefault()
    clearTimelineFilter()
  }
}

// 处理鼠标后退按钮
function handleMouseBack(event: MouseEvent) {
  // button 3 是鼠标后退键
  if (event.button === 3 && isTimelineFiltered()) {
    event.preventDefault()
    clearTimelineFilter()
  }
}

// 监听鼠标后退键
onMounted(() => {
  window.addEventListener('mouseup', handleMouseBack)
})

onUnmounted(() => {
  window.removeEventListener('mouseup', handleMouseBack)
})
</script>

<template>
  <nav-drawer v-model="expanded">
    <div
      h-full flex justify-between items-center py-2 :class="{
        'flex-col': $props.vertical,
      }"
    >
      <v-btn v-show="$props.vertical" icon variant="text" size="small" invisible>
        <div i-mdi:arrow-left text-6 @click="goBack" />
      </v-btn>
      <div :class="$props.vertical ? ['space-y-6'] : ['flex', 'flex-1', 'justify-around', 'h-full', 'items-center']">
        <router-link
          v-for="{ icon, activeIcon, name, to, key } in menu" :id="id(key)" :key="key"
          v-slot="{ isActive }" :to="to" block w-20 text-center @mouseenter="openSubmenu(key)"
          @click.native="(e: MouseEvent) => handleNavClick(e, to, key)"
        >
          <v-btn variant="text" rounded :color="isActive ? 'primary' : ''" size="small">
            <div :class="[isActive ? activeIcon : icon]" text-7 />
          </v-btn>
          <div
            v-if="$props.navText" text-3.5 mt-1 :class="{
              'text-primary': isActive,
            }"
          >
            {{ name }}
          </div>
        </router-link>
      </div>
      <div v-show="$props.vertical">
        <slot />
      </div>
    </div>
    <template #menu>
      <v-list>
        <router-link
          v-for="{ icon, activeIcon, name, to, key } in submenu" :id="id(key)" :key="key" v-slot="{ isActive }"
          :to="to"
        >
          <v-list-item :value="key" :title="name" color="primary" :active="isActive">
            <template #prepend>
              <div :class="[isActive ? activeIcon : icon]" text-5 mr-4 />
            </template>
          </v-list-item>
        </router-link>
      </v-list>
    </template>
  </nav-drawer>
</template>
