import { isSameDay } from 'date-fns'

import type { TimeblockEventNode, TimeblockNode } from './types'

interface TimeblockNodeWithName extends TimeblockNode {
  compressGroupId?: string
}

interface TimeblockEventNodeWithName extends TimeblockEventNode {
  compressGroupId?: string
}

export class Pool {
  #grid: TimeblockNodeWithName[][] = []
  #current: TimeblockNodeWithName[] = []
  #start = 0
  #end = 0

  add(node: TimeblockNodeWithName) {
    if (this.#start == 0 && this.#end == 0) {
      this.#start = node.start
      this.#end = node.canvasEnd
      this.#current.push(node)
      return
    }
    if (this.#overlap(node)) {
      this.#start = Math.min(this.#start, node.start)
      this.#end = Math.max(this.#end, node.canvasEnd)
      this.#current.push(node)
    }
    else {
      this.#clear()
      this.add(node)
    }
  }

  calcLayout() {
    this.#clear()
    return this.#grid.flatMap(list => this.#calcList(list))
  }

  #clear() {
    this.#grid.push(this.#current)
    this.#current = []
    this.#start = 0
    this.#end = 0
  }

  // 检查两个时间块是否时间重叠
  // 如果是同一个程序，使用实际 end 时间判断；否则使用 canvasEnd 判断
  #isTimeOverlap(a: TimeblockNodeWithName, b: TimeblockNodeWithName): boolean {
    const sameGroup = a.compressGroupId && a.compressGroupId === b.compressGroupId
    if (sameGroup) {
      // 同一程序：使用实际时间判断，允许它们在同一列
      return a.start < b.end && b.start < a.end
    }
    // 不同程序：使用 canvasEnd 判断，避免视觉重叠
    return a.start < b.canvasEnd && b.start < a.canvasEnd
  }

  #calcList(list: TimeblockNodeWithName[]): TimeblockEventNodeWithName[] {
    if (list.length == 0) {
      return []
    }

    if (list.length == 1) {
      return list.map(node => ({
        ...node,
        parallelCount: 1,
        parallelLine: 1,
      }))
    }

    // 使用贪心算法分配列，优先让相同程序的块在同一列
    // columns[i] 表示第 i 列中的时间块列表
    const columns: TimeblockNodeWithName[][] = []
    // 追踪每个 groupId 优先使用的列
    const groupPreferredColumn = new Map<string, number>()

    // 按开始时间排序
    const sortedList = [...list].sort((a, b) => a.start - b.start)

    for (const node of sortedList) {
      let assignedColumn = -1
      const groupId = node.compressGroupId

      // 1. 优先使用该 groupId 之前使用过的列（如果不冲突）
      if (groupId && groupPreferredColumn.has(groupId)) {
        const preferredCol = groupPreferredColumn.get(groupId)!
        if (preferredCol < columns.length) {
          const hasConflict = columns[preferredCol].some(n => this.#isTimeOverlap(n, node))
          if (!hasConflict) {
            assignedColumn = preferredCol
          }
        }
      }

      // 2. 如果优先列有冲突，查找其他有相同 groupId 且不冲突的列
      if (assignedColumn === -1 && groupId) {
        for (let i = 0; i < columns.length; i++) {
          const column = columns[i]
          const hasSameGroup = column.some(n => n.compressGroupId === groupId)
          if (hasSameGroup) {
            const hasConflict = column.some(n => this.#isTimeOverlap(n, node))
            if (!hasConflict) {
              assignedColumn = i
              break
            }
          }
        }
      }

      // 3. 如果没有同 groupId 的可用列，找任意一个不冲突的空列或列
      if (assignedColumn === -1) {
        // 优先找完全空的列或者没有其他 group 占用的列
        for (let i = 0; i < columns.length; i++) {
          const column = columns[i]
          const hasConflict = column.some(n => this.#isTimeOverlap(n, node))
          if (!hasConflict) {
            assignedColumn = i
            break
          }
        }
      }

      // 4. 如果所有列都有冲突，创建新列
      if (assignedColumn === -1) {
        assignedColumn = columns.length
        columns.push([])
      }

      columns[assignedColumn].push(node)
      
      // 记录这个 groupId 使用的列，供后续同类块优先使用
      if (groupId) {
        groupPreferredColumn.set(groupId, assignedColumn)
      }
    }

    // 生成结果
    const result: TimeblockEventNodeWithName[] = []
    const parallelCount = columns.length

    for (let i = 0; i < columns.length; i++) {
      for (const node of columns[i]) {
        result.push({
          ...node,
          parallelCount,
          parallelLine: i + 1,
        })
      }
    }

    return result
  }

  #overlap(node: TimeblockNodeWithName) {
    // 排除隔天并列
    if (!isSameDay(node.start, this.#start))
      return false

    return (this.#start <= node.start && this.#end > node.start) || (this.#start < node.canvasEnd && this.#end > node.canvasEnd)
  }
}
