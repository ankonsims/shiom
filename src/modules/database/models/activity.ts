import { type Kysely, sql } from 'kysely'
import { jsonBuildObject } from 'kysely/helpers/sqlite'

import type { DB, Activity as TransformActivity } from '../transform-types'
import { Model, get, injectModel } from './model'
import { Program } from './program'

@injectModel({
  relation: {
    program: Program,
  },
})
export class Activity extends Model<TransformActivity> {
  table = 'activity' as const

  #program: Program

  constructor(kysely: Kysely<DB>, program: Program) {
    super(kysely)
    this.#program = program
  }

  removeBy(value: { programId?: number }) {
    let query = this.baseRemove()
    if (value.programId)
      query = query.where('programId', '=', value.programId)

    return query
  }

  @get()
  select(value?: { id?: number; start?: number; end?: number; programId?: number; programIdList?: number[]; titleList?: string[]; titlePairs?: Array<{ programId: number; title: string }> }) {
    let query = this.kysely.with('p', () => this.#program.select()).selectFrom(['activity', 'p']).where('activity.deletedAt', '=', 0)
    if (value?.id)
      query = query.where('activity.id', '=', value.id)
    if (value?.start)
      query = query.where('end', '>', value.start)
    if (value?.end)
      query = query.where('start', '<', value.end)
    if (value?.programId)
      query = query.where('programId', '=', value.programId)
    if (value?.titleList && value.titleList.length > 0)
      query = query.where('title', 'in', value.titleList)
    
    // 处理 programIdList 和 titlePairs 的组合逻辑
    // 逻辑：选中窗口的软件只显示选择的窗口，不选择指定窗口的软件显示所有窗口
    if (value?.programIdList && value.programIdList.length > 0) {
      if (value?.titlePairs && value.titlePairs.length > 0) {
        // 获取有配置窗口的程序 ID
        const programsWithTitles = new Set(value.titlePairs.map(p => p.programId))
        // 获取没有配置窗口的程序 ID
        const programsWithoutTitles = value.programIdList.filter(id => !programsWithTitles.has(id))
        
        query = query.where(eb => 
          eb.or([
            // 1. 匹配 titlePairs 的活动（有配置窗口的程序只显示配置的窗口）
            ...value.titlePairs!.map(pair => 
              eb.and([
                eb('programId', '=', pair.programId),
                eb('title', '=', pair.title),
              ])
            ),
            // 2. 没有配置窗口的程序显示所有活动
            ...(programsWithoutTitles.length > 0 
              ? [eb('programId', 'in', programsWithoutTitles)]
              : []
            ),
          ])
        )
      } else {
        // 没有 titlePairs，只按 programIdList 过滤
        query = query.where('programId', 'in', value.programIdList)
      }
    } else if (value?.titlePairs && value.titlePairs.length > 0) {
      // 只有 titlePairs，没有 programIdList（兼容旧逻辑）
      query = query.where(eb => 
        eb.or(value.titlePairs!.map(pair => 
          eb.and([
            eb('programId', '=', pair.programId),
            eb('title', '=', pair.title),
          ])
        ))
      )
    }

    return query.select(eb =>
      jsonBuildObject({
        id: eb.ref('p.id'),
        color: eb.ref('p.color'),
        icon: eb.ref('p.icon'),
        name: eb.ref('p.name'),
        path: eb.ref('p.path'),
        sort: eb.ref('p.sort'),
        hidden: eb.ref('p.hidden'),
        useTitle: eb.ref('p.useTitle'),
        showTitle: eb.ref('p.showTitle'),
        filterRules: eb.ref('p.filterRules'),
        deletedAt: eb.ref('p.deletedAt'),
        createdAt: eb.ref('p.createdAt'),
        updatedAt: eb.ref('p.updatedAt'),
        totalTime: eb.ref('p.totalTime'),
      }).as('program'),
    ).selectAll(this.table).whereRef('activity.programId', '=', 'p.id')
  }

  @get()
  selectByDimension(value: { start: number; end: number; dimensionId: number }) {
    const { start, end, dimensionId } = value
    return this.transaction().execute(trx => trx.dimensionProgram.select({
      dimensionId,
    })
      .then(list => list.map(i => i.programId))
      .then(idList => trx.activity.select({
        start,
        end,
        programIdList: idList,
      })))
  }

  // 获取所有独特的窗口标题（按程序分组）
  // 使用 @get() 而不是 @get(false)，这样会自动进行 camelCase 转换
  @get()
  selectDistinctTitles(value?: { programId?: number; programIdList?: number[] }) {
    // 按最近出现时间和总持续时间排序
    // 权重计算：最近出现时间（天数）* 1 + 总持续时间（小时）* 2
    // 越新、持续时间越长的排在前面
    let query = this.kysely
      .selectFrom('activity')
      .where('deletedAt', '=', 0)
      .where('title', '!=', '')
      .select(['programId', 'title'])
      .select(eb => eb.fn.max('end').as('lastSeen'))
      .select(sql<number>`sum(end - start)`.as('totalDuration'))
      .groupBy(['programId', 'title'])
      .orderBy('lastSeen', 'desc')
      .orderBy('totalDuration', 'desc')
    
    if (value?.programId)
      query = query.where('programId', '=', value.programId)
    if (value?.programIdList && value.programIdList.length > 0)
      query = query.where('programId', 'in', value.programIdList)
    
    return query
  }

  // 搜索标题（分页）
  @get()
  searchByTitle(value: { keyword: string; page?: number; size?: number }) {
    let query = this.kysely.with('p', () => this.#program.select()).selectFrom(['activity', 'p'])
      .where('activity.deletedAt', '=', 0)
      .where('activity.title', 'like', `%${value.keyword}%`)
      .whereRef('activity.programId', '=', 'p.id')
      .orderBy('activity.start', 'desc')

    if (value?.page && value?.size)
      query = query.limit(value.size).offset((value.page - 1) * value.size)

    return query.select(eb =>
      jsonBuildObject({
        id: eb.ref('p.id'),
        color: eb.ref('p.color'),
        icon: eb.ref('p.icon'),
        name: eb.ref('p.name'),
        path: eb.ref('p.path'),
        totalTime: eb.ref('p.totalTime'),
      }).as('program'),
    ).selectAll(this.table)
  }

  // 搜索标题计数
  @get()
  countByTitle(value: { keyword: string }) {
    return this.kysely
      .selectFrom('activity')
      .where('deletedAt', '=', 0)
      .where('title', 'like', `%${value.keyword}%`)
      .select(eb => eb.fn.countAll<number>().as('count'))
  }

  // 分页搜索标题
  paginationSearchByTitle(value: { keyword: string; page: number; size: number }) {
    return this.transaction().execute(async (trx) => {
      const [{ count }] = await trx.activity.countByTitle({ keyword: value.keyword })
      const list = await trx.activity.searchByTitle(value)
      return { list, count }
    })
  }

  // 查询未匹配的浏览器 Activity（有 originalTitle 但没有 url）
  // 包括已有 [站点名] 前缀但没有 URL 的记录（硬规则匹配的）
  @get()
  selectUnmatchedBrowser(value: { programIdList: number[]; limit?: number }) {
    let query = this.kysely
      .selectFrom('activity')
      .where('deletedAt', '=', 0)
      .where('programId', 'in', value.programIdList)
      .where('originalTitle', 'is not', null)
      .where('originalTitle', '!=', '')
      .where(eb => eb.or([
        eb('url', 'is', null),
        eb('url', '=', ''),
      ]))
      .selectAll()
      .orderBy('start', 'desc')
    
    if (value.limit)
      query = query.limit(value.limit)
    
    return query
  }

  // 批量更新 Activity 的 title、originalTitle 和 url
  batchUpdateTitleAndUrl(value: Array<{ id: number; title?: string; originalTitle?: string; url?: string }>) {
    return this.transaction().execute(trx => 
      Promise.all(value.map(item => 
        trx.activity.update(item.id, {
          ...(item.title !== undefined && { title: item.title }),
          ...(item.originalTitle !== undefined && { originalTitle: item.originalTitle }),
          ...(item.url !== undefined && { url: item.url }),
        })
      ))
    )
  }

  // 获取所有独特的前缀（从标题中提取 [xxx] 格式）
  // 用于前缀分组统计
  @get()
  selectDistinctPrefixes(value?: { programIdList?: number[] }) {
    // 使用 SQL 提取 [xxx] 前缀
    // SQLite 不支持正则，使用 substr 和 instr 来提取
    let query = this.kysely
      .selectFrom('activity')
      .where('deletedAt', '=', 0)
      .where('title', 'like', '[%]%')  // 只选择有 [xxx] 前缀的标题
      .select(sql<string>`substr(title, 2, instr(title, ']') - 2)`.as('prefix'))
      .select(eb => eb.fn.count<number>('id').as('count'))
      .select(sql<number>`sum(end - start)`.as('totalDuration'))
      .groupBy(sql`substr(title, 2, instr(title, ']') - 2)`)
      .having(sql`substr(title, 2, instr(title, ']') - 2)`, '!=', '')
      .orderBy('totalDuration', 'desc')
    
    if (value?.programIdList && value.programIdList.length > 0)
      query = query.where('programId', 'in', value.programIdList)
    
    return query
  }
}
