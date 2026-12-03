import type { ObsidianNote } from '@/hooks/useObsidian'
import type { SelectActivity, SelectHistory, SelectNote, SelectRemark } from '@/modules/database'

export type Replace<T, U extends { [K in keyof T]?: unknown }> = {
  [P in keyof T]: P extends keyof U ? U[P] : T[P];
}

export interface TimeLineNode {
  start: number
  end: number
  title: string
  color: string
  children?: TimeLineNodeItem[]
  type: 'note' | 'activity' | 'history' | 'remark' | 'moment'
  raw: SelectNote | SelectActivity | SelectHistory | SelectRemark | ObsidianNote
  // 合并显示时的多个标题（用于同一软件连续不同标题的情况）
  titles?: string[]
  // 合并显示时每个标题对应的 URL（用于浏览器 Activity 点击跳转）
  urls?: (string | null)[]
}

export interface TimeLineNodeItem {
  start: number
  end: number
  color: string
}

export interface TimeLineNodeCommonGraphData {
  title: string
  children: number
  totalTime: number
}

export interface TimeLineNodeGraphData {
  common: TimeLineNodeCommonGraphData
  type: TimeLineNode['type']
  raw: TimeLineNode['raw']
}

export interface NestedMenuItem {
  title: string
  value: string | number
  children?: Array<NestedMenuItem>
}

export type NestedMenuItemValue = NestedMenuItem['value']

export type Maybe<T> = T | null

export * from '@/components/modal/types'
