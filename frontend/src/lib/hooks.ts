import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/store/auth';
import { api, type Area, type Category, type Institution } from './api';

/** Guests and members get different answers from the same address: `viewer` is part of every such query key.
 *  `ready` waits for the saved session, so a returning member is not first shown the guest page. */
export function useViewer(): { viewer: string; ready: boolean } {
  const viewer = useAuth((s) => s.me?.id ?? 'guest');
  const ready = useAuth((s) => s.ready);
  return { viewer, ready };
}

/** How far a guest may page (backend services/public_view.MAX_RESULTS). */
export const GUEST_MAX_RESULTS = 480;

export const useDistricts = () =>
  useQuery({ queryKey: ['areas', 'districts'], staleTime: Infinity, queryFn: async () => (await api.get<Area[]>('/areas', { params: { level: 2 } })).data });

export const useDivisions = () =>
  useQuery({ queryKey: ['areas', 'divisions'], staleTime: Infinity, queryFn: async () => (await api.get<Area[]>('/areas')).data });

export const useAreaChildren = (parentId?: string) =>
  useQuery({ queryKey: ['areas', 'children', parentId], enabled: !!parentId, staleTime: Infinity, queryFn: async () => (await api.get<Area[]>('/areas', { params: { parent_id: parentId } })).data });

export const useCategories = () =>
  useQuery({ queryKey: ['categories'], staleTime: Infinity, queryFn: async () => (await api.get<Category[]>('/categories')).data });

export const useInstitutionSearch = (q: string, kind?: string, areaId?: string, limit = 30, enabled = true) =>
  useQuery({
    enabled, // a closed picker asks nothing
    queryKey: ['institutions', q, kind, areaId, limit],
    queryFn: async () => (await api.get<Institution[]>('/institutions', { params: { q: q || undefined, kind, area_id: areaId || undefined, limit } })).data,
    placeholderData: (prev) => prev,
  });

export const useInstitution = (id?: string | null) =>
  useQuery({ queryKey: ['institution', id], enabled: !!id, staleTime: Infinity, queryFn: async () => (await api.get<Institution>(`/institutions/${id}`)).data });

/** The value once it has stopped changing for `ms` (so typing does not search on every key). */
export function useDebounced<T>(value: T, ms = 350): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/** Pick the name in the active language with fallback. */
export function useLocalName() {
  const { i18n } = useTranslation();
  return <T extends { name_en: string; name_bn?: string | null }>(x?: T | null) => (x ? (i18n.language === 'bn' ? x.name_bn || x.name_en : x.name_en) : '');
}
