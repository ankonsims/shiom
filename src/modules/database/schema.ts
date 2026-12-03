import { debug, error, info } from '@tauri-apps/plugin-log'
import { db } from './index'

/**
 * 检查并执行必要的数据库 schema 升级
 * 确保旧版本数据库能够正常工作
 */
export async function ensureDatabaseSchema(): Promise<void> {
  try {
    // 检查 _prisma_migrations 表是否存在（旧版本特征）
    const prismaCheck = await db.select<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='_prisma_migrations'`,
    )

    if (prismaCheck.length > 0) {
      // 这是旧版本数据，需要删除 _prisma_migrations 表
      await db.execute(`DROP TABLE IF EXISTS _prisma_migrations`)
      debug(`[Schema] Dropped legacy _prisma_migrations table`)
    }

    // 检查并添加 hidden 列（v0.135 及之前版本可能没有）
    const planInfo = await db.select<{ name: string }[]>(`PRAGMA table_info(plan)`)
    const planColumns = planInfo.map(r => r.name)
    if (!planColumns.includes('hidden')) {
      await db.execute(`ALTER TABLE plan ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT 0`)
      debug(`[Schema] Added hidden column to plan`)
    }

    const labelInfo = await db.select<{ name: string }[]>(`PRAGMA table_info(label)`)
    const labelColumns = labelInfo.map(r => r.name)
    if (!labelColumns.includes('hidden')) {
      await db.execute(`ALTER TABLE label ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT 0`)
      debug(`[Schema] Added hidden column to label`)
    }

    const programInfo = await db.select<{ name: string }[]>(`PRAGMA table_info(program)`)
    const programColumns = programInfo.map(r => r.name)
    if (!programColumns.includes('hidden')) {
      await db.execute(`ALTER TABLE program ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT 0`)
      debug(`[Schema] Added hidden column to program`)
    }

    // 检查并添加 use_title 列（v0.15.1 新增）
    if (!programColumns.includes('use_title')) {
      await db.execute(`ALTER TABLE program ADD COLUMN use_title INTEGER DEFAULT 1`)
      debug(`[Schema] Added use_title column to program`)
    }

    // 检查并添加 show_title 列（v0.15.1 新增）
    if (!programColumns.includes('show_title')) {
      await db.execute(`ALTER TABLE program ADD COLUMN show_title INTEGER DEFAULT 1`)
      debug(`[Schema] Added show_title column to program`)
    }

    // 检查并添加 filter_rules 列（v0.15.2 新增）
    if (!programColumns.includes('filter_rules')) {
      await db.execute(`ALTER TABLE program ADD COLUMN filter_rules TEXT DEFAULT ''`)
      debug(`[Schema] Added filter_rules column to program`)
    }

    // 检查并添加 activity.title 列（v0.15.1 新增）
    const activityInfo = await db.select<{ name: string }[]>(`PRAGMA table_info(activity)`)
    const activityColumns = activityInfo.map(r => r.name)
    if (!activityColumns.includes('title')) {
      await db.execute(`ALTER TABLE activity ADD COLUMN title TEXT DEFAULT ''`)
      debug(`[Schema] Added title column to activity`)
    }

    info(`[Schema] Database schema check completed`)
  }
  catch (e) {
    error(`[Schema] Schema upgrade failed: ${e}`)
    throw e
  }
}
