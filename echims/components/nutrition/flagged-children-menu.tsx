'use client'
import { useState } from 'react'
import Link from 'next/link'
import { ChevronDown, Search } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { cn } from '@/lib/utils'

export type FlaggedChild = { id: number; name: string; level: string; href: string }

const levelTone = (level: string) =>
  level === 'MAM' ? 'text-review' : level === 'Follow-up' ? 'text-brand-muted' : 'text-severe'

// "View child record" on the SAM/MAM banners: every flagged child, searchable by name.
export function FlaggedChildrenMenu({ items }: { items: FlaggedChild[] }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = q ? items.filter((c) => c.name.toLowerCase().includes(q)) : items
  const close = () => { setOpen(false); setQuery('') }
  return (
    <div className="relative shrink-0">
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => (open ? close() : setOpen(true))}
        className={buttonVariants({ variant: 'secondary' })}>
        View child record <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-40" onClick={close} />
          <div className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-xl border border-brand-line bg-white shadow-lg"
            onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
            <div className="max-h-[240px] overflow-y-auto">
              <div className="sticky top-0 z-10 border-b border-brand-line bg-white p-2">
                <div className="relative">
                  <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand-muted" />
                  <Input autoFocus aria-label="Search child" placeholder="Search child…" value={query}
                    onChange={(e) => setQuery(e.target.value)} className="h-9 pl-8 text-sm" />
                </div>
              </div>
              <div className="p-1">
                {shown.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-brand-muted">No matches</p>
                ) : shown.map((c) => (
                  <Link key={c.id} href={c.href} onClick={close}
                    className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-brand-navy outline-none hover:bg-brand-ice focus-visible:bg-brand-ice">
                    <span className="truncate">{c.name}</span>
                    <span className={cn('shrink-0 text-xs font-semibold', levelTone(c.level))}>{c.level}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
