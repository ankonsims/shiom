import { fetch } from '@tauri-apps/plugin-http'
import { open } from '@tauri-apps/plugin-shell'
import { error } from '@tauri-apps/plugin-log'

/** Public repository of this fork. Update checks read its GitHub Releases. */
export const SHIOM_REPOSITORY = 'https://github.com/ankonsims/shiom'
export const UPSTREAM_REPOSITORY = 'https://github.com/shion-app/shion'
const LATEST_RELEASE_API = 'https://api.github.com/repos/ankonsims/shiom/releases/latest'

interface LatestRelease {
  version: string
  url: string
}

/** Compare dotted versions such as 0.15.10 and 0.15.9; a pre-release suffix is ignored. */
export function compareVersion(a: string, b: string) {
  const parse = (v: string) => v.replace(/^v/i, '').split('-')[0].split('.').map(n => Number.parseInt(n, 10) || 0)
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0)
      return d > 0 ? 1 : -1
  }
  return 0
}

async function fetchLatestRelease(): Promise<LatestRelease | null> {
  const res = await fetch(LATEST_RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
    connectTimeout: 6000,
  })
  // No release published yet.
  if (res.status === 404)
    return null
  if (!res.ok)
    throw new Error(`GitHub API responded ${res.status}`)
  const data = await res.json()
  return {
    version: String(data.tag_name ?? '').replace(/^v/i, ''),
    url: String(data.html_url || `${SHIOM_REPOSITORY}/releases/latest`),
  }
}

/**
 * The Tauri updater of upstream Shion points at shion-app's signed feed, which
 * cannot serve this fork. Instead, compare the running version with the latest
 * GitHub release of SHIOM and open the release page for a manual download.
 */
export const useUpdateStore = defineStore('update', () => {
  const { t } = useI18n()
  const notify = useNotify()
  const confirm = useConfirmModal()

  const configStore = useConfigStore()
  const { config, ready } = storeToRefs(configStore)

  const updating = ref(false)
  const needUpdate = ref(false)
  const latest = ref<LatestRelease | null>(null)

  async function check() {
    const release = await fetchLatestRelease()
    latest.value = release
    needUpdate.value = !!release && compareVersion(release.version, config.value.version) > 0
    return needUpdate.value ? release : null
  }

  async function start(showInfo = false) {
    updating.value = true
    let release: LatestRelease | null
    try {
      release = await check()
    }
    catch (e) {
      updating.value = false
      notify.error({
        text: t('updater.checkUpdate'),
      })
      return error(`update check error: ${e}`)
    }

    if (release) {
      return () => {
        confirm.require({
          title: t('updater.title'),
          content: t('updater.content', {
            version: release!.version,
          }),
          onConfirm: async () => {
            await open(release!.url)
          },
          onClosed() {
            updating.value = false
          },
        })
      }
    }

    updating.value = false
    if (showInfo) {
      notify.info({
        text: t('updater.latest'),
      })
    }
  }

  // Background check once per launch when "check update" is enabled in settings.
  const stop = watch(() => ready.value && config.value.checkUpdate, async (enabled) => {
    if (!enabled)
      return
    stop()
    try {
      await check()
    }
    catch (e) {
      error(`update check error: ${e}`)
    }
  }, { immediate: true })

  return {
    start,
    updating,
    needUpdate,
    latest,
  }
})
