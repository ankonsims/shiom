pnpm tauri dev<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { appDataDir, join } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import { BaseDirectory, exists, readTextFile, remove } from '@tauri-apps/plugin-fs'
import { debug, error, info } from '@tauri-apps/plugin-log'
import { relaunch } from '@tauri-apps/plugin-process'
import { compare } from 'compare-versions'
import { db } from '@/modules/database'
import type { Migration } from '@/stores/useExportStore'

const props = defineProps<{
  visible: boolean
}>()

const { visible: visibleVModel } = useVModels(props)
const notify = useNotify()
const { t } = useI18n()

const configStore = useConfigStore()
const exportStore = useExportStore()

const { config } = storeToRefs(configStore)
const { exporting } = storeToRefs(exportStore)

// 定时导出相关
const count = ref(1)
const span = ref<'day' | 'week' | 'month'>('week')

const periodOptions = computed(() => [
  {
    title: t('config.export.period.day'),
    value: 'day',
  },
  {
    title: t('config.export.period.week'),
    value: 'week',
  },
  {
    title: t('config.export.period.month'),
    value: 'month',
  },
])

async function openScheduledExportDirectoryDialog() {
  const selected = await open({
    directory: true,
  })
  if (selected)
    config.value.scheduledExportPath = selected
}

function transformDuration(duration: number) {
  const day = calcDuration(1, 'day')
  const week = calcDuration(1, 'week')
  const month = calcDuration(1, 'month')
  if (duration >= month) {
    return {
      count: duration / month, span: 'month' as const,
    }
  }

  if (duration >= week) {
    return {
      count: duration / week, span: 'week' as const,
    }
  }

  return {
    count: duration / day, span: 'day' as const,
  }
}

watch([count, span], ([c, s]) => {
  if (typeof c == 'number' && !isNaN(c))
    config.value.scheduledExportPeriod = calcDuration(c, s)
})

watch(() => config.value.scheduledExport, (v) => {
  if (!v)
    config.value.scheduledExportPath = ''
})

function initScheduledExport() {
  const { count: c, span: s } = transformDuration(config.value.scheduledExportPeriod)
  count.value = c
  span.value = s
}

initScheduledExport()

const importing = ref(false)
const relaunching = ref(false)
const migrating = ref(false)

// 使用公共的 schema 检查函数
import { ensureDatabaseSchema } from '@/modules/database/schema'

/**
 * 统一的数据导入处理
 */
async function handleImport() {
  const selected = await open()
  if (!selected)
    return

  const dest = await appDataDir()
  const verifyDest = await join(dest, MIGRATION_FOLDER)
  importing.value = true

  await suspendApp()
  let migration: Migration
  
  try {
    // 1. 解压到临时目录进行验证
    await invoke('decompress', {
      target: selected,
      dest: verifyDest,
    })
    
    // 2. 验证有 data.db 文件
    const dbPath = await join(verifyDest, 'data.db')
    const hasDb = await exists(dbPath)
    if (!hasDb) {
      throw t('importExport.verify.noDatabase')
    }
    
    // 3. 验证 migration.json
    migration = await verifyMigrationFile()
    
    // 4. 清理临时目录
    await remove(verifyDest, {
      recursive: true,
    })
    
    // 5. 正式解压到目标目录
    await invoke('decompress', {
      target: selected,
      dest,
    })
  }
  catch (e) {
    error(`import error:${e}`)
    notify.error({
      text: e as any,
    })
    importing.value = false
    await resumeApp()
    return
  }
  
  // 6. 更新资源路径和确保 schema 兼容
  try {
    await resumeApp()
    await updateAssetPath(migration.base)
    
    // 7. 检查并升级数据库 schema
    migrating.value = true
    debug(`[ImportExport] Checking database schema compatibility`)
    await ensureDatabaseSchema()
    
    // 8. 修复 migration checksum（确保与当前版本匹配）
    debug(`[ImportExport] Fixing migration checksums`)
    await invoke('fix_migration_checksums')
    
    migrating.value = false
  }
  catch (e) {
    error(`post-import error:${e}`)
    notify.error({
      text: e as any,
    })
    importing.value = false
    migrating.value = false
    return
  }
  
  importing.value = false
  notify.success({})
  visibleVModel.value = false
  
  // 开发模式下刷新页面，生产模式下重启应用
  if (isDev) {
    info('[ImportExport] Dev mode: reloading page')
    await sleep(500)
    window.location.reload()
    return
  }
  
  relaunching.value = true
  await sleep(3000)
  await relaunch()
}

