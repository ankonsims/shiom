<script setup lang="ts">
import type { Layout, LayoutItem } from 'grid-layout-plus'

import { db } from '@/modules/database'

defineOptions({
  name: 'index',
})
import type { InsertOverview, SelectDimension, SelectLabel, SelectOverview, SelectPlan, SelectProgram, UpdateOverview } from '@/modules/database'
import { WidgetType } from '@/modules/database/models/overview'
import Grid from '@/components/grid/Grid.vue'
import { type GridList } from '@/hooks/useGrid'
import { useConfirmModal } from '@/hooks/useConfirmModal'
import { refreshKey, refreshMode } from '@/hooks/usePageRefresh'

type OverviewForm = Pick<InsertOverview, 'type' | 'w' | 'h'> & { 
  category?: string
  vertical?: boolean
  programs?: number[]
  combinedName?: string
  color?: string
  timeRange?: string
  maxHours?: number
  showMarkerDetail?: boolean
  useTitle?: boolean  // 是否使用窗口标题进行统计
  // 自定义组合相关
  customPrograms?: number[]
  customTitles?: string[]
  customName?: string
  customPrefixes?: string[]  // 选择的前缀列表（浏览器网站）
  // 活跃状态热力图自定义标题
  activeStatusTitle?: string
}

const { t } = useI18n()
const { success } = useNotify()
const { parseFieldsError } = useDatabase()
const { open: openNoteCreate } = useNoteCreate()
const { onRefresh, refresh } = usePageRefresh()
const { xs } = useTailwindBreakpoints()
const confirm = useConfirmModal()

const selectedDate = ref(new Date())
const dateRefreshKey = ref(0) // 用于日期相关组件（柱状图、饼图）之间的同步刷新
const list = ref<GridList<SelectOverview>>([])

const { wrap } = useGrid(list)
const { column, col, count, safeColumn } = useGridColumn()

const isCreate = ref(true)

const gridItems = computed(() => {
  const safeLayout = list.value.map(({ id, x, y, w, h }) => ({
    i: id, x, y, w: safeColumn(w), h,
  }))
  return calculateLayout(sortByLocation(safeLayout), column.value)
})

const cardList = computed(() => list.value.map(({ id, type, data }) => ({
  id,
  type,
  data,
})))

function getContentPadding() {
  const pad = config.value.widgetPadding ?? 16
  const padTop = Math.max(pad - 8, 4)
  return {
    padding: `${pad}px`,
    paddingTop: `${padTop}px`,
  }
}

const { setUpdateId, handleUpdate } = buildUpdateFn()

const { open, close, setModelValue } = useFormModal<
  OverviewForm,
  {
    planList: Array<SelectPlan>
    labelList: Array<SelectLabel>
    programList: Array<SelectProgram>
    dimensionList: Array<SelectDimension>
    windowTitles: Array<{ programId: number; title: string }>
    prefixList: Array<{ prefix: string; count: number; totalDuration: number }>
  }
