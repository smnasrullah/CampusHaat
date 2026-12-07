export interface ChartSeries { key: string; label: string; tone: 'primary' | 'accent' | 'info' | 'success' | 'warn' | 'danger' }
export interface ChartProps {
  data: Record<string, string | number>[];
  xKey: string;
  series: ChartSeries[];
  kind: 'area' | 'bar';
  stacked?: boolean;
  /** Text for a screen reader: what the chart shows, in one sentence. The data also follows as a table. */
  summary: string;
  format?: (n: number) => string;
  xFormat?: (s: string) => string;
  height?: number;
}
