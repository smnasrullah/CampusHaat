// @vitest-environment jsdom
/** The courier's own pages: hours, areas, where the account stands, and the two lists of jobs. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setOutdoor } from '@/lib/outdoor';
import { renderApp, setupDom } from '@/test/setup';
import { DeliveryProfile, DeliveryStatus } from './Account';
import { DeliveryAvailability } from './Availability';
import { DeliveryHistory, DeliveryJobs } from './Jobs';

const me = { available: true, on_duty: true, rating: 0, completed_count: 0, vehicle: 'bicycle', base_area_id: 'dhaka', service_area_ids: ['dhaka'], work_days: [], work_start: null, work_end: null, rules_version_ack: 1, rules_version_current: 1 };
const job = (id: string, status: string) => ({ id, order_no: `CH-${id}`, status, items: [{ title_snapshot: 'Calculator', quantity: 1 }], pickup_area_id: 'dhaka', drop_area_id: 'sylhet', delivery_fee: '60.00', courier_net: '54.00', created_at: '2026-12-01T00:00:00Z' });
const sent: unknown[] = [];
const server = setupServer(
  http.get('*/api/v1/delivery/me', () => HttpResponse.json(me)),
  http.patch('*/api/v1/delivery/profile', async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(me); }),
  http.get('*/api/v1/areas', () => HttpResponse.json([{ id: 'dhaka', name_en: 'Dhaka' }, { id: 'sylhet', name_en: 'Sylhet' }])),
  http.get('*/api/v1/delivery/my-jobs', () => HttpResponse.json([job('RUN', 'out_for_delivery'), job('OLD', 'completed')])),
  http.get('*/api/v1/dashboard/delivery', () => HttpResponse.json({ steps: { identity: 'approved', approval: 'approved' }, rules_acknowledged: false })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; setOutdoor(false); });
afterAll(() => server.close());

describe('availability and hours', () => {
  it('saves days and hours, and refuses half a time range', async () => {
    const user = userEvent.setup();
    renderApp(<DeliveryAvailability />);
    await user.click(await screen.findByRole('button', { name: 'Sat' }));
    await user.type(screen.getByLabelText('From'), '09:00');
    await user.click(screen.getByRole('button', { name: 'Save hours' }));
    expect(await screen.findByText(/Give both a start and an end time/)).toBeTruthy();
    expect(sent).toEqual([]);
    await user.type(screen.getByLabelText('To'), '17:30');
    await user.click(screen.getByRole('button', { name: 'Save hours' }));
    await waitFor(() => expect(sent).toEqual([{ work_days: [5], work_start: '09:00', work_end: '17:30' }]));
  });
});

describe('areas and vehicle', () => {
  it('keeps the home district first and sends the rest', async () => {
    const user = userEvent.setup();
    renderApp(<DeliveryProfile />);
    await user.click(await screen.findByRole('button', { name: 'Sylhet' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toEqual([{ vehicle: 'bicycle', service_area_ids: ['dhaka', 'sylhet'] }]));
  });
});

describe('status tracker', () => {
  it('shows the one next action: accept the rules', async () => {
    renderApp(<DeliveryStatus />);
    expect((await screen.findByRole('link', { name: 'Read the rules' })).getAttribute('href')).toBe('/delivery/rules');
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
  });
});

describe('my deliveries', () => {
  it('Active shows the running one, History the finished one, each with what the courier gets', async () => {
    const a = renderApp(<DeliveryJobs />);
    expect(await screen.findByText('CH-RUN')).toBeTruthy();
    expect(screen.queryByText('CH-OLD')).toBeNull();
    expect(screen.getByText('৳54')).toBeTruthy();
    a.unmount();
    renderApp(<DeliveryHistory />);
    expect(await screen.findByText('CH-OLD')).toBeTruthy();
    expect(screen.queryByText('CH-RUN')).toBeNull();
  });
});
