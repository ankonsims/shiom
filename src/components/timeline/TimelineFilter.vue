<script setup lang="ts">
import type { Filter } from './types'
import type { ObsidianGroup } from '@/hooks/useObsidian'
import { db } from '@/modules/database'
import type { SelectDimension, SelectDomain, SelectLabel, SelectPlan, SelectProgram } from '@/modules/database'

type CategoryItemOptions = Array<{
  title: string
  value: number
}>

const props = defineProps<Filter>()

const { category: categoryVModel, id: idVModel } = useVModels(props)

const { t } = useI18n()
const { getGroupList: getObsidianGroupList } = useObsidian()

const statusBarText = ref('')

// 计算是否有筛选条件
const hasFilter = computed(() => !!categoryVModel.value)

const categoryOptions = computed(() => [
  {
    title: t('timeline.plan'),
    value: 'plan',
  },
  {
    title: t('timeline.label'),
    value: 'label',
  },
  {
    title: t('timeline.monitor'),
    value: 'monitor',
  },
  {
    title: t('timeline.history'),
    value: 'history',
  },
  {
    title: t('timeline.moment'),
    value: 'moment',
  },
  {
    title: t('timeline.dimension'),
    value: 'dimension',
  },
])

async function setModalValue() {
  const [planList, labelList, programList, domainList, momentList, dimensionList] = await Promise.all([
    db.plan.select(),
    db.label.select(),
    db.program.select(),
    db.domain.select(),
    getObsidianGroupList(),
    db.dimension.select(),
  ])
  return { planList, labelList, programList, domainList, momentList, dimensionList }
}

function getCategoryItemOptions(data: {
  planList?: Array<SelectPlan>
  labelList?: Array<SelectLabel>
  programList?: Array<SelectProgram>
  domainList?: Array<SelectDomain>
  momentList?: Array<ObsidianGroup>
  dimensionList?: Array<SelectDimension>
}, category: Filter['category']) {
  const { planList, labelList, programList, domainList, momentList, dimensionList } = data
  let list: Array<{ id: number; name: string }> = []
  switch (category) {
    case 'plan':
      list = planList || []
      break
    case 'label':
      list = labelList || []
      break
    case 'monitor':
      list = programList || []
      break
    case 'history':
      list = domainList || []
      break
    case 'moment':
      list = momentList || []
      break
    case 'dimension':
      list = dimensionList || []
      break
  }
  return list.map(i => ({
    title: i.name,
    value: i.id,
  }))
}

const { open, close, setModelValue } = useFormModal<Filter, {
  planList: Array<SelectPlan>
  labelList: Array<SelectLabel>
  programList: Array<SelectProgram>
  domainList: Array<SelectDomain>
  momentList: Array<ObsidianGroup>
  dimensionList: Array<SelectDimension>
}>(
  (model, modal) => {
    const categoryItemOptions = getCategoryItemOptions(modal, model.category)
    return {
      attrs: {
        title: t('timeline.filter'),
        options: {
          reset: true,
        },
        form: {
          fields: [
            {
              type: 'select',
              key: 'category',
              label: t('timeline.filter'),
              props: {
                'items': categoryOptions.value,
                'onUpdate:modelValue': () => {
                  setModelValue({
                    id: undefined,
                  })
                },
              },
            },
            {
              type: 'autocomplete',
              key: 'id',
              label: t(`timeline.${model.category}`),
              visible: typeof model.category == 'string' && !!model.category,
              props: {
                items: categoryItemOptions,
                autoSelectFirst: 'exact',
              },
            },
          ],
        },
        schema: z => z.object({
          category: z.string().optional(),
          id: z.number().optional(),
        }),
        onConfirm(v) {
          categoryVModel.value = v.category
          idVModel.value = v.id
          setStatusBarText(categoryItemOptions, v)
          close()
        },
      },
    }
  }, setModalValue)

function openFilterForm() {
  setModelValue({
    category: categoryVModel.value,
    id: idVModel.value,
  })
  open()
}

function clearFilter() {
  categoryVModel.value = undefined
  idVModel.value = undefined
  statusBarText.value = ''
}

function setStatusBarText(categoryItemOptions: CategoryItemOptions, filter: Filter) {
  statusBarText.value = ''
  if (filter.category) {
    const category = categoryOptions.value.find(i => i.value == filter.category)
    if (category)
      statusBarText.value = category.title
  }

  if (filter.id) {
    const item = categoryItemOptions.find(i => i.value == filter.id)
    if (item)
      statusBarText.value += ` / ${item.title}`
  }
}

async function init() {
  if (!props.category || !props.id)
    return

  const data = await setModalValue()
  const items = getCategoryItemOptions(data, props.category)
  setStatusBarText(items, props)
}

init()

defineExpose({
  openFilterForm,
  clearFilter,
})
</script>

<template>
  <status-bar-teleport :xs="false">
    <status-bar-button
      v-if="hasFilter" :tooltip="$t('statusBar.timeline.filter.clear')" text=""
      icon="i-mdi:filter-remove-outline" @click="clearFilter"
    />
    <status-bar-button
      v-if="hasFilter" :tooltip="$t('statusBar.timeline.filter.tooltip')" :text="statusBarText"
      icon="i-mdi:filter-outline" @click="openFilterForm"
    />
  </status-bar-teleport>
</template>
