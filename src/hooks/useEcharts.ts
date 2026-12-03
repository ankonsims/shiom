// 全局鼠标位置跟踪
let globalMouseX = 0
let globalMouseY = 0

// 初始化全局鼠标位置监听（只初始化一次）
if (typeof window !== 'undefined') {
  window.addEventListener('mousemove', (e) => {
    globalMouseX = e.clientX
    globalMouseY = e.clientY
  }, { passive: true })
}

/**
 * 智能 Tooltip 定位
 * 
 * 根据鼠标在窗口中的相对位置，动态调整 tooltip 的显示位置：
 * - 水平方向：tooltip 始终在鼠标的左侧或右侧，不会遮挡鼠标
 * - 垂直方向：根据鼠标位置平滑调整 tooltip 的垂直偏移
 */
export function getTooltipPosition(
  point: [number, number],
  _params: any,
  _dom: any,
  _rect: any,
  size: { contentSize: [number, number]; viewSize: [number, number] }
): [number, number] {
  const [localX, localY] = point
  const [tooltipW, tooltipH] = size.contentSize
  
  // 使用全局视口尺寸
  const viewW = window.innerWidth
  const viewH = window.innerHeight
  
  // 计算鼠标在窗口中的相对位置 (0-1)
  const ratioX = globalMouseX / viewW
  const ratioY = globalMouseY / viewH
  
  const offset = 15 // 鼠标与 tooltip 的间距
  
  // 水平定位：tooltip 始终在鼠标侧边，不会遮挡
  // ratioX < 0.5 时在右侧，ratioX >= 0.5 时在左侧
  let x: number
  if (ratioX < 0.5) {
    x = localX + offset
  } else {
    x = localX - tooltipW - offset
  }
  
  // 垂直定位：根据鼠标垂直位置平滑调整
  // ratioY = 0 时，tooltip 顶部对齐鼠标
  // ratioY = 0.5 时，tooltip 垂直居中于鼠标
  // ratioY = 1 时，tooltip 底部对齐鼠标
  const y = localY - tooltipH * ratioY
  
  return [x, y]
}

/**
 * 获取 ECharts 字体配置
 * 用于图表内部的文字（如坐标轴、图例、tooltip等）
 */
export function getChartFontFamily(): string {
  const configStore = useConfigStore()
  const { config } = storeToRefs(configStore)
  
  const fonts: string[] = []
  if (config.value.fontFamilyEN) fonts.push(config.value.fontFamilyEN)
  if (config.value.fontFamilyCN) fonts.push(config.value.fontFamilyCN)
  fonts.push('system-ui', 'sans-serif')
  return fonts.join(', ')
}

export function useEcharts() {
  const { theme } = useVuetifyTheme()
  const configStore = useConfigStore()
  const { config } = storeToRefs(configStore)
  
  // 响应式的字体配置
  const fontFamily = computed(() => {
    const fonts: string[] = []
    if (config.value.fontFamilyEN) fonts.push(config.value.fontFamilyEN)
    if (config.value.fontFamilyCN) fonts.push(config.value.fontFamilyCN)
    fonts.push('system-ui', 'sans-serif')
    return fonts.join(', ')
  })

  return {
    theme,
    fontFamily,
    getTooltipPosition,
  }
}
