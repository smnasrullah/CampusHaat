/** Pure helpers for the message cache (react-query infinite data: page 0 is the newest). */
import type { ChatMessage } from './socket';

export const PAGE_SIZE = 30;
export interface MessagePage { items: ChatMessage[]; more: boolean }
export interface MessagePages { pages: MessagePage[]; pageParams: unknown[] }

/** Add a message that arrived live. A message already there (my own POST answered first) is not added twice. */
export function appendMessage(data: MessagePages | undefined, message: ChatMessage): MessagePages | undefined {
  if (!data?.pages.length) return data;
  if (data.pages.some((p) => p.items.some((m) => m.id === message.id))) return data;
  const [newest, ...older] = data.pages;
  return { ...data, pages: [{ ...newest, items: [...newest.items, message] }, ...older] };
}

/** Oldest first, as shown on screen. */
export const flatten = (data: MessagePages | undefined): ChatMessage[] => (data ? [...data.pages].reverse().flatMap((p) => p.items) : []);
