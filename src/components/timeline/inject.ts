import type { ComputedRef } from 'vue'
import type { Filter } from './types'

interface TimelineProvide {
  handleSuccess: () => Promise<void>
  setFilter: (category: Filter['category'], id: Filter['id']) => void
  filter: ComputedRef<Filter>
}

const timelineSymbol: InjectionKey<TimelineProvide> = Symbol('timeline')

export function timelineProvide(p: TimelineProvide) {
  return provide(timelineSymbol, p)
}

export function timelineInject() {
  return inject(timelineSymbol)!
}
