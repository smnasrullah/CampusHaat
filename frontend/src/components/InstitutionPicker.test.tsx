// @vitest-environment jsdom
/** The university picker: loading, error (with retry), nothing found and results are four different things. */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import type { Institution } from '@/lib/api';
import { renderApp, setupDom } from '@/test/setup';
import { InstitutionPicker } from './shared';

const inst = (id: string, name_en: string, kind: string, district: string, name_bn: string | null = null): Institution => ({
  id, name_en, name_bn, short_name: null, kind, city: district, area_id: null, slug: id, district: { name_en: district, name_bn: null },
});
const ALL = [
  inst('cmc', 'Chittagong Medical College', 'medical_college', 'Chattogram'),
  inst('du', 'University of Dhaka', 'public_university', 'Dhaka', 'ঢাকা বিশ্ববিদ্যালয়'),
  inst('iut', 'Islamic University of Technology', 'international_university', 'Gazipur'),
  inst('nsu', 'North South University', 'private_university', 'Dhaka'),
  inst('dc', 'Dhaka Dental College', 'dental_college', 'Dhaka'),
];

const asked: string[] = [];
const works = http.get('*/api/v1/institutions', ({ request }) => {
  const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase();
  asked.push(q);
  return HttpResponse.json(ALL.filter((i) => i.name_en.toLowerCase().includes(q)));
});
const server = setupServer(works, http.get('*/api/v1/institutions/:id', ({ params }) => HttpResponse.json(ALL.find((i) => i.id === params.id))));

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); asked.length = 0; vi.restoreAllMocks(); });
afterAll(() => server.close());

const picked = vi.fn();
function Harness() {
  const [value, setValue] = useState<string | null>(null);
  return <><InstitutionPicker value={value} onChange={(v) => { picked(v); setValue(v); }} placeholder="University" /><button type="button">elsewhere</button></>;
}
const setup = () => {
  const user = userEvent.setup();
  renderApp(<Harness />);
  return { user, box: screen.getByRole('combobox') };
};
const options = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('InstitutionPicker', () => {
  it('shows skeleton rows while loading, never "no results"', async () => {
    server.use(http.get('*/api/v1/institutions', async () => { await delay('infinite'); return HttpResponse.json([]); }));
    const { user, box } = setup();
    await user.click(box);
    expect((await screen.findByRole('status')).textContent).toContain('Loading');
    expect(screen.queryByText(/no university matches/i)).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('says the server cannot be reached and retries on demand', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.use(http.get('*/api/v1/institutions', () => new HttpResponse(null, { status: 502 })));
    const { user, box } = setup();
    await user.click(box);
    const alert = await screen.findByRole('alert');
    expect((alert).textContent).toContain('Cannot reach the server. Check your internet and retry.');
    expect(screen.queryByText(/no university matches/i)).toBeNull();
    expect(console.warn).toHaveBeenCalled(); // the technical detail stays in the console
    expect((alert).textContent).not.toContain('502');

    server.resetHandlers();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /University of Dhaka/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(box.getAttribute('aria-expanded')).toBe('true');
  });

  it('retries without submitting the form around it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.use(http.get('*/api/v1/institutions', () => new HttpResponse(null, { status: 502 })));
    const submitted = vi.fn((e: React.FormEvent) => e.preventDefault());
    const user = userEvent.setup();
    renderApp(<form onSubmit={submitted}><InstitutionPicker value={null} onChange={() => {}} placeholder="University" /></form>);
    await user.click(screen.getByRole('combobox'));
    const alert = await screen.findByRole('alert');
    server.resetHandlers();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /University of Dhaka/ })).toBeTruthy();
    expect(submitted).not.toHaveBeenCalled();
  });

  it('names the search that found nothing', async () => {
    const { user, box } = setup();
    await user.click(box);
    await screen.findAllByRole('option');
    await user.type(box, 'xyz');
    expect(await screen.findByText('No university matches “xyz”.')).toBeTruthy();
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('lists the first results on focus, grouped by type, with the district', async () => {
    const { user, box } = setup();
    await user.click(box);
    await screen.findAllByRole('option');
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent))
      .toEqual(['Public', 'Private', 'Medical', 'International']);
    expect(options()[0]).toBe('University of DhakaDhaka');
    expect(within(screen.getByRole('group', { name: 'Medical' })).getAllByRole('option')).toHaveLength(2);
    expect(asked).toEqual(['']);
  });

  it('searches once typing pauses', async () => {
    const { user, box } = setup();
    await user.click(box);
    await screen.findAllByRole('option');
    await user.type(box, 'dhaka');
    await waitFor(() => expect(options()).toHaveLength(2));
    expect(asked).toEqual(['', 'dhaka']);
  });

  it('works with the keyboard alone', async () => {
    // the by-id lookup never answers: the picked name must come from the row that was picked
    server.use(http.get('*/api/v1/institutions/:id', async () => { await delay('infinite'); return HttpResponse.json(null); }));
    const { user, box } = setup();
    await user.tab();
    expect(document.activeElement).toBe(box);
    await screen.findAllByRole('option');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const active = document.getElementById(box.getAttribute('aria-activedescendant')!)!;
    expect((active).textContent).toContain('North South University');
    expect(active.closest('[role=listbox]')!.id).toBe(box.getAttribute('aria-controls'));
    await user.keyboard('{ArrowUp}{Enter}');
    expect(picked).toHaveBeenLastCalledWith('du');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect((box as HTMLInputElement).value).toBe('University of Dhaka'); // at once, not after another request
    await user.keyboard('{ArrowDown}');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    expect(box.getAttribute('aria-expanded')).toBe('false');
  });

  it('picks with a click and closes when focus leaves', async () => {
    const { user, box } = setup();
    await user.click(box);
    await user.click(await screen.findByRole('option', { name: /North South/ }));
    expect(picked).toHaveBeenLastCalledWith('nsu');
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(box.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows Bangla names in Bangla and falls back to English', async () => {
    await act(() => setLanguage('bn'));
    try {
      const { user, box } = setup();
      await user.click(box);
      expect(await screen.findByRole('option', { name: /ঢাকা বিশ্ববিদ্যালয়/ })).toBeTruthy();
      expect(screen.getByRole('option', { name: /North South University/ })).toBeTruthy();
    } finally {
      await act(() => setLanguage('en'));
    }
  });
});
