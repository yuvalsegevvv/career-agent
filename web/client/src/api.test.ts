import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getJson, retryUnlessClientError } from './api';

const reply = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, statusText: 'X' })));

describe('API errors', () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses the server's error text", async () => {
    reply(404, { error: 'skill not found' });
    await expect(getJson('/api/skills/1')).rejects.toMatchObject({ status: 404, message: 'Skill not found' });
  });
  it('explains when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(getJson('/api/status')).rejects.toThrow(/Can't reach the Career Agent server/);
  });
  it('does not retry client errors', () => {
    expect(retryUnlessClientError(0, new ApiError(404, 'x'))).toBe(false);
    expect(retryUnlessClientError(0, new ApiError(500, 'x'))).toBe(true);
    expect(retryUnlessClientError(1, new ApiError(500, 'x'))).toBe(false);
  });
});
