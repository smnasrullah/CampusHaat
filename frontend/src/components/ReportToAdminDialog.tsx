import '@/i18n/later';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Chip, Field, Input, LinkButton, Modal, Textarea } from '@/components/ui';
import { JoinButtons } from '@/components/guest';
import { errorMessage, api } from '@/lib/api';
import { newClientMsgId } from '@/lib/chatCache';
import { num } from '@/i18n';
import { useAuth } from '@/store/auth';

export const REPORT_CATEGORIES = ['bug', 'payment', 'delivery', 'account', 'abuse', 'other'] as const;
type Category = (typeof REPORT_CATEGORIES)[number];
interface Sent { id: string; conversation_id: string }

/** Same limits as POST /support/reports (services/support_reports.py). */
const MAX = 1500, MIN = 10, LINK_MAX = 300;
const HTTPS_LINK = /^https:\/\/[^\s<>"'`\\/]+\.[^\s<>"'`\\/]+(?:[/?#][^\s<>"'`\\]*)?$/;

/**
 * "Report to admin": a message from the signed-in account to the admin team (it opens in their Inbox -> Reports and the
 * answer arrives in the sender's messages). Guests are asked to log in: nothing anonymous is accepted.
 */
export function ReportToAdminDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const signedIn = useAuth((s) => !!s.me);
  return (
    <Modal open={open} onClose={onClose} title={t('report.title')}>
      {signedIn ? <ReportForm onClose={onClose} /> : (
        <div className="space-y-4">
          <p className="font-semibold">{t('report.guestTitle')}</p>
          <p className="text-sm text-muted-fg">{t('report.guestText')}</p>
          <JoinButtons />
        </div>
      )}
    </Modal>
  );
}

function ReportForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [category, setCategory] = useState<Category | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const retryKey = useRef(newClientMsgId()); // the same key for every try of this report: a lost answer never sends it twice

  const words = text.trim().length;
  const tooShort = words < MIN;
  const linkBad = link.trim() !== '' && (link.trim().length > LINK_MAX || !HTTPS_LINK.test(link.trim()));
  const send = useMutation({
    mutationFn: async () => (await api.post<Sent>('/support/reports', {
      category, text: text.trim(), ...(link.trim() ? { screenshot_url: link.trim() } : {}), client_msg_id: retryKey.current,
    })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['convs'] }),
  });

  if (send.data) {
    return (
      <div className="space-y-4">
        <Alert tone="success">{t('report.sent')}</Alert>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          <LinkButton to={`/app/messages?c=${send.data.conversation_id}`} onClick={onClose}>{t('report.openChat')}</LinkButton>
        </div>
      </div>
    );
  }
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (category && !tooShort && !linkBad) send.mutate(); }}>
      <p className="text-sm text-muted-fg">{t('report.intro')}</p>
      <Field group label={t('report.category')}>
        <div className="mt-1 flex flex-wrap gap-2">
          {REPORT_CATEGORIES.map((c) => <Chip key={c} selected={category === c} onClick={() => setCategory(c)}>{t(`report.categories.${c}`)}</Chip>)}
        </div>
      </Field>
      <Field label={t('report.text')} error={text && tooShort ? t('report.min', { n: num(MIN) }) : undefined}>
        <Textarea rows={5} maxLength={MAX} value={text} placeholder={t('report.placeholder')} onChange={(e) => setText(e.target.value)} />
      </Field>
      <p className="-mt-3 text-right text-xs text-muted-fg" aria-live="off">{t('report.counter', { n: num(text.length, { useGrouping: false }), max: num(MAX, { useGrouping: false }) })}</p>
      <Field label={t('report.link')} hint={t('report.linkHint')} error={linkBad ? t('errors.report_link_invalid') : undefined}>
        <Input type="url" inputMode="url" autoComplete="off" maxLength={LINK_MAX} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
      </Field>
      {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" loading={send.isPending} disabled={!category || tooShort || linkBad}>{t('report.send')}</Button>
      </div>
    </form>
  );
}
