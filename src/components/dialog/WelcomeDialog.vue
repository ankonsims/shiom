<script setup lang="ts">
const props = defineProps<{
  visible: boolean
}>()

const { visible: visibleVModel } = useVModels(props)

const currentStep = ref(1)
const totalSteps = 3

const steps = [
  {
    title: '🎉 欢迎来到 Shiom！',
    content: `感谢来到 **Shiom** 的首轮内测！🥳

**Shiom** 是一款时间追踪软件，全自动可视化地撰写您的电子记录日记！📝

本质是基于开源项目 Shion 的二次开发（起因是原作者弃坑了...😅）

**Shiom = Shion + n = Shiom**
（多一个 nobody，指我哈哈哈，以及 Sim 的 m）

🚀 最核心的改进是将时间追踪目标从软件层面精细化到了**窗口层面**

例如 Shion 只能追踪到 Word，**Shiom** 可以追踪到 Word 文档的具体名称 ✨

当然还有很多的其他的改进，针对底层框架、数据展示、显示设置......

但这都不重要（其实很重要，艰辛过程见更新日志.....）

**让我们先开始吧！** 🎯

哦对了，有任何的 bug 和改进意见请直接联系 Sim 本人 🐛
（你大概率会遇到各种稀奇古怪的 bug）`,
  },
  {
    title: '📖 再啰嗦一会',
    content: `时间关系，现在的使用教程和帮助模块跳转的会是 Shion 的文档网站 📚

即使 **Shiom** 相较 Shion 功能上有亿些调整，也依然可以进行参考 👍`,
  },
  {
    title: '⏰ 再啰嗦两会',
    content: `**Shiom** 只负责记录**已经发生**和**正在发生**的事 📅

有时候
**现在**和**过去**比未来更重要 💭`,
  },
]

function nextStep() {
  if (currentStep.value < totalSteps) {
    currentStep.value++
  } else {
    visibleVModel.value = false
  }
}

function prevStep() {
  if (currentStep.value > 1) {
    currentStep.value--
  }
}

// 关闭时重置步骤
watch(visibleVModel, (val) => {
  if (!val) {
    currentStep.value = 1
  }
})
</script>

<template>
  <advanced-dialog v-model:visible="visibleVModel" title="欢迎" class="w-[90vw]! sm:w-[750px]!">
    <v-card-text class="sm:max-h-[400px]" overflow-y-auto>
      <div class="text-center mb-4">
        <div class="text-xl font-bold">{{ steps[currentStep - 1].title }}</div>
        <div class="text-sm text-gray-500 mt-1">{{ currentStep }} / {{ totalSteps }}</div>
      </div>
      <div style="white-space: pre-line;" class="leading-relaxed text-center" v-html="steps[currentStep - 1].content.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')" />
    </v-card-text>
    <v-card-actions>
      <v-btn v-if="currentStep > 1" variant="text" @click="prevStep">
        上一步
      </v-btn>
      <v-spacer />
      <v-btn color="primary" variant="flat" @click="nextStep">
        {{ currentStep < totalSteps ? '下一步' : '开始使用' }}
      </v-btn>
    </v-card-actions>
  </advanced-dialog>
</template>
