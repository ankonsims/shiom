/**
 * 热力图颜色生成工具
 * 
 * 参考 GitHub Contributions 配色方案
 * 使用预定义的高对比度颜色组，确保每个级别视觉区分明显
 */

import Color from 'color'

/**
 * GitHub 风格的预定义颜色组
 * 每组 4 个颜色：从浅到深（时间少 -> 时间多）
 * 这些颜色经过精心调试，确保在深色和浅色背景下都有良好的对比度
 */
const colorPalettes: Record<string, [string, string, string, string]> = {
  // 绿色 (GitHub 默认) - 色相 120-150
  green: ['#9be9a8', '#40c463', '#30a14e', '#216e39'],
  // 蓝色 - 色相 200-240
  blue: ['#79c0ff', '#388bfd', '#1f6feb', '#0d419d'],
  // 紫色 - 色相 260-310
  purple: ['#d2a8ff', '#a371f7', '#8957e5', '#6e40c9'],
  // 粉色/玫瑰 - 色相 310-345
  pink: ['#ffadd2', '#f778ba', '#db61a2', '#bf4b8a'],
  // 红色 - 色相 345-15
  red: ['#ffa198', '#f85149', '#da3633', '#b62324'],
  // 橙色 - 色相 15-45
  orange: ['#ffb77c', '#f0883e', '#d18616', '#9e6a03'],
  // 黄色 - 色相 45-70
  yellow: ['#f2cc60', '#d9a825', '#b08800', '#845306'],
  // 青色 - 色相 170-200
  cyan: ['#76e4f7', '#39c5cf', '#1b9aaa', '#0e7c86'],
}

/**
 * 根据输入颜色的色相，选择最接近的预定义颜色组
 */
function getNearestPalette(hue: number): [string, string, string, string] {
  const h = ((hue % 360) + 360) % 360
  
  // 根据色相选择最接近的颜色组
  if (h >= 345 || h < 15) return colorPalettes.red
  if (h >= 15 && h < 45) return colorPalettes.orange
  if (h >= 45 && h < 70) return colorPalettes.yellow
  if (h >= 70 && h < 150) return colorPalettes.green
  if (h >= 150 && h < 200) return colorPalettes.cyan
  if (h >= 200 && h < 260) return colorPalettes.blue
  if (h >= 260 && h < 310) return colorPalettes.purple
  return colorPalettes.pink // 310-345
}

/**
 * 为给定的基础颜色生成 4 级热力图颜色序列
 * 使用 GitHub 风格的预定义颜色组
 * @param baseColor 基础颜色（十六进制或任何 CSS 颜色格式）
 * @returns 4 个颜色的数组，从浅到深
 */
export function generateHeatmapColors(baseColor: string): [string, string, string, string] {
  try {
    const colorObj = Color(baseColor)
    const hue = colorObj.hue()
    return getNearestPalette(hue)
  } catch {
    // 解析失败时返回默认绿色
    return colorPalettes.green
  }
}

/**
 * 生成 ECharts visualMap 所需的 pieces 配置
 * @param baseColor 基础颜色
 * @param maxValue 最大值（毫秒）
 * @param emptyColor 空白格子颜色
 * @returns ECharts pieces 数组
 */
export function generateHeatmapPieces(
  baseColor: string,
  maxValue: number,
  emptyColor: string
): Array<{ lte?: number; gt?: number; color: string }> {
  const colors = generateHeatmapColors(baseColor)
  
  // 线性阈值比例
  const ratios = [0.25, 0.5, 0.75, 1]
  
  const pieces: Array<{ lte?: number; gt?: number; color: string }> = []
  
  // 空白等级
  pieces.push({ lte: 0, color: emptyColor })
  
  // 4 个颜色等级
  for (let i = 0; i < ratios.length; i++) {
    const threshold = ratios[i] * maxValue
    const prevThreshold = i === 0 ? 0 : ratios[i - 1] * maxValue
    
    if (i === ratios.length - 1) {
      pieces.push({ gt: prevThreshold, color: colors[i] })
    } else {
      pieces.push({ lte: threshold, color: colors[i] })
    }
  }
  
  return pieces
}
