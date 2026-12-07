import { Smile } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover } from '@/components/ui';

export const EMOJI = [
  '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '😉',
  '😊', '😍', '🥰', '😘', '😎', '🤔', '😐', '😴', '😢', '😭',
  '😡', '😱', '🙏', '👍', '👎', '👏', '🙌', '💪', '👌', '✌️',
  '🤝', '👋', '❤️', '💔', '🔥', '✨', '🎉', '💯', '✅', '❌',
  '📚', '📖', '✏️', '💻', '🎓', '🏫', '📦', '🚚', '🛒', '💰',
  '⏰', '📅', '📍', '📞', '📷', '🍔', '☕', '🌙', '☀️', '🌧️',
];
const COLUMNS = 10;

/** A grid of common emoji. Arrow keys move, Home / End jump, Enter or Space picks, Esc closes (the popover does that). */
function Grid({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useTranslation();
  const [at, setAt] = useState(0);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (to: number) => {
    const i = Math.max(0, Math.min(EMOJI.length - 1, to));
    setAt(i);
    cells.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (step !== undefined) { e.preventDefault(); move(at + step); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(EMOJI.length - 1); }
  };
  return (
    <div role="group" aria-label={t('chat.emoji')} className="grid w-[17.5rem] max-w-full grid-cols-10 gap-0.5" onKeyDown={onKey}>
      {EMOJI.map((e, i) => (
        <button key={e} ref={(el) => { cells.current[i] = el; }} type="button" tabIndex={i === at ? 0 : -1} onFocus={() => setAt(i)} onClick={() => onPick(e)}
          className="grid h-7 w-7 place-items-center rounded-md text-lg hover:bg-muted focus-visible:bg-muted">
          {e}
        </button>
      ))}
    </div>
  );
}

export function EmojiPicker({ onPick, disabled }: { onPick: (emoji: string) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <Popover label={t('chat.emoji')} placement="top-start" trigger={<button type="button" className="icon-btn" aria-label={t('chat.emoji')} disabled={disabled}><Smile className="h-5 w-5" aria-hidden /></button>}>
      {(close) => <Grid onPick={(e) => { onPick(e); close(); }} />}
    </Popover>
  );
}
