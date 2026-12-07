/** The stories the "How it works" animation tells, one list of steps per role. The order statuses on the chips are the
 *  real ones: `backend/tests/test_howitworks_flows.py` checks every step-to-step change against `services/order_state.py`. */
import data from './flows.json';

export type RoleKey = 'user' | 'delivery' | 'shop';
export type SceneName = 'form' | 'otp' | 'browse' | 'stock' | 'order' | 'accept' | 'offers' | 'pick' | 'send' | 'pay' | 'check' | 'map' | 'receive' | 'stars' | 'post' | 'proposals' | 'hire' | 'work' | 'id' | 'rules' | 'requests' | 'payout' | 'chat';

export interface Step { id: string; scene: SceneName; statuses?: string[] }
export interface Flow { role: RoleKey; flow: string; steps: Step[] }

export const ROLES: RoleKey[] = ['user', 'delivery', 'shop'];

const roles = data.roles as unknown as Record<RoleKey, { flows: Record<string, Step[]> }>;

/** The flows of a role: "buy", "sell", "jobs" for a user, "main" for the others. */
export const flowsOf = (role: RoleKey): string[] => Object.keys(roles[role].flows);

export function getFlow(role: RoleKey, flow: string | null | undefined): Flow {
  const all = roles[role].flows;
  const key = flow && flow in all ? flow : Object.keys(all)[0];
  return { role, flow: key, steps: all[key] };
}

/** The order status shown at a step: the last one set at or before it (a step without statuses keeps the previous one; an empty list clears it). */
export function statusAt(steps: Step[], index: number): { current: string | null; previous: string | null } {
  const trail: string[] = [];
  for (let i = 0; i <= index; i++) {
    if (steps[i].statuses?.length === 0) trail.length = 0; // an empty list clears the chip: the order is no longer the subject
    for (const s of steps[i].statuses ?? []) if (trail[trail.length - 1] !== s) trail.push(s);
  }
  return { current: trail[trail.length - 1] ?? null, previous: trail[trail.length - 2] ?? null };
}

/** The i18n key stem of a step's words: `<stem>.t` is the title, `<stem>.d` the explanation. */
export const stepKey = (f: Flow, s: Step) => `how.${f.role}.${f.flow}.${s.id}`;
