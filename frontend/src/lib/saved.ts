/** Wishlist and cart: the screen changes at once, the server confirms, and a refusal puts things back. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isMember, useAuth } from '@/store/auth';
import { api, errorMessage, type CartLine, type Listing } from './api';
import { withLine, withWish } from './savedCache';
import { toast } from './toast';

export function useWishlist() {
  const userId = useAuth((s) => (isMember(s.me) ? s.me.id : undefined)); // only a student / teacher account has one: the server answers 403 to the others
  return useQuery({ queryKey: ['wishlist', userId], enabled: !!userId, queryFn: async () => (await api.get<Listing[]>('/wishlist')).data });
}
export function useCart() {
  const userId = useAuth((s) => (isMember(s.me) ? s.me.id : undefined));
  return useQuery({ queryKey: ['cart', userId], enabled: !!userId, queryFn: async () => (await api.get<CartLine[]>('/cart')).data });
}

function useOptimistic<T, V>(name: 'wishlist' | 'cart', send: (v: V) => Promise<unknown>, next: (list: T[], v: V) => T[], done?: (v: V) => string | undefined) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const userId = useAuth((s) => s.me?.id);
  const key = [name, userId];
  return useMutation({
    mutationKey: [name],
    scope: { id: name }, // quick taps are sent in the order they were made
    mutationFn: send,
    onMutate: async (v: V) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<T[]>(key);
      qc.setQueryData<T[]>(key, next(before ?? [], v));
      return { before };
    },
    onSuccess: (_d, v) => { const text = done?.(v); if (text) toast.success(text); },
    onError: (e, _v, ctx) => { qc.setQueryData(key, ctx?.before); toast.error(errorMessage(e, t)); },
    // refetch only after the last queued change, so an earlier answer cannot overwrite a later tap
    onSettled: () => { if (qc.isMutating({ mutationKey: [name] }) === 1) qc.invalidateQueries({ queryKey: key }); },
  });
}

export function useSetWish() {
  const { t } = useTranslation();
  return useOptimistic<Listing, { listing: Listing; saved: boolean }>(
    'wishlist',
    ({ listing, saved }) => (saved ? api.put(`/wishlist/${listing.id}`) : api.delete(`/wishlist/${listing.id}`)),
    (list, v) => withWish(list, v.listing, v.saved),
    (v) => t(v.saved ? 'wishlist.added' : 'wishlist.removed'),
  );
}

/** quantity 0 takes the item out. */
export function useSetCart() {
  const { t } = useTranslation();
  return useOptimistic<CartLine, { listing: Listing; quantity: number; announce?: boolean }>(
    'cart',
    ({ listing, quantity }) => (quantity > 0 ? api.put(`/cart/${listing.id}`, { quantity }) : api.delete(`/cart/${listing.id}`)),
    (lines, v) => withLine(lines, v.listing, v.quantity),
    (v) => (v.announce ? t(v.quantity > 0 ? 'cart.added' : 'cart.removed') : undefined),
  );
}
