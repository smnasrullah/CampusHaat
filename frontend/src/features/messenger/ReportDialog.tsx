import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Modal, Select, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

const REPORT_REASONS = ['spam', 'abuse', 'scam', 'other'] as const;
export type ReportTarget = { type: 'messages'; ids: string[] } | { type: 'user'; id: string };

/** Reports one person, or the messages the reporter ticked (up to 20 of one conversation). An admin can open exactly those. */
export function ReportDialog({ target, onClose, onSent }: { target: ReportTarget | null; onClose: () => void; onSent?: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<string>('abuse');
  const [details, setDetails] = useState('');
  const send = useMutation({
    mutationFn: async () => {
      const body = target!.type === 'user'
        ? { target_type: 'user', target_id: target!.id }
        : { target_type: 'message', target_id: target!.ids[0], message_ids: target!.ids };
      await api.post('/reports', { ...body, reason, details: details || null });
    },
    onSuccess: () => onSent?.(),
  });
  const close = () => { send.reset(); setDetails(''); onClose(); };
  const count = target?.type === 'messages' ? target.ids.length : 0;
  return (
    <Modal open={!!target} onClose={close} title={t(target?.type === 'user' ? 'chat.reportUser' : 'chat.reportMessage')}>
      {send.isSuccess ? <Alert tone="success" action={<Button size="sm" onClick={close}>{t('common.close')}</Button>}>{t('chat.reported')}</Alert> : (
        <div className="space-y-4">
          {count > 0 && <p className="text-sm text-muted-fg">{t('chat.reportingCount', { n: count })}</p>}
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <Field label={t('common.reason')}><Select value={reason} onChange={(e) => setReason(e.target.value)}>{REPORT_REASONS.map((r) => <option key={r} value={r}>{t(`chat.reasons.${r}`)}</option>)}</Select></Field>
          <Field label={t('common.details')} hint={t('common.optional')}><Textarea maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} /></Field>
          {target?.type === 'messages' && <p className="text-xs text-muted-fg">{t('chat.reportPrivacy')}</p>}
          <Button className="w-full" variant="danger" loading={send.isPending} onClick={() => send.mutate()}>{t('common.submit')}</Button>
        </div>
      )}
    </Modal>
  );
}
