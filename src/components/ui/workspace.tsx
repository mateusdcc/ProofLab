import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { Command as CommandPrimitive } from "cmdk"
import { Search } from "lucide-react"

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

export function CommandDialog({ open, onOpenChange, children, title = "Command palette", placeholder = "Type a command or search…" }: {
  open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode; title?: string; placeholder?: string
}) {
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay" />
      <DialogPrimitive.Content className="command-dialog">
        <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="sr-only">Search and select an action.</DialogPrimitive.Description>
        <CommandPrimitive loop>
          <div className="command-input"><Search size={17} /><CommandPrimitive.Input autoFocus placeholder={placeholder} /><kbd>Esc</kbd></div>
          <CommandPrimitive.List className="command-list">
            <CommandPrimitive.Empty className="command-empty">No matches.</CommandPrimitive.Empty>
            {children}
          </CommandPrimitive.List>
        </CommandPrimitive>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}

export const CommandGroup = CommandPrimitive.Group
export const CommandItem = CommandPrimitive.Item
