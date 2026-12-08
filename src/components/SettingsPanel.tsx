import * as Dialog from "@radix-ui/react-dialog"
import { useState } from "react"
import { X } from "lucide-react"
import { defaultMarketplaceRepository, parseMarketplaceSource } from "../bookSource"
import { layoutFields, readTheme, themeNames, type Theme, type ThemeLayout } from "../themes"
import { guideHeightLimits, type DisplaySettings } from "../settings"
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/workspace"

type SettingsPanelProps = {
  open: boolean
  section: string
  settings: DisplaySettings
  layout: ThemeLayout
  error: string
  onSectionChange: (section: string) => void
  onOpenChange: (open: boolean) => void
  onThemeChange: (theme: Theme) => void
  onLayoutChange: (field: keyof ThemeLayout, value: number) => void
  onDisplayChange: (settings: Partial<DisplaySettings>) => void
  onReset: () => void
  restoreFocus: () => void
}

export function SettingsPanel({
  open, section, settings, layout, error, onSectionChange, onOpenChange, onThemeChange,
  onLayoutChange, onDisplayChange, onReset, restoreFocus,
}: SettingsPanelProps) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="appearance-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus() }}>
        <div className="appearance-heading">
          <Dialog.Title>Settings</Dialog.Title>
          <Dialog.Close asChild><Button className="icon-button" aria-label="Close settings"><X size={16} /></Button></Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">Manage the proof workspace, appearance, and marketplace catalog.</Dialog.Description>
        <Tabs value={section} onValueChange={onSectionChange}>
          <TabsList className="proof-tab-list settings-sections" aria-label="Settings sections">
            <TabsTrigger value="workspace">Proof workspace</TabsTrigger>
            <TabsTrigger value="appearance">Appearance</TabsTrigger>
            <TabsTrigger value="marketplace">Marketplace</TabsTrigger>
          </TabsList>
          <TabsContent value="workspace">
            <div className="appearance-fields">
              <label className="settings-checkbox">
                <input type="checkbox" checked={settings.guideExpanded}
                  onChange={(event) => onDisplayChange({ guideExpanded: event.currentTarget.checked })} />
                Open proof guides by default
              </label>
              <label className="appearance-slider">
                <span>Maximum guide height</span><output>{settings.guideHeight} px</output>
                <input type="range" {...guideHeightLimits} value={settings.guideHeight} aria-label="Maximum guide height"
                  onChange={(event) => onDisplayChange({ guideHeight: event.currentTarget.valueAsNumber })} />
              </label>
              <label className="settings-checkbox">
                <input type="checkbox" checked={settings.wrapTargets}
                  onChange={(event) => onDisplayChange({ wrapTargets: event.currentTarget.checked })} />
                Wrap long inspector targets
              </label>
              <label className="settings-checkbox">
                <input type="checkbox" checked={settings.showInlineGoals}
                  onChange={(event) => onDisplayChange({ showInlineGoals: event.currentTarget.checked })} />
                Show goals beside proof steps
              </label>
              <label className="settings-checkbox">
                <input type="checkbox" checked={settings.showStepTrace}
                  onChange={(event) => onDisplayChange({ showStepTrace: event.currentTarget.checked })} />
                Show Lean step trace
              </label>
            </div>
          </TabsContent>
          <TabsContent value="appearance">
            <div className="appearance-fields">
              <div className="appearance-theme"><label htmlFor="appearance-theme">Theme</label>
                <select id="appearance-theme" value={settings.theme} onChange={(event) => onThemeChange(readTheme(event.currentTarget.value))}>
                  {themeNames.map((name) => <option key={name}>{name}</option>)}
                </select>
              </div>
              <p className="appearance-description">Layout adjustments are saved per theme.</p>
              {layoutFields.map(({ id, label, min, max }) => <label className="appearance-slider" key={id}>
                <span>{label}</span><output>{layout[id]} px</output>
                <input type="range" min={min} max={max} step={1} value={layout[id]}
                  aria-label={label} onChange={(event) => onLayoutChange(id, event.currentTarget.valueAsNumber)} />
              </label>)}
            </div>
          </TabsContent>
          <TabsContent value="marketplace">
            <MarketplaceSettings key={settings.marketplaceRepository} repository={settings.marketplaceRepository}
              onChange={(marketplaceRepository) => onDisplayChange({ marketplaceRepository })} />
          </TabsContent>
        </Tabs>
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="appearance-footer">
          {section === "appearance" && <Button onClick={onReset}>Reset layout</Button>}
          <Dialog.Close asChild><Button variant="outline">Done</Button></Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

function MarketplaceSettings({ repository, onChange }: { repository: string; onChange: (repository: string) => void }) {
  const [value, setValue] = useState(repository)
  const [invalid, setInvalid] = useState(false)
  return <form className="appearance-fields marketplace-settings" onSubmit={(event) => {
    event.preventDefault()
    const next = parseMarketplaceSource(value)
    if (!next) {
      setInvalid(true)
      return
    }
    setValue(next)
    onChange(next)
  }}>
    <label>Catalog repository <input aria-describedby="marketplace-repository-hint" aria-invalid={invalid} spellCheck={false}
      maxLength={200} value={value} onChange={(event) => { setValue(event.currentTarget.value); setInvalid(false) }} /></label>
    <p id="marketplace-repository-hint" className="appearance-description">Enter a public GitHub repository with <code>catalog.json</code> on its default branch.</p>
    {invalid && <p className="appearance-description catalog-error" role="alert">Enter <code>owner/repo</code> or <code>https://github.com/owner/repo</code>.</p>}
    <div className="marketplace-settings-actions">
      <Button variant="default" type="submit">Use catalog</Button>
      <Button variant="outline" onClick={() => {
        setValue(defaultMarketplaceRepository)
        setInvalid(false)
        onChange(defaultMarketplaceRepository)
      }}>Reset to default</Button>
    </div>
  </form>
}
