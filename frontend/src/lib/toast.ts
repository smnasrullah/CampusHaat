/** Short messages after an action. Rendered by <Toaster/> into two live regions that are always on the page. */
export interface Toast { id: number; tone: 'success' | 'danger' | 'primary'; text: string; action?: { label: string; run: () => void } }

let items: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const publish = (v: Toast[]) => { items = v; listeners.forEach((l) => l()); };

export const toastStore = {
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  get: () => items,
};
export const dismissToast = (id: number) => publish(items.filter((t) => t.id !== id));
function push(t: Omit<Toast, 'id'>, ms: number) {
  const id = next++;
  publish([...items.filter((x) => x.text !== t.text).slice(-2), { ...t, id }]);
  if (ms) setTimeout(() => dismissToast(id), ms);
  return id;
}
export const toast = {
  success: (text: string) => push({ tone: 'success', text }, 5000),
  error: (text: string) => push({ tone: 'danger', text }, 8000),
  /** Stays until dismissed or the button is used. */
  ask: (text: string, label: string, run: () => void) => push({ tone: 'primary', text, action: { label, run } }, 0),
};