>
((model, modal) => {
  const categoryVisible = model.type == WidgetType.SINGLE_CATEGORY_BAR || model.type == WidgetType.TEXT_SUMMARY || model.type == WidgetType.SINGLE_CATEGORY_HEATMAP
  const programsVisible = model.type == WidgetType.COMBINED_HEATMAP
  const verticalVisible = model.type == WidgetType.SINGLE_CATEGORY_BAR || model.type == WidgetType.DAILY_ACTIVIRY || model.type == WidgetType.CUSTOM_COMBINED_BAR
  const colorVisible = model.type == WidgetType.COMBINED_HEATMAP || model.type == WidgetType.ACTIVE_STATUS_CALENDAR || model.type == WidgetType.CUSTOM_COMBINED_HEATMAP
  // 热力图时间范围选择已移除，统一使用自适应
  const timeRangeVisible = false
  // 活跃状态热力图的自定义标题
  const activeStatusTitleVisible = model.type == WidgetType.ACTIVE_STATUS_CALENDAR
  // 热力图类型（行数锁定为1）
  const isHeatmapType = model.type == WidgetType.ACTIVE_STATUS_CALENDAR || model.type == WidgetType.SINGLE_CATEGORY_HEATMAP || model.type == WidgetType.COMBINED_HEATMAP || model.type == WidgetType.CUSTOM_COMBINED_HEATMAP

  // 单热力图：始终显示详情选项
  const showDetailOptionsVisible = model.type == WidgetType.SINGLE_CATEGORY_HEATMAP
  
  // 自定义组合类型的可见性
  const customCombinedVisible = model.type == WidgetType.CUSTOM_COMBINED_HEATMAP || model.type == WidgetType.CUSTOM_COMBINED_BAR
  
  // 根据选择的软件动态获取窗口标题选项
  const selectedProgramIds = model.customPrograms || []
  const windowTitleItems = (modal.windowTitles || [])
    .filter(item => selectedProgramIds.length === 0 || selectedProgramIds.includes(item.programId))
    .map(item => {
      const programName = modal.programList?.find(p => p.id === item.programId)?.name || ''
      return {
        title: `${programName} - ${item.title}`,
        value: `${item.programId}:${item.title}`,
      }
    })
  
  // 检测选择的软件中是否包含浏览器
  const hasBrowserSelected = selectedProgramIds.some(id => {
    const program = modal.programList?.find(p => p.id === id)
    if (!program) return false
    const pathLower = program.path.toLowerCase()
    return pathLower.includes('chrome') || pathLower.includes('msedge') || pathLower.includes('edge') || pathLower.includes('firefox') || pathLower.includes('brave') || pathLower.includes('opera')
  })
  
  // 前缀选项（用于按前缀分组时选择特定前缀）
  const prefixItems = (modal.prefixList || []).map(item => ({
    title: `[${item.prefix}] (${Math.round(item.totalDuration / 3600000)}h)`,
    value: item.prefix,
  }))
  
  const categoryItems: Array<{
    title: string
    value: string
  }> = []
  if (modal.planList?.length) {
    categoryItems.push(...modal.planList?.map(i => ({
      title: `${t('widget.singleCategoryBar.plan')}/${i.name}`,
      value: `planId/${i.id}`,
    })))
  }
  if (modal.labelList?.length) {
    categoryItems.push(...modal.labelList?.map(i => ({
      title: `${t('widget.singleCategoryBar.label')}/${i.name}`,
      value: `labelId/${i.id}`,
    })))
  }
  if (modal.programList?.length) {
    categoryItems.push(...modal.programList?.map(i => ({
      title: `${t('widget.singleCategoryBar.program')}/${i.name}`,
      value: `programId/${i.id}`,
    })))
  }
  if (modal.dimensionList?.length) {
    categoryItems.push(...modal.dimensionList?.map(i => ({
      title: `${t('widget.singleCategoryBar.dimension')}/${i.name}`,
      value: `dimensionId/${i.id}`,
    })))
  }
  return {
    attrs: {
      title: isCreate.value ? t('overview.create') : t('overview.update'),
      form: {
        fields: [
          {
            type: 'select',
            key: 'type',
            label: t('widget.type'),
            props: {
              'items': [
                // 热力图类型
                { title: t(`widget.typeDesc.ACTIVE_STATUS_CALENDAR`), value: WidgetType.ACTIVE_STATUS_CALENDAR, props: { subtitle: t(`widget.subtitle.ACTIVE_STATUS_CALENDAR`) } },
                { title: t(`widget.typeDesc.SINGLE_CATEGORY_HEATMAP`), value: WidgetType.SINGLE_CATEGORY_HEATMAP, props: { subtitle: t(`widget.subtitle.SINGLE_CATEGORY_HEATMAP`) } },
                { title: t(`widget.typeDesc.COMBINED_HEATMAP`), value: WidgetType.COMBINED_HEATMAP, props: { subtitle: t(`widget.subtitle.COMBINED_HEATMAP`) } },
                { title: t(`widget.typeDesc.CUSTOM_COMBINED_HEATMAP`), value: WidgetType.CUSTOM_COMBINED_HEATMAP, props: { subtitle: t(`widget.subtitle.CUSTOM_COMBINED_HEATMAP`) } },
                // 分隔线
                { type: 'divider' },
                // 柱状图类型
                { title: t(`widget.typeDesc.SINGLE_CATEGORY_BAR`), value: WidgetType.SINGLE_CATEGORY_BAR, props: { subtitle: t(`widget.subtitle.SINGLE_CATEGORY_BAR`) } },
                { title: t(`widget.typeDesc.DAILY_ACTIVIRY`), value: WidgetType.DAILY_ACTIVIRY, props: { subtitle: t(`widget.subtitle.DAILY_ACTIVIRY`) } },
                { title: t(`widget.typeDesc.CUSTOM_COMBINED_BAR`), value: WidgetType.CUSTOM_COMBINED_BAR, props: { subtitle: t(`widget.subtitle.CUSTOM_COMBINED_BAR`) } },
                // 分隔线
                { type: 'divider' },
                // 饼图类型
                { title: t(`widget.typeDesc.RECENT_ACTIVIRY_PIE`), value: WidgetType.RECENT_ACTIVIRY_PIE, props: { subtitle: t(`widget.subtitle.RECENT_ACTIVIRY_PIE`) } },
                { title: t(`widget.typeDesc.TODAY_ACTIVITY_PIE`), value: WidgetType.TODAY_ACTIVITY_PIE, props: { subtitle: t(`widget.subtitle.TODAY_ACTIVITY_PIE`) } },
                // 分隔线
                { type: 'divider' },
                // 文本类型
                { title: t(`widget.typeDesc.TEXT_SUMMARY`), value: WidgetType.TEXT_SUMMARY, props: { subtitle: t(`widget.subtitle.TEXT_SUMMARY`) } },
              ],
              'onUpdate:modelValue': (v) => {
                // 总热力图：默认2列1行
                if (v == WidgetType.ACTIVE_STATUS_CALENDAR) {
                  setModelValue({
                    w: col(2),
                    h: 1,
                  })
                }
                // 其他热力图：默认1列1行
                else if (v == WidgetType.SINGLE_CATEGORY_HEATMAP || v == WidgetType.COMBINED_HEATMAP || v == WidgetType.CUSTOM_COMBINED_HEATMAP) {
                  setModelValue({
                    w: col(1),
                    h: 1,
                  })
                }
                // 活跃柱状图：默认2列1行
                else if (v == WidgetType.DAILY_ACTIVIRY) {
                  setModelValue({
                    w: col(2),
                    h: 1,
                  })
                }
                else if (v == WidgetType.RECENT_ACTIVIRY_PIE) {
                  setModelValue({
                    w: col(1),
                    h: 2,
                  })
                }
                else if (v == WidgetType.TODAY_ACTIVITY_PIE) {
                  setModelValue({
                    w: col(1),
                    h: 2,
                  })
                }
              },
            },
          },
          {
            type: 'select',
            key: 'w',
            label: t('widget.column'),
            props: {
              items: new Array(count(column.value)).fill(0).map((_, i) => i + 1).map(i => ({
                title: i,
                value: col(i),
              })),
              disabled: model.type == WidgetType.RECENT_ACTIVIRY_PIE || model.type == WidgetType.TODAY_ACTIVITY_PIE,
            },
          },
          {
            type: 'select',
            key: 'h',
            label: t('widget.row'),
            props: {
              items: [1, 2, 3],
              // 热力图和饼图的行数锁定
              disabled: isHeatmapType || model.type == WidgetType.RECENT_ACTIVIRY_PIE || model.type == WidgetType.TODAY_ACTIVITY_PIE,
            },
          },
          {
            type: 'autocomplete',
            key: 'category',
            label: t('widget.singleCategoryBar.table'),
            visible: categoryVisible,
            props: {
              items: categoryItems,
            },
          },
          {
            type: 'autocomplete',
            key: 'programs',
            label: t('widget.combinedHeatmap.programs'),
            visible: programsVisible,
            props: {
              items: modal.programList?.map(i => ({ title: i.name, value: i.id })),
              multiple: true,
            },
          },
          {
            type: 'textField',
            key: 'combinedName',
            label: t('widget.combinedHeatmap.name'),
            visible: programsVisible,
          },
          {
            type: 'checkbox',
            key: 'vertical',
            label: t('widget.singleCategoryBar.vertical'),
            visible: verticalVisible,
          },
          {
            type: 'colorPicker',
            key: 'color',
            label: t('plan.color'),
            visible: colorVisible,
          },
          {
            type: 'textField',
            key: 'activeStatusTitle',
            label: t('widget.customCombined.name'),
            visible: activeStatusTitleVisible,
          },
          {
            type: 'select',
            key: 'timeRange',
            label: t('widget.heatmap.timeRange'),
            visible: timeRangeVisible,
            props: {
              items: [
                { title: t('widget.heatmap.timeRangeOptions.auto'), value: 'auto' },
                { title: t('widget.heatmap.timeRangeOptions.month1'), value: 'month1' },
                { title: t('widget.heatmap.timeRangeOptions.month3'), value: 'month3' },
                { title: t('widget.heatmap.timeRangeOptions.month6'), value: 'month6' },
                { title: t('widget.heatmap.timeRangeOptions.year1'), value: 'year1' },
              ],
            },
          },

          {
            type: 'checkbox',
            key: 'showMarkerDetail',
            label: t('widget.heatmap.showDetail'),
            visible: showDetailOptionsVisible,
            props: {
              hint: t('widget.heatmap.showDetailHint'),
              persistentHint: true,
            },
          },
          {
            type: 'checkbox',
            key: 'useTitle',
            label: t('widget.heatmap.useTitle'),
            visible: showDetailOptionsVisible,
            props: {
              hint: t('widget.heatmap.useTitleHint'),
              persistentHint: true,
            },
          },
          // 自定义组合相关字段
          {
            type: 'autocomplete',
            key: 'customPrograms',
            label: t('widget.customCombined.programs'),
            visible: customCombinedVisible,
            props: {
              items: modal.programList?.map(i => ({ title: i.name, value: i.id })),
              multiple: true,
              hint: t('widget.customCombined.programsHint'),
              persistentHint: true,
              'onUpdate:modelValue': (newPrograms: number[]) => {
                // 当软件选择变化时，过滤掉不属于已选软件的窗口
                if (model.customTitles?.length) {
                  const filteredTitles = model.customTitles.filter(titleValue => {
                    const programId = parseInt(titleValue.split(':')[0])
                    return newPrograms.length === 0 || newPrograms.includes(programId)
                  })
                  if (filteredTitles.length !== model.customTitles.length) {
                    setModelValue({ customTitles: filteredTitles })
                  }
                }
              },
            },
          },
          {
            type: 'autocomplete',
            key: 'customTitles',
            label: t('widget.customCombined.windows'),
            visible: customCombinedVisible,
            props: {
              items: windowTitleItems,
              multiple: true,
              hint: t('widget.customCombined.windowsHint'),
              persistentHint: true,
              clearable: true,
              chips: true,
              closableChips: true,
              menuProps: { 
                maxHeight: 400,
                maxWidth: 550,
                minWidth: 550,
                location: 'top',  // 下拉菜单向上弹出，避免遮挡下方输入框
              },
              itemProps: (item: any) => ({
                title: item.title,
                style: 'max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
              }),
            },
          },
          {
            type: 'autocomplete',
            key: 'customPrefixes',
            label: t('widget.customCombined.selectPrefixes'),
            visible: customCombinedVisible && hasBrowserSelected,
            props: {
              items: prefixItems,
              multiple: true,
              hint: t('widget.customCombined.selectPrefixesHint'),
              persistentHint: true,
              disabled: !hasBrowserSelected,
            },
          },
          {
            type: 'textField',
            key: 'customName',
            label: t('widget.customCombined.name'),
            visible: customCombinedVisible,
          },
        ],
      },
      schema: (z) => {
        const category = z.string()
        return z.object({
          type: z.number(),
          w: z.number(),
          h: z.number(),
          category: categoryVisible ? category : category.optional(),
          programs: programsVisible ? z.array(z.number()) : z.array(z.number()).optional(),
          combinedName: z.string().optional(),
          vertical: z.boolean().optional(),
          color: z.string().optional(),
          timeRange: z.string().optional(),
          maxHours: z.coerce.number().optional(),
          showMarkerDetail: z.boolean().optional(),
          useTitle: z.boolean().optional(),
          // 自定义组合字段
          customPrograms: z.array(z.number()).optional(),
          customTitles: z.array(z.string()).optional(),
          customName: z.string().optional(),
          customPrefixes: z.array(z.string()).optional(),
          activeStatusTitle: z.string().optional(),
        })
      },
      async onConfirm(v, setErrors) {
        let widget
        if (v.category) {
          const [identifier, id] = v.category.split('/')
          const list
              = ((identifier == 'planId'
                ? modal.planList
                : identifier == 'labelId'
                  ? modal.labelList
                  : identifier == 'programId'
                    ? modal.programList
                    : identifier == 'dimensionId'
                      ? modal.dimensionList
                      : []) || []).map(({ id, name, color }) => ({ id, title: name, color }))
          const { title, color } = list.find(i => i.id == Number(id))!
          widget = { title, color }
        }
        if (v.type == WidgetType.COMBINED_HEATMAP && v.programs) {
          const names = modal.programList?.filter(p => v.programs!.includes(p.id)).map(p => p.name).join(', ')
          const title = v.combinedName?.trim() || names
          widget = { title, color: v.color || '#1976D2' }
        }
        if (v.type == WidgetType.ACTIVE_STATUS_CALENDAR) {
          widget = { 
            title: v.activeStatusTitle?.trim() || undefined,
            color: v.color || '#4CAF50'
          }
        }
        // 自定义组合类型的 widget 配置
        if ((v.type == WidgetType.CUSTOM_COMBINED_HEATMAP || v.type == WidgetType.CUSTOM_COMBINED_BAR) && (v.customPrograms || v.customTitles)) {
          // 生成标题：优先使用自定义名称，否则使用窗口/程序名称
          let title = v.customName?.trim()
          if (!title) {
            if (v.customTitles?.length) {
              // 从 customTitles 中提取窗口名称（格式为 "programId:title"）
              title = v.customTitles.map(t => t.split(':').slice(1).join(':')).join(', ')
            } else if (v.customPrograms?.length) {
              title = modal.programList?.filter(p => v.customPrograms!.includes(p.id)).map(p => p.name).join(', ')
            }
          }
          widget = { title: title || t('widget.typeDesc.CUSTOM_COMBINED_HEATMAP'), color: v.color || '#1976D2' }
        }
        try {
          isCreate.value ? await handleCreate(v, widget) : await handleUpdate(v, widget)
        }
        catch (error) {
          return setErrors(parseFieldsError(error))
        }
        close()
        success({})
        // 直接调用 handleRefresh 确保数据刷新
        await handleRefresh()
      },
    },
  }
}, async () => {
  const [planList, labelList, programList, dimensionList, distinctTitles, distinctPrefixes] = await Promise.all([
    db.plan.select(),
    db.label.select(),
    db.program.select(),
    db.dimension.select(),
    db.activity.selectDistinctTitles(),
    db.activity.selectDistinctPrefixes(),
  ])
  // 转换窗口标题为选择器项
  const windowTitles = distinctTitles.map(item => ({
    programId: item.programId,
    title: item.title,
  }))
  // 转换前缀为选择器项
  const prefixList = distinctPrefixes.map(item => ({
    prefix: item.prefix,
    count: item.count,
    totalDuration: item.totalDuration,
  }))
  return { planList, labelList, programList, dimensionList, windowTitles, prefixList }
})