async function handleExport() {
  const selected = await open({
    directory: true,
  })
  if (!selected)
    return

  await exportStore.handleExport(selected)
}

async function verifyMigrationFile() {
  const file = `${MIGRATION_FOLDER}/${MIGRATION_FILENAME}`
  const has = await exists(file, { baseDir: BaseDirectory.AppData })
  if (!has)
    throw t('importExport.verify.noMigration')

  const migration: Migration = JSON.parse(await readTextFile(file, { baseDir: BaseDirectory.AppData }))

  if (compare(migration.version, config.value.version, '>')) {
    throw t('importExport.verify.version', {
      source: migration.version,
      version: config.value.version,
    })
  }

  return migration
}

async function updateAssetPath(base: string) {
  const dir = await appDataDir()
  if (base == dir)
    return

  const source = encodeURIComponent(base)
  const target = encodeURIComponent(dir)
  db.execute(`UPDATE program set icon = REPLACE(icon, '${source}', '${target}')`)
  db.execute(`UPDATE moment set content = REPLACE(content, '${source}', '${target}')`)
}
</script>

<template>
  <advanced-dialog v-model:visible="visibleVModel" :title="$t('titleBar.preference.importExport')" class="w-[500px]!">
    <v-card-text>
      <!-- 手动导入导出 -->
      <div class="mb-4">{{ $t('importExport.tip') }}</div>
      <div class="flex gap-2 mb-6">
        <v-btn :loading="importing || migrating" color="primary" variant="outlined" @click="handleImport">
          {{ migrating ? $t('importExport.migrating') : $t('importExport.import') }}
        </v-btn>
        <v-spacer />
        <v-btn :loading="exporting" color="primary" @click="handleExport">
          {{ $t('importExport.export') }}
        </v-btn>
      </div>
      
      <v-divider class="mb-4" />
      
      <!-- 定时导出设置 -->
      <v-list lines="two" class="py-0!">
        <v-list-item class="px-0!">
          <v-list-item-title>{{ $t('config.scheduledExport') }}</v-list-item-title>
          <template #append>
            <v-list-item-action>
              <v-checkbox-btn v-model="config.scheduledExport" />
            </v-list-item-action>
          </template>
        </v-list-item>
        <template v-if="config.scheduledExport">
          <v-list-item class="px-0!">
            <v-list-item-title>{{ $t('config.scheduledExportPath') }}</v-list-item-title>
            <v-text-field
              class="w-full py-2" :model-value="config.scheduledExportPath" hide-details readonly
              density="comfortable" variant="outlined" :placeholder="$t('config.desc.scheduledExportPath')"
              @click="openScheduledExportDirectoryDialog"
            >
              <v-tooltip
                v-if="config.scheduledExportPath" :text="config.scheduledExportPath" location="bottom"
                activator="parent"
              />
            </v-text-field>
          </v-list-item>
          <v-list-item class="px-0!">
            <v-list-item-title>{{ $t('config.scheduledExportPeriod') }}</v-list-item-title>
            <div flex py-2 space-x-4>
              <v-number-input
                v-model="count" hide-details variant="outlined" reverse control-variant="stacked"
                density="comfortable" :min="1"
              />
              <v-select
                v-model="span" :items="periodOptions" hide-details color="primary" variant="outlined"
                density="comfortable"
              />
            </div>
          </v-list-item>
        </template>
      </v-list>
    </v-card-text>
  </advanced-dialog>
  <advanced-dialog :visible="relaunching" :title="$t('modal.prompt')" persistent>
    <v-card-text mb-4>
      {{ $t('importExport.relaunch') }}
    </v-card-text>
  </advanced-dialog>
</template>
