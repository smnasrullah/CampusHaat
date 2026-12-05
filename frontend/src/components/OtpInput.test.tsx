// @vitest-environment jsdom
/** The six-box code field: paste, typing, Backspace, autofill hints and the names a screen reader hears. */
import { fireEvent, screen } from '@testing-library/react';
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

  it('a pasted full code replaces a full code, wherever the focus is', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.paste('123456');
    await user.click(boxes()[5]);
    await user.paste('654321');
    expect(digits()).toBe('6|5|4|3|2|1');
    expect(changed).toHaveBeenLastCalledWith('654321');
  });

  it('a pasted full code replaces a partial one', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.keyboard('1');
    expect(document.activeElement).toBe(boxes()[1]);
    await user.paste('987654');
    expect(digits()).toBe('9|8|7|6|5|4');
  });

  it('a short paste continues the code instead of replacing it', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.keyboard('12');
    await user.paste('34');
    expect(digits()).toBe('1|2|3|4||');
  });

  it('autofill of a whole code into one box fills every box', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.keyboard('1');
    fireEvent.change(boxes()[3], { target: { value: '246810' } }); // what one-time-code autofill does
    expect(digits()).toBe('2|4|6|8|1|0');
    expect(changed).toHaveBeenLastCalledWith('246810');
  });

  it('reads Bangla digits as 0-9 when pasted, typed or autofilled', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.paste('১২৩৪৫৬');
    expect(digits()).toBe('1|2|3|4|5|6');
    await user.click(boxes()[0]);
    await user.paste('০৯');
    expect(digits()).toBe('0|9|3|4|5|6');
    fireEvent.change(boxes()[2], { target: { value: '৯৮৭৬৫৪' } });
    expect(digits()).toBe('9|8|7|6|5|4');
  });

  it('types a Bangla digit as its ASCII digit', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />);
    await user.click(boxes()[0]);
    await user.keyboard('৭');
    expect(digits()).toBe('7|||||');
    expect(changed).toHaveBeenLastCalledWith('7');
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
