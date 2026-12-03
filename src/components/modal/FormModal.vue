<script setup lang="ts" generic="T">
import { VueFinalModal } from 'vue-final-modal'
import { nanoid } from 'nanoid'
import type { ComponentExposed } from 'vue-component-type-helpers'

import FormFactory from '../form/FormFactory.vue'
import type { BuildSchemaObject, Form } from './types'

defineProps<{
  title: string
  options?: {
    reset: boolean
  }
  form: Form<keyof T>
  schema: BuildSchemaObject
}>()

const emit = defineEmits<{
  (e: 'confirm', values: T, setErrors: (fields) => void): void
  (e: 'closed'): void
  (e: 'cancel'): void
  (e: 'formUpdate', v: Partial<T>): void
  (e: 'afterConfirm'): void
  (e: 'afterCancel'): void
}>()

const formId = `form-${nanoid()}`

const formFactory = ref<ComponentExposed<typeof FormFactory>>()

// 窗口大小档位 - 从 localStorage 读取记忆的大小
const MODAL_SIZE_KEY = 'shion-modal-size-index'
const sizeOptions = [
  { label: 'S', width: '400px', maxHeight: '50vh' },
  { label: 'M', width: '500px', maxHeight: '65vh' },
  { label: 'L', width: '600px', maxHeight: '80vh' },
  { label: 'XL', width: '720px', maxHeight: '90vh' },
]

function getSavedSizeIndex(): number {
  try {
    const saved = localStorage.getItem(MODAL_SIZE_KEY)
    if (saved !== null) {
      const index = parseInt(saved, 10)
      if (index >= 0 && index < sizeOptions.length) {
        return index
      }
    }
  } catch {
    // ignore
  }
  return 2 // 默认 L 档位
}

const currentSizeIndex = ref(getSavedSizeIndex())
const currentSize = computed(() => sizeOptions[currentSizeIndex.value])

function cycleSize() {
  currentSizeIndex.value = (currentSizeIndex.value + 1) % sizeOptions.length
  try {
    localStorage.setItem(MODAL_SIZE_KEY, String(currentSizeIndex.value))
  } catch {
    // ignore
  }
}

function closeModal() {
  emit('cancel')
  emit('afterCancel')
}
</script>

<template>
  <!-- fix: focus-trap 点击cascader list时无法选中 -->
  <VueFinalModal
    :focus-trap="false"
    content-transition="dialog-transition"
    flex justify-center items-center
    @closed="$emit('closed')"
    @click-outside="closeModal"
  >
    <v-card 
      :title="title" 
      :style="{ width: currentSize.width, maxWidth: '90vw', maxHeight: currentSize.maxHeight }"
    >
      <!-- 窗口控制按钮 -->
      <template #append>
        <div class="flex items-center gap-1">
          <v-btn
            icon
            size="x-small"
            variant="text"
            :title="$t('modal.size', { size: currentSize.label })"
            @click="cycleSize"
          >
            <v-icon size="18">mdi-resize</v-icon>
          </v-btn>
          <v-btn
            icon
            size="x-small"
            variant="text"
            :title="$t('modal.close')"
            @click="closeModal"
          >
            <v-icon size="18">mdi-close</v-icon>
          </v-btn>
        </div>
      </template>
      <v-card-text class="overflow-auto!">
        <FormFactory
          ref="formFactory"
          :form="form"
          :schema="schema"
          :form-id="formId"
          @confirm="(...args) => {
            $emit('confirm', ...args)
            $emit('afterConfirm')
          }"
          @form-update="(...args) => $emit('formUpdate', ...args)"
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn
          v-if="$props.options?.reset"
          :text="$t('modal.reset')"
          @click="formFactory?.handleReset()"
        />
        <v-btn
          color="primary"
          type="submit"
          :form="formId"
          :text="$t('modal.submit')"
        />
      </v-card-actions>
    </v-card>
  </VueFinalModal>
</template>
