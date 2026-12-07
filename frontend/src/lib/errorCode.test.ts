import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import { errorCode, errorMessage, fieldErrors, requestId, technicalDetail } from './api';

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
    expect(errorCode(failed(422, { detail: [{ msg: 'x' }] }))).toBe('validation_error');
    expect(errorCode(failed(500, 'Internal Server Error'))).toBe('server_error');
    expect(errorCode(failed(418, ''))).toBe('generic');
  });
});

describe('what a failed request carries', () => {
  const t = ((key: string, vars?: { id?: string }) => (vars?.id ? `${key}:${vars.id}` : key)) as never;

  it('quotes the reference id of a server problem, from the body or the header', () => {
    const body = failed(500, { detail: { code: 'server_error', request_id: 'abc' } });
    expect(requestId(body)).toBe('abc');
    expect(errorMessage(body, t)).toBe('errors.server_error_ref:abc');
    const header = new AxiosError('x', 'ERR', undefined, {}, { status: 500, data: '', statusText: '', headers: { 'x-request-id': 'hdr' }, config: { headers: new AxiosHeaders() } });
    expect(errorMessage(header, t)).toBe('errors.server_error_ref:hdr');
    expect(errorMessage(failed(500, ''), t)).toBe('errors.server_error');
  });

  it('lists the fields of a validation error', () => {
    expect(fieldErrors(failed(422, { detail: { code: 'validation_error', fields: [{ field: 'email', code: 'invalid_email' }] } }))).toEqual([{ field: 'email', code: 'invalid_email' }]);
    expect(fieldErrors(failed(400, { detail: { code: 'weak_password' } }))).toEqual([]);
    expect(fieldErrors(failed())).toEqual([]);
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
