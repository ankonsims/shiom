/** 标题及其持续时长 */
export interface TitleWithDuration {
  title: string
  duration: number
}

export interface TimeblockNode {
  start: number
  end: number
  name: string
  color: string
  canvasEnd: number
  compressGroupId?: string
  /** 活动标题列表（用于 tooltip 显示），按时长降序排序 */
  titles?: TitleWithDuration[]
  /** 程序 ID（用于点击跳转） */
  programId?: number
  /** 是否显示标题（来自 program.showTitle） */
  showTitle?: boolean
}

export interface TimeblockEventNode extends TimeblockNode {
  parallelCount: number
  parallelLine: number
}
