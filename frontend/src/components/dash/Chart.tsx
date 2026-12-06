import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui';
import type { ChartProps } from './chartTypes';

// the chart library is its own file: nothing else in the app pulls it in
const ChartImpl = lazy(() => import('./ChartImpl'));

/** Loads the library when the chart is about to be seen (or at once where the browser cannot tell). */
function useNear() {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return { ref, near };
}

export function Chart(props: ChartProps) {
  const { t } = useTranslation();
  const { ref, near } = useNear();
  const { data, xKey, series, summary, format = String, xFormat = (s: string) => s, height = 220 } = props;
  return (
    <div ref={ref}>
      <figure role="group" aria-label={summary} className="m-0">
        <div aria-hidden>
          {near ? <Suspense fallback={<Skeleton className="h-56 w-full" />}><ChartImpl {...props} /></Suspense> : <div style={{ height }} />}
        </div>
        {/* the same numbers for a screen reader */}
        <div className="sr-only"><table>
          <caption>{summary}</caption>
          <thead><tr><th>{t('dash.chart.when')}</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
          <tbody>{data.map((row) => <tr key={String(row[xKey])}><th scope="row">{xFormat(String(row[xKey]))}</th>{series.map((s) => <td key={s.key}>{format(Number(row[s.key]))}</td>)}</tr>)}</tbody>
        </table></div>
      </figure>
    </div>
  );
}
