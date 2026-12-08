import { invoke, isTauri } from "@tauri-apps/api/core"
import { useEffect, useRef, useState } from "react"
import { stored } from "./deck"
import { defaultMarketplaceRepository, githubRepository } from "./bookSource"
import { readTheme, resolvedLayout, themeNames, type Theme, type ThemeLayout } from "./themes"

export const guideHeightLimits = { min: 120, max: 480, step: 10 }
const browserKey = "prooflab.display-settings"

export type DisplaySettings = {
  theme: Theme
  themeLayouts: Partial<Record<Theme, ThemeLayout>>
  guideExpanded: boolean
  guideHeight: number
  wrapTargets: boolean
  showStepTrace: boolean
  showInlineGoals: boolean
  marketplaceRepository: string
}

type SettingsPatch = Partial<DisplaySettings> | ((current: DisplaySettings) => Partial<DisplaySettings>)

function applyPatch(current: DisplaySettings, patch: SettingsPatch) {
  return validate({ ...current, ...(typeof patch === "function" ? patch(current) : patch) })
}

function booleanOr(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback
}

function validate(settings: Partial<DisplaySettings> | null): DisplaySettings {
  const themeLayouts: DisplaySettings["themeLayouts"] = {}
  for (const name of themeNames) {
    const layout = settings?.themeLayouts?.[name]
    if (layout) themeLayouts[name] = resolvedLayout(name, layout)
  }
  const height = settings?.guideHeight
  return {
    theme: readTheme(settings?.theme),
    themeLayouts,
    guideExpanded: booleanOr(settings?.guideExpanded, true),
    guideHeight: typeof height === "number" && Number.isFinite(height)
      ? Math.round(Math.min(guideHeightLimits.max, Math.max(guideHeightLimits.min, height))) : 250,
    wrapTargets: booleanOr(settings?.wrapTargets, true),
    showStepTrace: booleanOr(settings?.showStepTrace, true),
    showInlineGoals: booleanOr(settings?.showInlineGoals, true),
    marketplaceRepository: githubRepository(settings?.marketplaceRepository) ?? defaultMarketplaceRepository,
  }
}

function localSettings() {
  return validate(stored<Partial<DisplaySettings> | null>(browserKey, null) ?? {
    theme: stored<Theme>("prooflab.theme", "Graphite"),
    themeLayouts: stored<DisplaySettings["themeLayouts"]>("prooflab.theme-layouts", {}) ?? {},
  })
}

export function useDisplaySettings() {
  const native = isTauri()
  const [settings, setSettings] = useState(localSettings)
  const [ready, setReady] = useState(!native)
  const [error, setError] = useState("")
  const pendingPatches = useRef<SettingsPatch[]>([])
  const writes = useRef(Promise.resolve())

  useEffect(() => {
    if (!native) return
    let canceled = false
    void invoke<Partial<DisplaySettings> | null>("read_display_settings").then((saved) => {
      if (canceled) return
      if (saved) setSettings(pendingPatches.current.reduce(applyPatch, validate(saved)))
      pendingPatches.current = []
      setReady(true)
    }).catch(() => { if (!canceled) setError("Display settings could not be loaded.") })
    return () => { canceled = true }
  }, [native])

  useEffect(() => {
    if (!ready) return
    if (!native) {
      try {
        localStorage.setItem(browserKey, JSON.stringify(settings))
        setError("")
      } catch {
        setError("Display settings could not be saved.")
      }
      return
    }
    writes.current = writes.current.then(async () => {
      try {
        await invoke("write_display_settings", { settings })
        setError("")
      } catch {
        setError("Display settings could not be saved.")
      }
    })
  }, [native, ready, settings])

  function update(patch: SettingsPatch) {
    if (!ready) pendingPatches.current.push(patch)
    setSettings((current) => applyPatch(current, patch))
  }

  return { settings, update, error }
}
