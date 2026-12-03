import 'uno.css'
import '@unocss/reset/tailwind.css'
import 'vue-final-modal/style.css'
import '@mdi/font/css/materialdesignicons.css'
import 'driver.js/dist/driver.css'
import 'md-editor-v3/lib/preview.css'
import './styles/index.scss'

// Debugging: Global error handlers (log to console instead of blocking alert)
window.addEventListener('error', (event) => {
  const payload = {
    type: 'window-error',
    message: event.message,
    file: event.filename,
    line: event.lineno,
    stack: event.error?.stack,
  }
  console.error('Global Error', payload)
  logFrontendError(payload)
})

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason as any
  const payload = {
    type: 'unhandled-rejection',
    message: reason?.message ?? String(reason),
    stack: reason?.stack,
    reason,
  }
  console.error('Unhandled Rejection', payload)
  logFrontendError(payload)
})

import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { createPinia } from 'pinia'
import { createVfm } from 'vue-final-modal'
import vueEcharts from 'vue-echarts'
import { GesturePlugin } from '@vueuse/gesture'
import { MotionPlugin } from '@vueuse/motion'
import { config } from 'md-editor-v3'
import LinkAttr from 'markdown-it-link-attributes'

import App from './App.vue'
import routes from '~pages'

import { i18n } from '@/locales'
import { vuetify } from '@/plugins/vuetify'
import '@/plugins/zod'
import '@/plugins/echarts/'

// Optional: log frontend errors to tauri log (if available) for easier debugging
async function logFrontendError(payload: Record<string, any>) {
  try {
    const { error } = await import('@tauri-apps/plugin-log')
    await error(JSON.stringify(payload))
  }
  catch (_) {
    // ignore if plugin not available (e.g., web build)
  }
}

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

// 路由导航时隐藏所有 ECharts tooltip（解决 appendToBody 的 tooltip 不自动消失问题）
router.beforeEach(() => {
  // 移除所有 ECharts tooltip DOM 元素
  const tooltips = document.querySelectorAll('[class*="echarts"][class*="tooltip"]')
  tooltips.forEach(el => el.remove())
  // 也移除通过 appendToBody 添加的 tooltip（它们通常有特定的 z-index 样式）
  const bodyTooltips = document.querySelectorAll('body > div[style*="z-index"]')
  bodyTooltips.forEach((el) => {
    // 检查是否是 ECharts tooltip（通常包含特定的样式）
    if (el.innerHTML.includes('marker') || el.getAttribute('style')?.includes('backdrop-filter')) {
      el.remove()
    }
  })
})

const pinia = createPinia()

const vfm = createVfm()

config({
  markdownItPlugins(plugins) {
    return [
      ...plugins,
      {
        type: 'linkAttr',
        plugin: LinkAttr,
        options: {
          matcher(href: string) {
            return !href.startsWith('#')
          },
          attrs: {
            target: '_blank',
          },
        },
      },
    ]
  },
})

const app = createApp(App)

app.config.errorHandler = (err, instance, info) => {
  const payload = {
    type: 'vue-error',
    message: (err as any)?.message ?? String(err),
    stack: (err as any)?.stack,
    info,
    name: (instance as any)?.type?.name,
  }
  console.error('Vue Error', payload)
  logFrontendError(payload)
}

app
  .use(i18n)
  .use(router)
  .use(pinia)
  .use(vuetify)
  .use(vfm)
  .use(GesturePlugin)
  .use(MotionPlugin)
  .component('vueEcharts', vueEcharts)
  .mount('#app')

if (isProd)
  window.addEventListener('contextmenu', e => e.preventDefault())