function handleRemove(id: number) {
  confirm.delete({
    onConfirm: async () => {
      await db.overview.remove(id)
      success({})
      // 直接调用 handleRefresh 而不是 refresh()，避免组件销毁重建导致的刷新问题
      await handleRefresh()
    },
  })
}

function buildUpdateFn() {
  let id = 0
  return {
    setUpdateId: (updateId: number) => {
      id = updateId
    },
    handleUpdate: (overview: OverviewForm, widget: Record<string, unknown>) => {
      const { w, h, type, category, vertical, programs, combinedName, color, timeRange, maxHours, showMarkerDetail, useTitle, customPrograms, customTitles, customName, customPrefixes } = overview
      const value: UpdateOverview = {
        w,
        h,
        type,
        data: {
          fields: {
            category,
            vertical,
            programs,
            combinedName,
            color,
            timeRange,
            maxHours,
            showMarkerDetail,
            useTitle,
            customPrograms,
            customTitles,
            customName,
            customPrefixes,
          },
        },
      }
      if (overview.category)
        value.data!.query = transformCategory(overview.category)

      if (overview.programs && overview.type == WidgetType.COMBINED_HEATMAP) {
        value.data!.query = {
          table: db.activity.table,
          where: {
            programIdList: overview.programs,
          },
        }
      }

      // 自定义组合类型的查询
      if ((overview.type == WidgetType.CUSTOM_COMBINED_HEATMAP || overview.type == WidgetType.CUSTOM_COMBINED_BAR) && (overview.customPrograms || overview.customTitles)) {
        // 解析 customTitles（格式为 "programId:title"）为精确匹配对
        const titlePairs = overview.customTitles?.map(t => {
          const parts = t.split(':')
          return { programId: parseInt(parts[0]), title: parts.slice(1).join(':') }
        }) || []
        
        // titlePairs 总是传入，让数据库层面处理：
        // - 有配置窗口的程序只显示配置的窗口
        // - 没有配置窗口的程序显示所有活动
        value.data!.query = {
          table: db.activity.table,
          where: {
            programIdList: overview.customPrograms,
            titlePairs: titlePairs.length > 0 ? titlePairs : undefined,
          },
        }
      }

      if (widget)
        value.data!.widget = widget

      return db.overview.update(id, value)
    },
  }
}

