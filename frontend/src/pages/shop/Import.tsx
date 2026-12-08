/** Items in and out as a CSV file: download, edit in a spreadsheet, check, then import. All rows or none. */
import '@/i18n/shop';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, LinkButton, PageHeader } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { num } from '@/i18n';
import { api, errorMessage, idem, newIdemKey } from '@/lib/api';
import { saveFile } from '@/lib/download';

interface Problem { row: number; column: string; code: string }
interface Report { create: number; update: number; unchanged: number; errors: Problem[] }

const form = (file: File) => { const body = new FormData(); body.append('file', file); return body; };

export function ShopImport() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ file: File; key: string } | null>(null);
  const check = useMutation({ mutationFn: async (file: File) => (await api.post<Report>('/shop/import/preview', form(file))).data });
  const send = useMutation({
    mutationFn: async ({ file, key }: { file: File; key: string }) => (await api.post<Report>('/shop/import', form(file), { ...idem(key), timeout: 120_000 })).data,
    onSuccess: () => { for (const k of ['shop', 'my-listings', 'listing', 'dashboard']) void qc.invalidateQueries({ queryKey: [k] }); },
  });
  const download = useMutation({
    mutationFn: async () => (await api.get<Blob>('/shop/listings.csv', { responseType: 'blob' })).data,
    onSuccess: (blob) => saveFile(blob, 'campushaat-items.csv'),
  });

  const choose = (file: File | undefined) => {
    if (input.current) input.current.value = ''; // so choosing the same file again (after fixing it) checks it again
    if (!file) return;
    setPicked({ file, key: newIdemKey() });
    send.reset();
    check.mutate(file);
  };
  const problem = (e: Problem) => t(`shop.imp.row.${e.code}`);
  const report = (errors: Problem[]) => {
    // our own column names and sentences only: nothing from the file, so nothing a spreadsheet would run
    const lines = [[t('shop.imp.col.row'), t('shop.imp.col.column'), t('shop.imp.col.problem')], ...errors.map((e) => [e.row, e.column, problem(e)])];
    const text = lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    saveFile(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), 'campushaat-import-errors.csv');
  };
  const d = check.data;
  const changes = d ? d.create + d.update : 0;
  const failed = send.error ?? check.error ?? download.error;

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={t('shop.imp.title')} sub={t('shop.imp.sub')} />
      <section className="card space-y-3 p-4" aria-labelledby="out-h">
        <h2 id="out-h" className="text-base font-semibold">{t('shop.imp.outTitle')}</h2>
        <p className="text-sm text-muted-fg">{t('shop.imp.outText')}</p>
        <Button variant="secondary" loading={download.isPending} onClick={() => download.mutate()}><Download className="h-4 w-4" aria-hidden />{t('shop.imp.download')}</Button>
      </section>

      <section className="card space-y-3 p-4" aria-labelledby="in-h">
        <h2 id="in-h" className="text-base font-semibold">{t('shop.imp.inTitle')}</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-fg">
          {['change', 'add', 'columns', 'stock', 'limit'].map((k) => <li key={k}>{t(`shop.imp.rule.${k}`)}</li>)}
        </ul>
        <label className="btn btn-primary btn-md cursor-pointer focus-within:ring-2 focus-within:ring-primary/40">
          <Upload className="h-4 w-4" aria-hidden />{t('shop.imp.choose')}
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label={t('shop.imp.file')} onChange={(e) => choose(e.target.files?.[0])} />
        </label>
        {picked && <p className="flex items-center gap-2 break-all text-sm"><FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden />{picked.file.name}</p>}
        {check.isPending && <p role="status" className="text-sm text-muted-fg">{t('shop.imp.checking')}</p>}
      </section>

      {failed && <Alert tone="danger">{errorMessage(failed, t)}</Alert>}

      {send.data ? (
        <Alert tone="success" action={<LinkButton to="/shop/listings" size="sm" variant="secondary">{t('shop.imp.seeItems')}</LinkButton>}>
          {t('shop.imp.done', { created: num(send.data.create), updated: num(send.data.update) })}
        </Alert>
      ) : d && (
        <section className="card space-y-3 p-4" aria-labelledby="check-h">
          <h2 id="check-h" className="text-base font-semibold">{t('shop.imp.checked')}</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <li>{t('shop.imp.new', { count: d.create, n: num(d.create) })}</li>
            <li>{t('shop.imp.changed', { count: d.update, n: num(d.update) })}</li>
            <li className="text-muted-fg">{t('shop.imp.same', { count: d.unchanged, n: num(d.unchanged) })}</li>
          </ul>
          {d.errors.length ? (
            <>
              <Alert tone="danger">{t('shop.imp.fix', { count: d.errors.length, n: num(d.errors.length) })}</Alert>
              <DataTable label={t('shop.imp.problems')} rows={d.errors} rowKey={(e) => `${e.row}-${e.column}-${e.code}`} actionsLabel={t('common.actions')} pageSize={20}
                columns={[
                  { header: t('shop.imp.col.row'), numeric: true, cell: (e) => num(e.row) },
                  { header: t('shop.imp.col.column'), cell: (e) => <code>{e.column}</code> },
                  { header: t('shop.imp.col.problem'), cell: problem },
                ]} />
              <Button variant="secondary" onClick={() => report(d.errors)}><Download className="h-4 w-4" aria-hidden />{t('shop.imp.errorReport')}</Button>
            </>
          ) : changes > 0 ? (
            <Button loading={send.isPending} onClick={() => picked && send.mutate(picked)}>{t('shop.imp.go', { count: changes, n: num(changes) })}</Button>
          ) : <p className="text-sm">{t('shop.imp.nothing')}</p>}
        </section>
      )}
    </div>
  );
}
