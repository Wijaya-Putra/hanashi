import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'

export const pill = 'min-h-10 rounded-[20px] border-line-strong bg-card px-4 text-[13px] font-normal shadow-none'

// The card of one section on the Settings screen.
export function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <Card role="region" aria-label={title} className="gap-4 rounded-[14px] border-line px-[22px] py-5 shadow-none">
      <div className="flex flex-col gap-1">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <p className="text-[13px] text-muted-foreground">{help}</p>
      </div>
      {children}
    </Card>
  )
}