async function handleRefresh() {
  const newList = await db.overview.select()
  // 直接替换列表，不清空，避免组件销毁导致 onRefresh 回调丢失
  list.value = wrap(newList)
  // 手动刷新使用 smooth 模式（数据直接过渡，无感刷新）
  refreshMode.value = 'smooth'
  // 递增 refreshKey 触发所有子组件刷新
  refreshKey.value++
}

function showCreateForm() {
  isCreate.value = true
  setModelValue({
    w: col(1),
    h: 1,
  })
  open()
}

function showUpdateForm(id: number, list: GridList<SelectOverview>) {
  setUpdateId(id)
  const overview = list.find(i => i.id == id)
  if (!overview)
    return

  isCreate.value = false
  const { type, w, h, data } = overview
  const value: Partial<OverviewForm> = {
    type,
    w,
    h,
  }
  if (data.fields) {
    value.category = data.fields.category as string
    value.vertical = data.fields.vertical as boolean
    value.programs = data.fields.programs as number[]
    value.combinedName = data.fields.combinedName as string
    value.color = data.fields.color as string
    value.timeRange = data.fields.timeRange as string
    value.maxHours = data.fields.maxHours as number
    value.showMarkerDetail = data.fields.showMarkerDetail as boolean ?? true
    value.useTitle = data.fields.useTitle as boolean ?? true
    value.customPrograms = data.fields.customPrograms as number[]
    value.customTitles = data.fields.customTitles as string[]
    value.customName = data.fields.customName as string
    value.customPrefixes = data.fields.customPrefixes as string[]
  }
  if (data.widget?.color) {
    value.color = data.widget.color as string
  }
  if (data.widget?.title) {
    value.activeStatusTitle = data.widget.title as string
  }

  setModelValue(value)
  open()
}

