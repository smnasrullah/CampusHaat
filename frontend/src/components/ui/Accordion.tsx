import { clsx } from 'clsx';
import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** Sections that open in place. The section appears at once and its text fades in: only opacity and transform
 *  animate (docs/07-UIUX.md "Motion"), and a height animation would move the page under the reader. */
export function Accordion({ items, multiple, defaultOpen = [] }: { items: { id: string; title: string; content: ReactNode }[]; multiple?: boolean; defaultOpen?: string[] }) {
  const base = useId();
  const [open, setOpen] = useState<string[]>(defaultOpen);
  const toggle = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : multiple ? [...o, id] : [id]));
  return (
    <div className="divide-y divide-border rounded-ui-md border border-border bg-card">
      {items.map((item) => {
        const isOpen = open.includes(item.id);
        return (
          <div key={item.id}>
            <h3>
              <button type="button" id={`${base}-h-${item.id}`} aria-expanded={isOpen} aria-controls={`${base}-r-${item.id}`} onClick={() => toggle(item.id)}
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left font-semibold">
                {item.title}
                <ChevronDown className={clsx('h-4 w-4 shrink-0 transition-transform duration-standard ease-standard', isOpen && 'rotate-180')} aria-hidden />
              </button>
            </h3>
            <div id={`${base}-r-${item.id}`} role="region" aria-labelledby={`${base}-h-${item.id}`} hidden={!isOpen} className="anim-fade px-4 pb-4 text-sm text-muted-fg">
              {item.content}
            </div>
          </div>
        );
      })}
    </div>
  );
}
