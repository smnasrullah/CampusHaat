import { useId, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';

const LENGTH = 6;
/** Bangla digits (U+09E6-09EF, what a Bangla keyboard or a copied code may carry) count as 0-9; anything else is dropped. */
const onlyDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6)).replace(/\D/g, '');

/**
 * Six boxes for a 6-digit code. `value` is the digits typed so far (no gaps, at most six): box i shows value[i].
 * Typing and pasting fill forward from the first empty box, Backspace on an empty box clears the one before it,
 * and a paste of "123456" or "123 456" fills them all. The first box carries `one-time-code` so phones offer the code.
 */
export function OtpInput({ value, onChange, autoFocus, disabled, label, error }: {
  value: string; onChange: (value: string) => void; autoFocus?: boolean; disabled?: boolean; label: string; error?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const code = onlyDigits(value).slice(0, LENGTH);
  const note = error ? `${id}-error` : undefined;
  const focus = (i: number) => refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();

  /**
   * Put `digits` at box `at` (never past the first empty box, so the code stays gap-free) and follow the caret.
   * A whole code (six digits: a paste, or one-time-code autofill landing in any box) replaces everything.
   */
  const put = (at: number, digits: string) => {
    if (!digits) return;
    const start = digits.length >= LENGTH ? 0 : Math.min(at, code.length);
    const next = (code.slice(0, start) + digits + code.slice(start + digits.length)).slice(0, LENGTH);
    onChange(next);
    focus(start + digits.length);
  };

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (i < code.length) onChange(code.slice(0, i) + code.slice(i + 1)); // a filled box: clear it, stay
      else if (i > 0) { onChange(code.slice(0, i - 1) + code.slice(i)); focus(i - 1); } // an empty one: clear the one on the left and go there
    } else if (e.key === 'ArrowLeft') { e.preventDefault(); focus(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); focus(i + 1); }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    put(i, onlyDigits(e.clipboardData.getData('text')).slice(0, LENGTH));
  };

  return (
    <div>
      <label htmlFor={`${id}-0`} className="label">{label}</label>
      <div role="group" aria-label={label} aria-describedby={note} className="flex justify-center gap-2 sm:justify-start">
        {Array.from({ length: LENGTH }, (_, i) => (
          <input
            key={i}
            id={`${id}-${i}`}
            ref={(el) => { refs.current[i] = el; }}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            autoFocus={autoFocus && i === 0}
            disabled={disabled}
            value={code[i] ?? ''}
            aria-label={t('verify.digit', { n: num(i + 1), total: num(LENGTH) })}
            aria-invalid={error ? true : undefined}
            onFocus={(e) => e.target.select()}
            onChange={(e) => put(i, onlyDigits(e.target.value))}
            onKeyDown={(e) => onKeyDown(i, e)}
            onPaste={(e) => onPaste(i, e)}
            className="input h-12 w-full min-w-0 max-w-12 flex-1 !px-0 text-center text-xl font-semibold tabular-nums sm:!text-xl"
          />
        ))}
      </div>
      {error && <p id={note} className="mt-1 text-xs text-danger" role="alert">{error}</p>}
    </div>
  );
}