function transformCategory(category: NonNullable<OverviewForm['category']>): SelectOverview['data']['query'] {
  const [field, id] = category.split('/')
  const table
  = field == 'programId'
    ? db.activity.table
    : field == 'dimensionId'
      ? db.dimension.table
      : db.note.table
  return {
    table,
    where: {
      [field]: id,
    },
  }
}

function handleCreate(overview: OverviewForm, widget?: Record<string, unknown>) {
  const { w, h, type, category, vertical, programs, combinedName, color, timeRange, maxHours, showMarkerDetail, useTitle, customPrograms, customTitles, customName, customPrefixes } = overview
  const value: InsertOverview = {
    w,
    h,
    type,
    x: 0,
    y: 0,
    data: {
      fields: {
        category,
        vertical,
        programs,
        combinedName,
        color,
        timeRange,
        maxHours,
        showMarkerDetail,
        useTitle,
        customPrograms,
        customTitles,
        customName,
        customPrefixes,
      },
    },
  }
  if (overview.category)
    value.data.query = transformCategory(overview.category)

  if (overview.programs && overview.type == WidgetType.COMBINED_HEATMAP) {
    value.data.query = {
      table: db.activity.table,
      where: {
        programIdList: overview.programs,
      },
    }
  }

  // 自定义组合类型的查询
  if ((overview.type == WidgetType.CUSTOM_COMBINED_HEATMAP || overview.type == WidgetType.CUSTOM_COMBINED_BAR) && (overview.customPrograms || overview.customTitles)) {
    // 解析 customTitles（格式为 "programId:title"）为精确匹配对
    const titlePairs = overview.customTitles?.map(t => {
      const parts = t.split(':')
      return { programId: parseInt(parts[0]), title: parts.slice(1).join(':') }
    }) || []
    
    // titlePairs 总是传入，让数据库层面处理：
    // - 有配置窗口的程序只显示配置的窗口
    // - 没有配置窗口的程序显示所有活动
    value.data.query = {
      table: db.activity.table,
      where: {
        programIdList: overview.customPrograms,
        titlePairs: titlePairs.length > 0 ? titlePairs : undefined,
      },
    }
  }

  if (widget)
    value.data.widget = widget

  return db.overview.insert(value)
}

