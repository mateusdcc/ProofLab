import { useEffect, useRef, type ReactNode } from "react"
import { ArrowLeft, ArrowRight, BookOpen, BookText, Check, FileCode2, PanelRight, Store, X } from "lucide-react"
import type { Entry } from "../deck"
import type { ReferenceDoc } from "../proofReference"
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/workspace"
import { ReferenceArticle } from "./ReferenceDoc"

export function Workbench({ activeTab, onTabChange, children }: {
  activeTab: string
  onTabChange: (tab: string) => void
  children: ReactNode
}) {
  return <main className="main-pane">
    <Tabs value={activeTab} onValueChange={onTabChange} className="workbench-tabs" activationMode="manual">
      {children}
    </Tabs>
  </main>
}

export function WorkbenchTabs({ entry, complete, previous, next, viewerOpen, showViewer, select, tabs, activeTab, closeDoc }: {
  entry: Entry
  complete: boolean
  previous?: Entry
  next?: Entry
  viewerOpen: boolean
  showViewer: () => void
  select: (entry: Entry) => void
  tabs: ReferenceDoc[]
  activeTab: string
  closeDoc: (id: string) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current?.querySelector('[data-state="active"]')?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [activeTab])
  return <div className="entry-tabs">
    <TabsList className="tab-strip" aria-label="Open editor tabs" ref={strip}>
      <TabsTrigger className="entry-tab" value="proof">
        <FileCode2 size={15} /><span>{entry.id.replaceAll("_", "-")}{entry.kind === "definition" ? "" : ".proof"}</span>
        {complete && <Check size={13} className="done-text" />}
      </TabsTrigger>
      <TabsTrigger className="entry-tab marketplace-tab" value="marketplace"><Store size={15} /><span>Marketplace</span></TabsTrigger>
      <TabsTrigger className="entry-tab" value="documentation"><BookText size={15} /><span>Documentation</span></TabsTrigger>
      {tabs.map((doc) => <div className="documentation-tab" key={doc.id}>
        <TabsTrigger className="entry-tab" value={doc.id} title={doc.title}>
          <BookOpen size={14} /><span>{doc.title}</span>
        </TabsTrigger>
        <Button className="icon-button close-doc-tab" title={"Close " + doc.title} aria-label={"Close documentation for " + doc.title}
          onClick={() => closeDoc(doc.id)}><X size={13} /></Button>
      </div>)}
    </TabsList>
    {activeTab !== "marketplace" && <div className="entry-tools">
      {activeTab !== "documentation" && <><Button className="icon-button" title="Previous entry" aria-label="Previous entry" disabled={!previous} onClick={() => previous && select(previous)}><ArrowLeft size={15} /></Button>
      <Button className="icon-button" title="Next proposition" aria-label="Next proposition" disabled={!next} onClick={() => next && select(next)}><ArrowRight size={15} /></Button></>}
      {!viewerOpen && <Button className="show-viewer" title="Show inspector" aria-label="Show proof viewer" onClick={showViewer}><PanelRight size={15} /> Inspector</Button>}
    </div>}
  </div>
}

export function DocumentationPages({ children, tabs, activeTab, resolveEntry, select }: {
  children: ReactNode
  tabs: ReferenceDoc[]
  activeTab: string
  resolveEntry: (doc: ReferenceDoc) => Entry | undefined
  select: (entry: Entry) => void
}) {
  return <>
    <TabsContent value="proof" forceMount hidden={activeTab !== "proof"} className="proof-workspace">{children}</TabsContent>
    {tabs.map((doc) => {
      const entry = resolveEntry(doc)
      return <TabsContent value={doc.id} className="documentation-page" key={doc.id}>
        <ReferenceArticle doc={doc} openEntry={entry ? () => select(entry) : undefined} />
      </TabsContent>
    })}
  </>
}
