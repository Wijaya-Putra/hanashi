import type { ReactNode } from 'react'

// One setting in a section: the name and a help line on the left, the control on the right.
export function Row({ name, help, children }: { name: string; help: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-soft pt-3.5 first-of-type:border-t-0 first-of-type:pt-0">
      <div className="min-w-[200px] flex-1">
        <div className="font-semibold">{name}</div>
        <div className="text-[13px] text-muted-foreground">{help}</div>
      </div>
      {children}
    </div>
  )
}
