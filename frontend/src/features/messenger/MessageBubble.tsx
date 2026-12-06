import { clsx } from 'clsx';
import { AlertCircle, Check, CheckCheck, Clock, Pencil, Reply, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { PrivateImage } from '@/components/PrivateImage';
import type { Conversation } from '@/lib/api';
import type { ChatMessage, Quote } from '@/lib/socket';
import { timeFmt } from './fmt';
import { tickState, type Tick } from './util';

/** System messages are translated from their code; the stored English text is the fallback. */
export function useSystemText() {
  const { t } = useTranslation();
  return (m: Pick<ChatMessage, 'system_code' | 'system_params' | 'body'>) => (m.system_code ? t(`chat.system.${m.system_code}`, { ...m.system_params, defaultValue: m.body }) : m.body);
}

/** The ticks of my own message. Text for screen readers; the "seen" colour sits on a light chip so it reads on any bubble. */
export function Ticks({ state }: { state: Tick }) {
  const { t } = useTranslation();
  const label = t(`chat.tick.${state}`);
  if (state === 'sending') return <span className="inline-flex" title={label}><Clock className="h-3 w-3" aria-hidden /><span className="sr-only">{label}</span></span>;
  if (state === 'failed') return <span className="inline-flex" title={label}><AlertCircle className="h-3 w-3" aria-hidden /><span className="sr-only">{label}</span></span>;
  const Icon = state === 'sent' ? Check : CheckCheck;
  return (
    <span className="inline-flex rounded-full bg-card/90 px-1" title={label}>
      <Icon className={clsx('h-3.5 w-3.5', state === 'seen' ? 'text-info' : 'text-muted-fg')} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function QuoteBlock({ q, name, mine, onJump }: { q: Quote; name: string; mine: boolean; onJump: (id: string) => void }) {
  const { t } = useTranslation();
  const text = q.deleted ? t('chat.removed') : q.body || t('chat.photo');
  return (
    <button type="button" onClick={() => onJump(q.id)} className={clsx('block w-full rounded-lg border-l-4 px-2.5 py-1 text-left text-xs', mine ? 'border-primary-fg/70 bg-primary-fg/15' : 'border-primary bg-fg/10')} aria-label={t('chat.jumpTo', { name })}>
      <span className="block truncate font-semibold">{name}</span>
      <span className={clsx('line-clamp-2 break-words', q.deleted && 'italic')}>{text}</span>
    </button>
  );
}

export interface BubbleProps {
  m: ChatMessage;
  mine: boolean;
  conv: Pick<Conversation, 'others_delivered_seq' | 'others_read_seq'>;
  /** the sender's name when it is shown above the bubble */
  senderName?: string;
  nameOf: (senderId: string | null, fromAdmin: boolean) => string;
  canEdit: boolean;
  canDelete: boolean;
  canReply: boolean;
  selecting: boolean;
  selected: boolean;
  highlighted: boolean;
  error?: string | null;
  attachmentPath: (m: ChatMessage, index: number, thumb: boolean) => string;
  onSelect: (id: string) => void;
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
  onRetry: (m: ChatMessage) => void;
  onDiscard: (m: ChatMessage) => void;
  onJump: (id: string) => void;
  onZoom: (path: string) => void;
}

function Bubble(p: BubbleProps) {
  const { t } = useTranslation();
  const systemText = useSystemText();
  const { m, mine } = p;
  if (m.is_system) return <p id={`msg-${m.id}`} className="py-1 text-center text-xs text-muted-fg">— {systemText(m)} —</p>;

  const action = 'grid h-8 w-8 place-items-center rounded-lg text-muted-fg hover:bg-muted hover:text-fg focus-visible:bg-muted';
  const showActions = !p.selecting && !m.pending && !m.deleted;
  const failed = m.pending === 'failed';
  const label = m.from_admin && !mine ? t('chat.adminName') : p.senderName;

  return (
    <div id={`msg-${m.id}`} className={clsx('group flex items-end gap-1.5 rounded-xl py-0.5 transition-colors', mine && 'flex-row-reverse', p.highlighted && 'bg-primary/10')}>
      {p.selecting && !m.pending && (
        <input type="checkbox" className="mb-2 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={p.selected} onChange={() => p.onSelect(m.id)} aria-label={t('chat.selectMessage', { name: p.nameOf(m.sender_id, m.from_admin) })} />
      )}
      <div className={clsx('min-w-0 max-w-[85%] space-y-1.5 rounded-2xl px-3.5 py-2 text-sm md:max-w-[75%]', mine ? 'bg-primary text-primary-fg' : 'bg-muted', failed && 'opacity-80 ring-1 ring-danger')}>
        {label && <p className="text-xs font-semibold">{label}</p>}
        {m.reply_to && <QuoteBlock q={m.reply_to} mine={mine} name={p.nameOf(m.reply_to.sender_id, m.reply_to.from_admin)} onJump={p.onJump} />}
        {m.deleted ? <p className="italic opacity-80">{t('chat.removed')}</p> : (
          <>
            {Array.from({ length: m.attachment_count }, (_, i) => m.pending
              ? <p key={i} className="text-xs italic opacity-80">{t('chat.photo')}…</p>
              : <PrivateImage key={i} path={p.attachmentPath(m, i, true)} alt={t('chat.photo')} className="max-h-60 rounded-lg" onClick={() => p.onZoom(p.attachmentPath(m, i, false))} />)}
            {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
          </>
        )}
        <p className={clsx('flex items-center justify-end gap-1.5 text-[10px]', !mine && 'text-muted-fg')}>
          {m.edited_at && !m.deleted && <span>{t('chat.edited')}</span>}
          <time dateTime={m.created_at}>{timeFmt(m.created_at)}</time>
          {mine && <Ticks state={tickState(m, p.conv)} />}
        </p>
        {failed && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs font-medium" role="alert">
            <span>{t('chat.notSent')}{p.error ? ` · ${t(`errors.${p.error}`, { defaultValue: t('errors.generic') })}` : ''}</span>
            <button type="button" className="underline underline-offset-2" onClick={() => p.onRetry(m)}>{t('chat.retry')}</button>
            <button type="button" className="underline underline-offset-2" onClick={() => p.onDiscard(m)}>{t('chat.discard')}</button>
          </p>
        )}
      </div>
      {showActions && (
        <div className="flex shrink-0 opacity-70 transition-opacity focus-within:opacity-100 group-hover:opacity-100 md:opacity-0">
          {p.canReply && <button type="button" className={action} onClick={() => p.onReply(m)} aria-label={t('chat.reply')} title={t('chat.reply')}><Reply className="h-4 w-4" aria-hidden /></button>}
          {p.canEdit && <button type="button" className={action} onClick={() => p.onEdit(m)} aria-label={t('chat.edit')} title={t('chat.edit')}><Pencil className="h-4 w-4" aria-hidden /></button>}
          {p.canDelete && <button type="button" className={action} onClick={() => p.onDelete(m)} aria-label={t('chat.delete')} title={t('chat.delete')}><Trash2 className="h-4 w-4" aria-hidden /></button>}
        </div>
      )}
    </div>
  );
}

export const MessageBubble = memo(Bubble);
