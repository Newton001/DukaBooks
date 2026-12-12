import { describe, expect, it, vi } from 'vitest';
import { africasTalkingSms, signStandardWebhook, verifyStandardWebhook } from '../src';

const SECRET = 'v1,whsec_' + Buffer.from('a-test-secret-of-some-length').toString('base64');

describe('Standard Webhooks signatures', () => {
  const body = JSON.stringify({ user: { phone: '254700000001' }, sms: { otp: '123456' } });
  const now = 1_800_000_000;
  const sig = signStandardWebhook(SECRET, 'msg_1', now, body);

  it('accepts a valid signature', () => {
    expect(
      verifyStandardWebhook(
        SECRET,
        { id: 'msg_1', timestamp: String(now), signature: sig },
        body,
        now,
      ),
    ).toBe(true);
    // several signatures (key rotation): any valid one is enough
    expect(
      verifyStandardWebhook(
        SECRET,
        { id: 'msg_1', timestamp: String(now), signature: `v1,AAAA ${sig}` },
        body,
        now,
      ),
    ).toBe(true);
  });

  it('rejects tampering, wrong secrets, replays and missing headers', () => {
    const h = { id: 'msg_1', timestamp: String(now), signature: sig };
    expect(verifyStandardWebhook(SECRET, h, body.replace('123456', '654321'), now)).toBe(false);
    expect(
      verifyStandardWebhook('v1,whsec_' + Buffer.from('other').toString('base64'), h, body, now),
    ).toBe(false);
    expect(verifyStandardWebhook(SECRET, h, body, now + 301)).toBe(false);
    expect(verifyStandardWebhook(SECRET, { ...h, id: 'msg_2' }, body, now)).toBe(false);
    expect(verifyStandardWebhook(SECRET, { ...h, signature: null }, body, now)).toBe(false);
    expect(verifyStandardWebhook('', h, body, now)).toBe(false);
  });
});

describe("Africa's Talking SMS", () => {
  const ok = {
    SMSMessageData: {
      Recipients: [
        {
          number: '+254700000001',
          status: 'Success',
          statusCode: 101,
          messageId: 'ATXid_1',
          cost: 'KES 0.8000',
        },
      ],
    },
  };

  it('sends to the sandbox by default shape and reads the message id', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(ok), { status: 201 }));
    const sms = africasTalkingSms({
      username: 'sandbox',
      apiKey: 'k',
      mode: 'sandbox',
      fetch: f as unknown as typeof fetch,
    });
    const r = await sms.sendText('+254700000001', 'Your code is 123456');
    expect(r).toEqual({ ok: true, value: { providerId: 'ATXid_1' } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.africastalking.com/version1/messaging');
    expect((init.headers as Record<string, string>).apiKey).toBe('k');
    expect(String(init.body)).toBe(
      'username=sandbox&to=%2B254700000001&message=Your+code+is+123456',
    );
  });

  it('refuses a sandbox config with a live username, and non-Kenyan numbers', async () => {
    expect(() => africasTalkingSms({ username: 'duka', apiKey: 'k', mode: 'sandbox' })).toThrow(
      /sandbox/,
    );
    const f = vi.fn();
    const sms = africasTalkingSms({
      username: 'sandbox',
      apiKey: 'k',
      mode: 'sandbox',
      fetch: f as unknown as typeof fetch,
    });
    expect((await sms.sendText('+12025550100', 'x')).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('reports failures, marking server errors as retryable', async () => {
    const mk = (status: number, body: unknown) =>
      africasTalkingSms({
        username: 'sandbox',
        apiKey: 'k',
        mode: 'sandbox',
        fetch: (async () =>
          new Response(JSON.stringify(body), { status })) as unknown as typeof fetch,
      });
    const bad = await mk(201, {
      SMSMessageData: {
        Recipients: [
          {
            number: '+254700000001',
            status: 'InsufficientBalance',
            statusCode: 405,
            messageId: 'None',
            cost: '0',
          },
        ],
      },
    }).sendText('+254700000001', 'x');
    expect(bad).toMatchObject({ ok: false, retryable: false, code: 'AT_405' });
    expect(await mk(503, {}).sendText('+254700000001', 'x')).toMatchObject({
      ok: false,
      retryable: true,
    });
  });
});
