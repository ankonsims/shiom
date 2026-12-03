import { sql } from 'kysely'
import type { Program as PluginProgram } from 'tauri-plugin-shion-watcher-api'

import type { Program as TransformProgram } from '../transform-types'
import { Model, get, set } from './model'
import { upload } from '@/modules/upload'

export class Program extends Model<TransformProgram> {
  table = 'program' as const

  transactionInsert(@set value: PluginProgram) {
    return this.transaction().execute(async (trx) => {
      const { name, path, icon } = value
      const color = randomColor()
      
      // 检查是否是社交软件，社交软件默认不记录和显示窗口标题（保护隐私）
      const isSocialApp = this.isSocialApplication(name, path)
      
      const { lastInsertId } = await trx.program.insert({
        name,
        path,
        icon: '',
        color,
        platform: PLATFORM,
        useTitle: isSocialApp ? 0 : 1,  // 社交软件默认不记录标题
        showTitle: isSocialApp ? 0 : 1, // 社交软件默认不显示标题
      })
      const asset = await upload(`${name}.png`, new Uint8Array(icon as any))
      await trx.program.update(lastInsertId, {
        sort: lastInsertId,
        icon: asset,
      })
    })
  }

  removeRelation(id: number) {
    return this.transaction().execute(async (trx) => {
      await trx.program.remove(id)
      await trx.activity.removeBy({
        programId: id,
      })
    })
  }

  batchRemoveRelation(idList: number[]) {
    return this.transaction().execute(trx => Promise.all(idList.map(id => trx.program.removeRelation(id))))
  }

  /**
   * 检查是否是社交/通讯软件（这类软件默认不记录窗口标题以保护隐私）
   */
  private isSocialApplication(name: string, path: string): boolean {
    const lowerName = name.toLowerCase()
    const lowerPath = path.toLowerCase()
    
    // 社交/通讯软件关键词列表
    const socialKeywords = [
      // 微信
      'wechat', 'weixin', '微信',
      // QQ
      'qq.exe', 'qqnt', 'tim',
      // 飞书
      'feishu', 'lark', '飞书',
      // 钉钉
      'dingtalk', '钉钉',
      // 企业微信
      'wxwork', '企业微信',
      // Telegram
      'telegram',
      // WhatsApp
      'whatsapp',
      // Discord
      'discord',
      // Slack
      'slack',
      // Skype
      'skype',
      // Teams
      'teams',
      // Signal
      'signal',
      // Line
      'line.exe',
      // 旺旺
      'aliwangwang', '阿里旺旺',
      // 陌陌
      'momo', '陌陌',
      // 探探
      'tantan', '探探',
      // 邮件客户端
      'outlook', 'foxmail', 'thunderbird', 'mailmaster', '网易邮箱',
    ]
    
    for (const keyword of socialKeywords) {
      if (lowerName.includes(keyword) || lowerPath.includes(keyword)) {
        return true
      }
    }
    
    return false
  }

  @get()
  select(value?: { id?: number; start?: number; end?: number; orderByTotalTime?: boolean; limit?: number; onlyTotalTime?: boolean; hidden?: boolean }) {
    let query = this.selectByLooseType(value)
    if (value?.start)
      query = query.where('end', '>', value.start)
    if (value?.end)
      query = query.where('start', '<', value.end)
    if (typeof value?.hidden === 'boolean')
      query = query.where('hidden', '=', value?.hidden ? 1 : 0)
    if (value?.limit)
      query = query.limit(value.limit)
    const totalTime = sql<number>`ifnull(sum(a.end - a.start), 0)`.as('totalTime')

    return query
      .select(
        value?.onlyTotalTime
          ? [
              totalTime,

            ]
          : [
              'program.id',
              'program.color',
              'program.icon',
              'program.name',
              'program.path',
              'program.sort',
              'program.hidden',
              'program.useTitle',
              'program.showTitle',
              'program.filterRules',
              'program.platform',
              'program.deletedAt',
              'program.createdAt',
              'program.updatedAt',
              totalTime,
            ])
      .leftJoin('activity as a', join => join.onRef('a.programId', '=', 'program.id').on('a.deletedAt', '=', 0))
      .groupBy('program.id')
      .orderBy(value?.orderByTotalTime ? ['totalTime desc'] : ['program.sort'])
  }

  @get()
  selectDimension(value?: { id?: number }) {
    const query = this.selectByLooseType(value)
    return query
      .select([
        'program.id as programId',
        'dimension.id as dimensionId',
        'dimension.name',
        'dimension.color',
      ])
      .innerJoin('dimensionProgram', join =>
        join.onRef('program.id', '=', 'dimensionProgram.programId').on('dimensionProgram.deletedAt', '=', 0),
      )
      .innerJoin('dimension', join =>
        join.onRef('dimensionProgram.dimensionId', '=', 'dimension.id').on('dimension.deletedAt', '=', 0),
      )
      .orderBy(['program.sort'])
  }
}
