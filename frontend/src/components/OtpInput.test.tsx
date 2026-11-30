// @vitest-environment jsdom
/** The six-box code field: paste, typing, Backspace, autofill hints and the names a screen reader hears. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { OtpInput } from './OtpInput';

setupDom();

const changed = vi.fn();
function Harness({ error, disabled }: { error?: string; disabled?: boolean }) {
  const [value, setValue] = useState('');
  return <OtpInput value={value} onChange={(v) => { changed(v); setValue(v); }} label="Verification code" error={error} disabled={disabled} />;
}
const boxes = () => screen.getAllByRole('textbox') as HTMLInputElement[];
const digits = () => boxes().map((b) => b.value).join('|');

describe('OtpInput', () => {
  it('pastes six digits into six boxes', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.paste('123456');
    expect(digits()).toBe('1|2|3|4|5|6');
    expect(changed).toHaveBeenLastCalledWith('123456');
  });

  it('pastes "123 456" (the space is dropped) from any box', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[3]);
    await user.paste('123 456');
    expect(digits()).toBe('1|2|3|4|5|6');
  });

  it('has one-time-code autocomplete on the first box only', () => {
    renderApp(<Harness />);
    const all = boxes();
    expect(all).toHaveLength(6);
    expect(all[0].getAttribute('autocomplete')).toBe('one-time-code');
    for (const b of all.slice(1)) expect(b.getAttribute('autocomplete')).not.toBe('one-time-code');
    for (const b of all) expect(b.getAttribute('inputmode')).toBe('numeric');
  });

  it('types forward, ignores letters, and backspace moves focus left', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.keyboard('1a2');
    expect(digits()).toBe('1|2||||');
    expect(document.activeElement).toBe(boxes()[2]);
    await user.keyboard('{Backspace}');
    expect(document.activeElement).toBe(boxes()[1]);
    expect(digits()).toBe('1|||||');
    await user.keyboard('{Backspace}');
    expect(document.activeElement).toBe(boxes()[0]);
    expect(digits()).toBe('|||||');
  });

  it('names the group, the label and every digit', () => {
    renderApp(<Harness />);
    expect(screen.getByRole('group', { name: 'Verification code' })).toBeTruthy();
    expect(screen.getByText('Verification code', { selector: 'label' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Digit 1 of 6' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Digit 6 of 6' })).toBeTruthy();
  });

  it('shows an error as an alert and marks the boxes invalid', () => {
    renderApp(<Harness error="That code is not valid." />);
    expect(screen.getByRole('alert').textContent).toBe('That code is not valid.');
    for (const b of boxes()) expect(b.getAttribute('aria-invalid')).toBe('true');
  });

  it('can be disabled', () => {
    renderApp(<Harness disabled />);
    for (const b of boxes()) expect(b.disabled).toBe(true);
  });
});
