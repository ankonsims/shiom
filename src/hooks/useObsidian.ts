import { invoke } from '@tauri-apps/api/core'
import { db } from '@/modules/database'

export interface ObsidianNote extends ObsidianNoteResult {
  color: string
}

interface ObsidianNoteResult {
  name: string
  path: string
  created: number
  updated: number
  group: string
  groupId: number
}

export interface ObsidianGroup {
  name: string
  id: number
}

interface SearchItem {
  path: string
  matched: string
  target: 'content' | 'filename'
  metadata: {
    created: number
    updated: number
  }
}

// 注意：不使用缓存，确保每次都能获取最新的颜色设置
async function getObsidianProgramColor(): Promise<string> {
  try {
    // 查找名称包含 "Obsidian" 的程序
    const programs = await db.program.select()
    const obsidianProgram = programs.find(p => p.name.toLowerCase().includes('obsidian'))
    if (obsidianProgram) {
      return obsidianProgram.color
    }
  } catch (e) {
    console.error('Failed to get Obsidian program color:', e)
  }
  // 默认紫色（Obsidian 的品牌色）
  return '#9c27b0'
}

export function useObsidian() {
  const extensionStore = useExtensionStore()

  const { config: extensionConfig } = storeToRefs(extensionStore)

  async function getList(start: number, end: number, groupId?: number): Promise<Array<ObsidianNote>> {
    const color = await getObsidianProgramColor()
    return (await Promise.all(extensionConfig.value.obsidian.workspace.map(path =>
      invoke<Array<ObsidianNoteResult>>('read_obsidian', {
        path,
        createdKey: extensionConfig.value.obsidian.created,
        updatedKey: extensionConfig.value.obsidian.updated,
        start,
        end,
        groupId,
      })))).flat().map(i => ({
      ...i,
      color,
    }))
  }

  async function getGroupList() {
    return (await Promise.all(extensionConfig.value.obsidian.workspace.map(path =>
      invoke<Array<ObsidianGroup>>('get_obsidian_group', {
        path,
      })))).flat()
  }

  async function search(pattern: string, start?: number, end?: number) {
    return (await Promise.all(extensionConfig.value.obsidian.workspace.map(path =>
      invoke<Array<SearchItem>>('search_obsidian', {
        pattern,
        path,
        createdKey: extensionConfig.value.obsidian.created,
        updatedKey: extensionConfig.value.obsidian.updated,
        start,
        end,
      })))).flat()
  }

  return {
    getList,
    getGroupList,
    search,
    getObsidianProgramColor,
  }
}
