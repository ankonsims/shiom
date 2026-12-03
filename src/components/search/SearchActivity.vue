<script setup lang="ts">
import WordHighlighter from 'vue-word-highlighter'
import { db } from '@/modules/database'

const props = defineProps<{
  keyword: string
  searched: boolean
}>()

const emit = defineEmits<{
  (e: 'scrollTo', time: number): void
}>()

interface SearchItem {
  time: number
  title: string
  programName: string
  programIcon: string
  navigate: Function
}

interface ActivitySearchResult {
  start: number
  title: string
  program?: {
    name?: string
    icon?: string
  }
}

const { keyword: keywordVModel } = useVModels(props)
const { format, formatYYYYmmdd } = useDateFns()

const searchResult = ref<Array<SearchItem>>([])
const scrollContainer = ref()
const total = ref(0)

const { arrivedState } = useScroll(scrollContainer, {
  offset: { bottom: 30 },
  throttle: 60,
  onScroll,
})

const { currentPage, currentPageSize, next, isLastPage } = useOffsetPagination({
  total,
  page: 1,
  pageSize: 100,
  onPageChange,
})

const data = computed(() => {
  const map = new Map<string, Array<SearchItem>>()
  for (const item of searchResult.value) {
    const date = format(item.time, 'yyyy-MM-dd')
    map.set(date, [...(map.get(date) || []), item])
  }
  return map
})

function transformActivity(list: Array<ActivitySearchResult>) {
  return list.map(item => ({
    time: item.start,
    title: item.title,
    programName: item.program?.name || '',
    programIcon: item.program?.icon || '',
    navigate: () => emit('scrollTo', item.start),
  }))
}

async function handleSearch(keyword: string, page: number, size: number) {
  const { list, count } = await db.activity.paginationSearchByTitle({
    keyword,
    page,
    size,
  })
  return {
    list: transformActivity(list),
    count,
  }
}

async function onPageChange({ currentPage, currentPageSize }: { currentPage: number; currentPageSize: number }) {
  if (!keywordVModel.value)
    return

  const { list, count } = await handleSearch(keywordVModel.value, currentPage, currentPageSize)
  total.value = count

  if (currentPage == 1)
    searchResult.value = list
  else
    searchResult.value.push(...list)
}

async function search() {
  if (currentPage.value == 1) {
    onPageChange({
      currentPage: 1,
      currentPageSize: currentPageSize.value,
    })
  }
  else {
    currentPage.value = 1
  }
}

function onScroll() {
  const { bottom } = arrivedState
  if (bottom)
    next()
}

defineExpose({
  search,
})
</script>

<template>
  <v-tabs-window-item value="activity">
    <v-list v-if="data.size" ref="scrollContainer">
      <template v-for="[date, list] in data" :key="date">
        <v-list-subheader sticky>
          {{ formatYYYYmmdd(new Date(date)) }}
        </v-list-subheader>
        <template v-for="{ time, title, programName, programIcon, navigate } in list" :key="time">
          <v-list-item :value="time" @click="() => navigate()">
            <div flex items-center gap-2>
              <div class="w-[80px]" shrink-0 text-gray-500>
                {{ format(time, 'HH:mm') }}
              </div>
              <img v-if="programIcon" :src="programIcon" class="w-5 h-5" />
              <div flex-1 min-w-0>
                <WordHighlighter :query="keyword" highlight-class="bg-yellow-200">
                  {{ title }}
                </WordHighlighter>
                <div text-xs text-gray-400>{{ programName }}</div>
              </div>
            </div>
          </v-list-item>
          <v-divider my-2 />
        </template>
      </template>
      <div v-if="isLastPage" text-center py-2 text-gray-500>
        {{ $t('search.tip.done') }}
      </div>
    </v-list>
    <empty
      v-else type="search" :width="200" my-8
      :desc="keywordVModel && props.searched ? $t('search.tip.empty') : $t('search.tip.input')"
    />
  </v-tabs-window-item>
</template>
