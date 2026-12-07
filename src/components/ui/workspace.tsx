import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { Command as CommandPrimitive, useCommandState } from "cmdk"
import { Search, X } from "lucide-react"

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "outline" | "ghost" }

// shadcn's local-component pattern keeps the workspace's variants and styling in this project.
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className = "", variant = "ghost", type = "button", ...props }, ref,
) {
  return <button ref={ref} type={type} className={`button button-${variant} ${className}`} {...props} />
})

export const Tabs = TabsPrimitive.Root
export const TabsList = TabsPrimitive.List
export const TabsTrigger = TabsPrimitive.Trigger
export const TabsContent = TabsPrimitive.Content

type CommandDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
  title?: string
  placeholder?: string
  preview?: (value: string) => ReactNode
}

export function CommandDialog({ open, onOpenChange, title = "Command palette", ...body }: CommandDialogProps) {
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay" />
      <DialogPrimitive.Content className={"command-dialog" + (body.preview ? " command-dialog-wide" : "")}>
        <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="sr-only">{body.preview ? "Browse topics or open one in an editor tab." : "Search and select an action."}</DialogPrimitive.Description>
        <CommandBody key={title} {...body} />
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}

function CommandBody({ children, placeholder = "Type a command or search…", preview }: Omit<CommandDialogProps, "open" | "onOpenChange" | "title">) {
  return <CommandPrimitive loop filter={preview ? matchPreviewTopic : undefined}>
    <div className="command-input">
      <Search size={17} /><CommandPrimitive.Input autoFocus placeholder={placeholder} />
      <DialogPrimitive.Close asChild>
        <button type="button" className="command-dismiss" aria-label="Close command palette"><kbd>Esc</kbd><X size={16} /></button>
      </DialogPrimitive.Close>
    </div>
    <div className={preview ? "command-split" : undefined}>
      <CommandPrimitive.List className="command-list">
        <CommandPrimitive.Empty className="command-empty">No matches.</CommandPrimitive.Empty>
        {children}
      </CommandPrimitive.List>
      {preview && <CommandPreview render={preview} />}
    </div>
  </CommandPrimitive>
}

function matchPreviewTopic(_value: string, query: string, keywords?: string[]) {
  const search = query.trim().toLowerCase()
  const names = keywords?.map((keyword) => keyword.toLowerCase()) ?? []
  if (names.includes(search)) return 1
  if (names.some((name) => name.startsWith(search))) return 0.85
  return names.some((name) => name.includes(search)) ? 0.6 : 0
}

function CommandPreview({ render }: { render: (value: string) => ReactNode }) {
  const selected = useCommandState((state) => state.filtered.count ? state.value : "")
  return <div className="command-preview" aria-label="Documentation preview">{render(selected)}</div>
}

export const CommandGroup = CommandPrimitive.Group
export const CommandItem = CommandPrimitive.Item