async function handleLayoutUpdated(list: number[], layout: Layout) {
  const overviewList = layout.map(({ i, x, y, w, h }) => ({
    id: Number(i),
    x,
    y,
    w,
    h,
  }))
  await db.overview.batchUpdate(overviewList)
}

function collides(l1: LayoutItem, l2: LayoutItem): boolean {
  if (l1.x + l1.w <= l2.x)
    return false
  if (l1.x >= l2.x + l2.w)
    return false
  if (l1.y + l1.h <= l2.y)
    return false
  if (l1.y >= l2.y + l2.h)
    return false
  return true
}

function getSafeLayoutItem(layoutItems: LayoutItem[], item: LayoutItem, column: number) {
  if (layoutItems.length == 0)
    return item

  let { x, y, w } = item
  while (layoutItems.some(i => collides(i, { ...item, x, y }))) {
    if (x + w > column) {
      x = 0
      y++
      continue
    }
    x++
  }
  return {
    ...item,
    x,
    y,
  }
}

function calculateLayout(layoutItems: LayoutItem[], column: number) {
  let x = 0
  const list: LayoutItem[] = []

  for (const item of layoutItems) {
    let y = 0

    if (x + item.w > column) {
      x = 0
      y++
    }

    const newLayoutItem = {
      ...item, x, y,
    }

    const safeLayoutItem = getSafeLayoutItem(list, newLayoutItem, column)

    list.push(safeLayoutItem)

    x += safeLayoutItem.w
  }

  return list
}

