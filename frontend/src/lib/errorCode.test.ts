import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import { errorCode, technicalDetail } from './api';

const failed = (status?: number, data?: unknown) =>
  new AxiosError('x', 'ERR', undefined, {}, status === undefined ? undefined : { status, data, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } });

describe('errorCode', () => {
  it('calls it a network problem when the server cannot be reached, directly or through a proxy', () => {
    expect(errorCode(failed())).toBe('network');
    for (const status of [502, 503, 504]) expect(errorCode(failed(status, '<html>Bad Gateway</html>'))).toBe('network');
  });
  it('keeps the server’s own code, whatever the status', () => {
    expect(errorCode(failed(503, { detail: { code: 'gateway_unavailable' } }))).toBe('gateway_unavailable');
    expect(errorCode(failed(500, { detail: { code: 'internal_error' } }))).toBe('internal_error');
    expect(errorCode(failed(422, { detail: [{ msg: 'x' }] }))).toBe('validation');
    expect(errorCode(failed(418, ''))).toBe('generic');
  });
});

describe('technicalDetail', () => {
  it('says what failed without the token, the query string or what was sent', () => {
    const config = { method: 'post', url: '/listings?q=01712345678', headers: new AxiosHeaders({ Authorization: 'Bearer secret-token' }), data: '{"nid":"123"}' };
    const error = new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, {}, { status: 502, data: 'secret body', statusText: '', headers: {}, config });
    expect(technicalDetail(error)).toBe('POST /listings -> 502 (ERR_BAD_RESPONSE: Request failed)');
    expect(technicalDetail(new TypeError('x is undefined'))).toBe('TypeError: x is undefined');
  });
});
