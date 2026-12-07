/** /dev/ui: every primitive in every state, for review in both themes, both languages, each role skin and with
 *  effects reduced. Development builds only (App.tsx drops the route and this chunk from production builds).
 *  The gallery's own labels are for developers and stay in English; the components inside use real i18n keys. */
import { Heart, Inbox, ShoppingCart } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { LangToggle, ThemeToggle } from '@/components/shared';
import { Logo } from '@/components/brand/Logo';
import {
  Accordion, Alert, Avatar, Badge, Breadcrumb, Button, Chip, EmptyState, ErrorState, Field, IconButton, Input, Modal, Pagination, Popover, Price,
  QuantityStepper, Rating, Select, Sheet, Skeleton, Stepper, Tabs, Textarea, Tooltip,
} from '@/components/ui';
import { setReduceEffects, useReduceEffects } from '@/lib/effects';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border pt-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="flex flex-wrap items-start gap-4">{children}</div>
    </section>
  );
}

const ROLES = ['user', 'shop', 'delivery', 'admin'] as const;

export default function UiGallery() {
  const reduced = useReduceEffects();
  const [role, setRole] = useState<(typeof ROLES)[number]>('user');
  const [qty, setQty] = useState(1);
  const [page, setPage] = useState(3);
  const [chip, setChip] = useState(true);
  const [sheet, setSheet] = useState<null | 'right' | 'bottom' | 'full'>(null);
  const [modal, setModal] = useState(false);
  const pickRole = (r: (typeof ROLES)[number]) => { setRole(r); document.documentElement.dataset.role = r; };

  return (
    <div className="space-y-6">
      <header className="sticky top-[var(--header-h)] z-10 flex flex-wrap items-center gap-3 border-b border-border bg-bg py-3">
        <h1 className="mr-auto text-2xl font-semibold">UI gallery</h1>
        <LangToggle />
        <ThemeToggle />
        <Select aria-label="Role skin" value={role} onChange={(e) => pickRole(e.target.value as typeof role)} className="!w-36">
          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reduced} onChange={(e) => setReduceEffects(e.target.checked)} /> Reduce effects</label>
      </header>

      <Section title="Brand">
        <Logo /><Logo variant="mark" size="xl" animated /><Logo variant="mark" size="md" /><Logo variant="mark" size="sm" /><Logo variant="wordmark" /><span className="rounded bg-primary p-2 text-primary-fg"><Logo inverse /></span>
      </Section>

      <Section title="Buttons">
        <Button>Primary</Button><Button variant="secondary">Secondary</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Danger</Button>
        <Button size="sm">Small</Button><Button size="lg">Large</Button><Button loading>Loading</Button><Button disabled>Disabled</Button>
      </Section>

      <Section title="Icon buttons">
        <IconButton label="Cart" icon={ShoppingCart} /><IconButton label="Cart" icon={ShoppingCart} badge={3} /><IconButton label="Saved" icon={Heart} badge={12} />
      </Section>

      <Section title="Fields">
        <div className="w-72"><Field label="Name" hint="As on your NID"><Input placeholder="Type here" /></Field></div>
        <div className="w-72"><Field label="Email" error="Enter a valid email address."><Input defaultValue="not-an-email" /></Field></div>
        <div className="w-72"><Field label="Condition"><Select><option>New</option><option>Used</option></Select></Field></div>
        <div className="w-72"><Field label="Description"><Textarea /></Field></div>
        <div className="w-72"><Field label="Disabled"><Input disabled value="Cannot change" readOnly /></Field></div>
      </Section>

      <Section title="Badges, chips, ratings, prices, avatars">
        {(['muted', 'primary', 'success', 'warn', 'danger'] as const).map((t) => <Badge key={t} tone={t}>{t}</Badge>)}
        <Chip selected={chip} onClick={() => setChip(!chip)}>Toggle chip</Chip><Chip onRemove={() => {}}>Removable</Chip>
        <Rating value={4.5} count={12} /><Rating value={4.5} count={12} size="md" /><Rating value={0} count={0} />
        <Price value="1450" /><Price value="1450" size="lg" /><Price value="1450.50" tag />
        <Avatar name="Rahim" /><Avatar name="সুমি" size={56} />
      </Section>

      <Section title="Quantity, steps, pages, crumbs">
        <QuantityStepper value={qty} max={5} onChange={setQty} label="Quantity" />
        <div className="w-full max-w-xl"><Stepper steps={['Address', 'Delivery', 'Review']} current={1} /></div>
        <Pagination page={page} pages={20} onPage={setPage} />
        <Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'Browse', to: '/browse' }, { label: 'This page' }]} />
      </Section>

      <Section title="Tabs and accordion">
        <div className="w-full max-w-xl">
          <Tabs label="Example" tabs={[{ id: 'a', label: 'Details', panel: <p>Panel one</p> }, { id: 'b', label: 'Seller reviews', badge: 4, panel: <p>Panel two</p> }, { id: 'c', label: 'Ask the seller', panel: <p>Panel three</p> }]} />
        </div>
        <div className="w-full max-w-xl"><Accordion items={[{ id: '1', title: 'First section', content: 'Opens at once; the text fades in.' }, { id: '2', title: 'Second section', content: 'Only one open at a time.' }]} /></div>
      </Section>

      <Section title="Overlays">
        <Tooltip content="Extra words for a named control"><Button variant="secondary">Tooltip</Button></Tooltip>
        <Popover label="Example" trigger={<Button variant="secondary">Popover</Button>}><p className="p-3 text-sm">A panel at its button.</p></Popover>
        <Button variant="secondary" onClick={() => setSheet('right')}>Sheet right</Button>
        <Button variant="secondary" onClick={() => setSheet('bottom')}>Sheet bottom</Button>
        <Button variant="secondary" onClick={() => setSheet('full')}>Sheet full</Button>
        <Button variant="secondary" onClick={() => setModal(true)}>Modal</Button>
        <Sheet open={!!sheet} side={sheet ?? 'right'} onClose={() => setSheet(null)} title="Sheet" footer={<Button className="w-full" onClick={() => setSheet(null)}>Done</Button>}>
          {Array.from({ length: 12 }, (_, i) => <p key={i} className="py-2">Row {i + 1}</p>)}
        </Sheet>
        <Modal open={modal} onClose={() => setModal(false)} title="Modal"><p>Content</p></Modal>
      </Section>

      <Section title="States">
        <div className="w-full max-w-md"><EmptyState icon={<Inbox className="h-7 w-7" />} title="Nothing here yet" hint="What to do next." action={<Button>Do it</Button>} /></div>
        <div className="w-full max-w-md"><ErrorState error={new Error('example')} onRetry={() => {}} /></div>
        <div className="w-full max-w-md space-y-2"><Skeleton className="h-6 w-40" /><Skeleton className="aspect-[4/5] w-48" /></div>
        <div className="w-full max-w-md space-y-2"><Alert tone="warn">Warning</Alert><Alert tone="success">Success</Alert><Alert tone="danger">Danger</Alert><Alert tone="primary">Info</Alert></div>
      </Section>
    </div>
  );
}
