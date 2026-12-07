import * as Dialog from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { layoutFields, readTheme, themeNames, type Theme, type ThemeLayout } from "../themes"
import { Button } from "./ui/workspace"

type AppearanceProps = {
  open: boolean
  theme: Theme
  layout: ThemeLayout
  onOpenChange: (open: boolean) => void
  onThemeChange: (theme: Theme) => void
  onLayoutChange: (field: keyof ThemeLayout, value: number) => void
  onReset: () => void
  restoreFocus: () => void
}

export function Appearance({ open, theme, layout, onOpenChange, onThemeChange, onLayoutChange, onReset, restoreFocus }: AppearanceProps) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="appearance-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus() }}>
        <div className="appearance-heading">
          <Dialog.Title>Appearance</Dialog.Title>
          <Dialog.Close asChild><Button className="icon-button" aria-label="Close appearance"><X size={16} /></Button></Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">Change the color theme and adjust its layout.</Dialog.Description>
        <div className="appearance-fields">
          <div className="appearance-theme"><label htmlFor="appearance-theme">Theme</label>
            <select id="appearance-theme" value={theme} onChange={(event) => onThemeChange(readTheme(event.currentTarget.value))}>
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
        <div className="appearance-footer">
          <Button onClick={onReset}>Reset layout</Button>
          <Dialog.Close asChild><Button variant="outline">Done</Button></Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
