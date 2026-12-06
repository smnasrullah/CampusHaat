import { ImagePlus, Pencil, Reply, Send, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '@/lib/photos';
import type { ChatMessage } from '@/lib/socket';
import { EmojiPicker } from './EmojiPicker';
import { MAX_BODY } from './util';

export interface ComposerProps {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  canAttach: boolean;
  replyTo: ChatMessage | null;
  replyName: string;
  editing: ChatMessage | null;
  onSend: (text: string, file: File | null) => void;
  onSaveEdit: (text: string) => void;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onTyping: () => void;
  /** the up arrow in an empty box */
  onEditLast: () => void;
  onProblem: (text: string) => void;
  /** Words an admin can put in the box with one click (answering a report). They are edited, then sent like any text. */
  quickReplies?: { id: string; label: string; text: string }[];
}

/** Enter sends, Shift+Enter is a new line, Esc cancels a reply or an edit, ↑ in an empty box edits my last message. */
export function Composer(p: ComposerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const last = useRef(0);
  const { inputRef, editing } = p;

  // starting an edit puts the old text in the box; ending it empties the box
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) { setText(editing.body); wasEditing.current = true; inputRef.current?.focus(); } else if (wasEditing.current) { setText(''); wasEditing.current = false; }
  }, [editing, inputRef]);
  useEffect(() => { if (p.replyTo) inputRef.current?.focus(); }, [p.replyTo, inputRef]);

  // grow with the text, up to about six lines
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text, inputRef]);

  const submit = () => {
    const body = text.trim();
    if (editing) { if (body && body !== editing.body) p.onSaveEdit(body); else p.onCancelEdit(); return; }
    if (!body && !file) return;
    p.onSend(body, file);
    setText('');
    setFile(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape' && (p.replyTo || editing)) { e.preventDefault(); e.stopPropagation(); if (editing) p.onCancelEdit(); else p.onCancelReply(); }
    else if (e.key === 'ArrowUp' && !text && !editing) { e.preventDefault(); p.onEditLast(); }
  };
  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    if (e.target.value && Date.now() - last.current > 2500) { last.current = Date.now(); p.onTyping(); }
  };
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!PHOTO_TYPES.includes(f.type)) return p.onProblem(t('errors.invalid_image'));
    if (f.size > MAX_PHOTO_BYTES) return p.onProblem(t('errors.file_too_large'));
    setFile(f);
  };
  const insert = (emoji: string) => {
    const el = inputRef.current;
    const from = el?.selectionStart ?? text.length, to = el?.selectionEnd ?? text.length;
    setText((v) => (v.slice(0, from) + emoji + v.slice(to)).slice(0, MAX_BODY));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + emoji.length, from + emoji.length); });
  };

  const quick = (words: string) => {
    setText((v) => (v.trim() ? `${v.replace(/\s+$/, '')}\n${words}` : words).slice(0, MAX_BODY));
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div className="border-t border-border p-2 sm:p-3">
      {!!p.quickReplies?.length && !editing && (
        <div role="group" aria-label={t('admin.support.quick.label')} className="scroll-fade mb-2 flex gap-1.5 overflow-x-auto pb-1">
          {p.quickReplies.map((q) => <button key={q.id} type="button" className="chip shrink-0" onClick={() => quick(q.text)}>{q.label}</button>)}
        </div>
      )}
      {(p.replyTo || editing) && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-xs">
          {editing ? <Pencil className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : <Reply className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{editing ? t('chat.editing') : t('chat.replyingTo', { name: p.replyName })}</p>
            {!editing && p.replyTo && <p className="truncate text-muted-fg">{p.replyTo.body || t('chat.photo')}</p>}
          </div>
          <button type="button" className="grid h-7 w-7 place-items-center rounded-md hover:bg-card" onClick={editing ? p.onCancelEdit : p.onCancelReply} aria-label={t(editing ? 'chat.cancelEdit' : 'chat.cancelReply')}><X className="h-4 w-4" aria-hidden /></button>
        </div>
      )}
      {file && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-xs">
          <ImagePlus className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <button type="button" className="grid h-7 w-7 place-items-center rounded-md hover:bg-card" onClick={() => setFile(null)} aria-label={t('chat.removePhoto')}><X className="h-4 w-4" aria-hidden /></button>
        </div>
      )}
      <div className="flex items-end gap-1 sm:gap-2">
        {p.canAttach && !editing && (
          <label className="icon-btn cursor-pointer focus-within:ring-2 focus-within:ring-primary/40">
            <ImagePlus className="h-5 w-5" aria-hidden />
            <span className="sr-only">{t('chat.attach')}</span>
            <input type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        )}
        <EmojiPicker onPick={insert} />
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          maxLength={MAX_BODY}
          className="input min-h-11 max-h-40 flex-1 resize-none py-2.5"
          aria-label={t('msg.type')}
          placeholder={t('msg.type')}
          enterKeyHint="send"
          onChange={onChange}
          onKeyDown={onKeyDown}
        />
        <Button type="button" onClick={submit} disabled={editing ? !text.trim() : !text.trim() && !file} aria-label={t(editing ? 'common.save' : 'msg.send')}>
          <Send className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">{t(editing ? 'common.save' : 'msg.send')}</span>
        </Button>
      </div>
    </div>
  );
}
