export const themeNames = ["Graphite", "Midnight", "Paper", "Everforest", "Gruvbox"] as const
export type Theme = typeof themeNames[number]

export const layoutFields = [
  { id: "padding", label: "Panel padding", css: "--panel-padding", min: 8, max: 30 },
  { id: "gap", label: "Component gap", css: "--component-gap", min: 2, max: 18 },
  { id: "radius", label: "Corner radius", css: "--corner", min: 0, max: 12 },
  { id: "rowHeight", label: "Row height", css: "--row-height", min: 22, max: 42 },
] as const

export type ThemeLayout = Record<typeof layoutFields[number]["id"], number>

export const themeLayouts: Record<Theme, ThemeLayout> = {
  Graphite: { padding: 14, gap: 7, radius: 3, rowHeight: 28 },
  Midnight: { padding: 13, gap: 6, radius: 2, rowHeight: 27 },
  Paper: { padding: 18, gap: 9, radius: 4, rowHeight: 31 },
  Everforest: { padding: 16, gap: 8, radius: 4, rowHeight: 30 },
  Gruvbox: { padding: 12, gap: 6, radius: 1, rowHeight: 27 },
}

export function readTheme(value: unknown): Theme {
  return themeNames.find((theme) => theme === value) ?? "Graphite"
}

export function resolvedLayout(theme: Theme, saved?: Partial<ThemeLayout>): ThemeLayout {
  const layout = { ...themeLayouts[theme] }
  for (const { id, min, max } of layoutFields) {
    const value = saved?.[id]
    if (typeof value === "number" && Number.isFinite(value)) {
      layout[id] = Math.min(max, Math.max(min, Math.round(value)))
    }
  }
  return layout
}
