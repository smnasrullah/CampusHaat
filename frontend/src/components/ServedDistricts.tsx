import { useDistricts, useLocalName } from '@/lib/hooks';

/** The districts a courier serves: a row of toggles (the base district is always served). */
export function ServedDistricts({ id, value, onChange, base }: { id?: string; value: string[]; onChange: (ids: string[]) => void; base: string }) {
  const { data: districts = [] } = useDistricts();
  const local = useLocalName();
  return (
    <div id={id} tabIndex={-1} className="flex max-h-56 flex-wrap gap-2 overflow-auto rounded-ui-md border border-field-border p-3">
      {districts.map((d) => {
        const on = d.id === base || value.includes(d.id);
        return <button type="button" key={d.id} className="chip min-h-12" aria-pressed={on} disabled={d.id === base} onClick={() => onChange(on ? value.filter((x) => x !== d.id) : [...value, d.id])}>{local(d)}</button>;
      })}
    </div>
  );
}
