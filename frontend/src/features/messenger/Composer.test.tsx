// @vitest-environment jsdom
/** The composer's quick replies (admin answering a report): a click puts the words in the box for editing, it never sends. */
import { createRef } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { Composer, type ComposerProps } from './Composer';

setupDom();

function mount(extra: Partial<ComposerProps> = {}) {
  const onSend = vi.fn();
  const props: ComposerProps = {
    inputRef: createRef<HTMLTextAreaElement>(), canAttach: false, replyTo: null, replyName: '', editing: null, onSend, onSaveEdit: vi.fn(),
    onCancelReply: vi.fn(), onCancelEdit: vi.fn(), onTyping: vi.fn(), onEditLast: vi.fn(), onProblem: vi.fn(), ...extra,
  };
  renderApp(<Composer {...props} />);
  return { onSend, box: () => screen.getByRole('textbox', { name: 'Write a message…' }) as HTMLTextAreaElement };
}

describe('quick replies', () => {
  it('are not there unless given', () => {
    mount();
    expect(screen.queryByRole('group', { name: 'Quick replies' })).toBeNull();
  });

  it('put their words in the box without sending, and add to what is already written', async () => {
    const user = userEvent.setup();
    const { onSend, box } = mount({ quickReplies: [{ id: 'a', label: 'Received', text: 'We have your report.' }, { id: 'b', label: 'More info', text: 'Please send a screenshot.' }] });
    const group = screen.getByRole('group', { name: 'Quick replies' });
    expect(group.querySelectorAll('button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Received' }));
    expect(box().value).toBe('We have your report.');
    await user.click(screen.getByRole('button', { name: 'More info' }));
    expect(box().value).toBe('We have your report.\nPlease send a screenshot.');
    expect(onSend).not.toHaveBeenCalled();
    await user.type(box(), '{Enter}');
    expect(onSend).toHaveBeenCalledWith('We have your report.\nPlease send a screenshot.', null);
  });

  it('are hidden while a message is being edited', () => {
    mount({ quickReplies: [{ id: 'a', label: 'Received', text: 'x' }], editing: { id: 'm', body: 'old' } as ComposerProps['editing'] });
    expect(screen.queryByRole('group', { name: 'Quick replies' })).toBeNull();
  });
});
