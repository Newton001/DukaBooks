import type { Mode, Outcome } from '../index';

/**
 * Africa's Talking SMS (https://developers.africastalking.com/docs/sms/sending).
 * Sandbox by default: messages go to the Africa's Talking simulator, never to real phones.
 * Production needs AT_ENV=production, set only after the owner approves going live (brief 8.2).
 */
export interface AfricasTalkingConfig {
  username: string;
  apiKey: string;
  mode: Mode;
  /** Registered sender ID or short code. Optional; without it AT uses its shared sender. */
  senderId?: string;
  fetch?: typeof fetch;
}

const URLS: Record<Mode, string> = {
  sandbox: 'https://api.sandbox.africastalking.com/version1/messaging',
  production: 'https://api.africastalking.com/version1/messaging',
};

interface AtResponse {
  SMSMessageData?: {
    Message?: string;
    Recipients?: {
      number: string;
      status: string;
      statusCode: number;
      messageId: string;
      cost: string;
    }[];
  };
}

export function africasTalkingSms(cfg: AfricasTalkingConfig) {
  if (cfg.mode === 'sandbox' && cfg.username !== 'sandbox')
    throw new Error("Africa's Talking sandbox requires the username 'sandbox'.");
  const doFetch = cfg.fetch ?? fetch;
  return {
    channel: 'sms' as const,
    mode: cfg.mode,
    /** `to` in E.164 form, e.g. +254712345678 */
    async sendText(to: string, message: string): Promise<Outcome<{ providerId: string }>> {
      if (!/^\+254[17]\d{8}$/.test(to))
        return {
          ok: false,
          retryable: false,
          code: 'BAD_NUMBER',
          message: 'Not a Kenyan mobile number',
        };
      const body = new URLSearchParams({ username: cfg.username, to, message });
      if (cfg.senderId) body.set('from', cfg.senderId);
      let res: Response;
      try {
        res = await doFetch(URLS[cfg.mode], {
          method: 'POST',
          headers: {
            apiKey: cfg.apiKey,
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) {
        return { ok: false, retryable: true, code: 'NETWORK', message: (e as Error).message };
      }
      if (!res.ok)
        return {
          ok: false,
          retryable: res.status >= 500 || res.status === 429,
          code: `HTTP_${res.status}`,
          message: await res.text(),
        };
      const data = (await res.json()) as AtResponse;
      const r = data.SMSMessageData?.Recipients?.[0];
      // 100 Processed, 101 Sent, 102 Queued
      if (r && [100, 101, 102].includes(r.statusCode))
        return { ok: true, value: { providerId: r.messageId } };
      return {
        ok: false,
        retryable: false,
        code: r ? `AT_${r.statusCode}` : 'AT_NO_RECIPIENT',
        message: r?.status ?? data.SMSMessageData?.Message ?? 'Unknown response',
      };
    },
  };
}
