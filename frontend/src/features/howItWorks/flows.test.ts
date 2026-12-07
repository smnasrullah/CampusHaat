import { describe, expect, it } from 'vitest';
import bn from '@/i18n/bn.json';
import en from '@/i18n/en.json';
import { flowsOf, getFlow, ROLES, statusAt, stepKey } from './flows';

const dig = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);

describe('the how-it-works story', () => {
  it('has words for every step in both languages', () => {
    for (const role of ROLES) for (const name of flowsOf(role)) {
      const flow = getFlow(role, name);
      expect(flow.steps.length, `${role}.${name}`).toBeGreaterThan(3);
      for (const s of flow.steps) for (const part of ['t', 'd']) for (const [lang, file] of [['en', en], ['bn', bn]] as const) {
        const text = dig(file, `${stepKey(flow, s)}.${part}`);
        expect(typeof text === 'string' && text.length > 0, `${lang} ${stepKey(flow, s)}.${part}`).toBe(true);
      }
    }
  });

  it('names every flow and role', () => {
    for (const file of [en, bn]) {
      for (const role of ROLES) expect(dig(file, `how.roles.${role}`)).toBeTruthy();
      for (const role of ROLES) for (const name of flowsOf(role)) expect(dig(file, `how.flows.${name}`)).toBeTruthy();
    }
  });

  it('falls back to the first flow of a role for an unknown name', () => {
    expect(getFlow('user', 'nope').flow).toBe('buy');
    expect(getFlow('shop', undefined).flow).toBe('main');
  });

  it('shows the last status set at or before a step, and the one before it', () => {
    const f = getFlow('user', 'buy');
    expect(statusAt(f.steps, 0)).toEqual({ current: null, previous: null });
    expect(statusAt(f.steps, 3)).toEqual({ current: 'placed', previous: null });
    expect(statusAt(f.steps, 4)).toEqual({ current: 'awaiting_courier_selection', previous: 'placed' });
    expect(statusAt(f.steps, f.steps.length - 1).current).toBe('completed');
  });

  it('counts the same status on two steps once', () => {
    const f = getFlow('delivery', 'main');
    const i = f.steps.findIndex((s) => s.id === 'offer');
    expect(statusAt(f.steps, i)).toEqual({ current: 'awaiting_courier_selection', previous: null });
  });

  it('uses only scenes that exist', () => {
    // a step naming an unknown scene would draw nothing: Scene() has a case for each name in SceneName (tsc checks the switch is exhaustive)
    for (const role of ROLES) for (const name of flowsOf(role)) for (const s of getFlow(role, name).steps) expect(s.scene).toMatch(/^[a-z]+$/);
  });
});