async function handleColumnChanged(column: number) {
  const newLayout = calculateLayout(gridItems.value, column)
  const overviewList = newLayout.map(({ i, x, y, w, h }) => ({
    id: Number(i),
    x,
    y,
    w,
    h,
  }))
  await db.overview.batchUpdate(overviewList)
  await handleRefresh()
}

const configStore = useConfigStore()
const { config } = storeToRefs(configStore)

const { pause, resume } = useIntervalFn(() => {
  refresh()
}, computed(() => (config.value.autoRefreshInterval || 0) * 60 * 1000), { immediate: false, immediateCallback: false })

watch(() => config.value.autoRefreshInterval, (v) => {
  if (v > 0) resume()
  else pause()
}, { immediate: true })

onRefresh(handleRefresh)

// 首次加载时刷新
refresh()

// keep-alive 激活时：清空数据后重新加载（数据"长出来"效果）
onActivated(() => {
  // 设置为 reset 模式，让组件先清空数据再加载
  refreshMode.value = 'reset'
  refreshKey.value++
})
</script>

<template>
  <Grid
    v-if="list.length" ref="grid" :items="gridItems" :component-props="cardList" :options="{ cellHeight: 180 }"
    @layout-updated="handleLayoutUpdated" @column-changed="handleColumnChanged"
  >
    <template #default="{ componentProps }">
      <grid-card
        class="overflow-visible! hover:z-1"
        @remove="handleRemove(componentProps.id)"
        @edit="showUpdateForm(componentProps.id, list)"
      >
        <template #menu>
          <v-list-item
            value="button.remove" :title="$t('button.remove')" append-icon="mdi-trash-can-outline"
            base-color="red" @click="handleRemove(componentProps.id)"
          />
          <v-list-item
            value="button.update" :title="$t('button.update')" append-icon="mdi-pencil-outline"
            @click="showUpdateForm(componentProps.id, list)"
          />
        </template>
        <v-card-text
          h-full
          :style="getContentPadding()"
        >
          <active-status-calendar
            v-if="componentProps.type == WidgetType.ACTIVE_STATUS_CALENDAR"
            v-model:selected-date="selectedDate"
            :data="componentProps.data"
          />
          <single-category-bar
            v-else-if="componentProps.type == WidgetType.SINGLE_CATEGORY_BAR"
            :data="componentProps.data"
          />
          <text-summary v-else-if="componentProps.type == WidgetType.TEXT_SUMMARY" :data="componentProps.data" />
          <daily-activity
            v-else-if="componentProps.type == WidgetType.DAILY_ACTIVIRY"
            v-model:selected-date="selectedDate"
            v-model:date-refresh-key="dateRefreshKey"
            :data="componentProps.data"
          />
          <recent-activity-pie v-else-if="componentProps.type == WidgetType.RECENT_ACTIVIRY_PIE" />
          <single-category-heatmap
            v-else-if="componentProps.type == WidgetType.SINGLE_CATEGORY_HEATMAP"
            :data="componentProps.data"
          />
          <combined-heatmap
            v-else-if="componentProps.type == WidgetType.COMBINED_HEATMAP"
            :data="componentProps.data"
          />
          <custom-combined-heatmap
            v-else-if="componentProps.type == WidgetType.CUSTOM_COMBINED_HEATMAP"
            :data="componentProps.data"
          />
          <custom-combined-bar
            v-else-if="componentProps.type == WidgetType.CUSTOM_COMBINED_BAR"
            :data="componentProps.data"
          />
          <today-activity-pie
            v-else-if="componentProps.type == WidgetType.TODAY_ACTIVITY_PIE"
            v-model:selected-date="selectedDate"
            v-model:date-refresh-key="dateRefreshKey"
          />
        </v-card-text>
      </grid-card>
    </template>
  </Grid>
  <empty v-else type="overview" :width="250" :desc="$t('hint.overview')" />
  <more-menu>
    <v-list>
      <v-list-item
        value="overview.create" :title="$t('overview.create')" append-icon="mdi-plus"
        @click="showCreateForm"
      />
      <v-list-item
        v-if="xs" value="label.button.start" :title="$t('label.button.start')"
        append-icon="mdi-timer-outline" @click="openNoteCreate"
      />
    </v-list>
  </more-menu>
  <status-bar-teleport>
    <status-bar-content :title="$t('nav.overview')" />
  </status-bar-teleport>
</template>


<style>
/* 窗口选择器下拉菜单项文本省略（需要全局样式因为 menu 是 teleport 到 body） */
.v-overlay__content .v-list-item-title {
  max-width: 500px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
