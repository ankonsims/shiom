import { createVuetify } from 'vuetify'
import { en, zhHans } from 'vuetify/locale'
import { VTimePicker } from 'vuetify/components/VTimePicker'
import { VNumberInput } from 'vuetify/components/VNumberInput'
import { VDateInput } from 'vuetify/labs/VDateInput'
import colors from 'vuetify/util/colors'

import mergeOptions from 'merge-options'
import DateFnsAdapter from '@date-io/date-fns'
import { enUS, zhCN } from 'date-fns/locale'

export const vuetify = createVuetify({
  components: {
    VTimePicker,
    VNumberInput,
    VDateInput,
  },
  locale: {
    locale: 'en-US',
    messages: {
      'en-US': en,
      'zh-CN': mergeOptions(zhHans, {
        datePicker: {
          title: '选择日期',
        },
        timePicker: {
          title: '选择时间',
        },
        confirmEdit: {
          ok: '确定',
          cancel: '取消',
        },
      }),
    },
  },
  date: {
    adapter: DateFnsAdapter,
    locale: {
      'en-US': enUS,
      'zh-CN': zhCN,
    },
  },
  theme: {
    themes: {
      light: {
        colors: {
          'primary': '#512DA8',
          'on-background': colors.grey.darken3,
        },
      },
      dark: {
        colors: {
          'primary': '#7C4DFF',
          'background': '#212121',
          'surface': '#212121',
          'surface-variant': '#303030',
          'on-background': '#c9d1d9',
          'on-surface': '#c9d1d9',
          'on-surface-variant': '#8b949e',
        },
      },
    },
  },
  defaults: {
    VTextField: {
      variant: 'solo',
    },
    VSelect: {
      variant: 'solo',
    },
    VAutocomplete: {
      variant: 'solo',
    },
    VDateInput: {
      variant: 'solo',
    },
    VSlider: {
      color: 'primary',
    },
    VCheckboxBtn: {
      color: 'primary',
    },
    VRadioGroup: {
      color: 'primary',
    },
  },
})
