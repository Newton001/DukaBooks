import { africasTalkingSms, verifyStandardWebhook } from '@duka/integrations';
import { connection } from 'next/server';

/**
 * Supabase Auth "Send SMS" hook: Supabase calls this with the one-time code; we send it with
 * Africa's Talking. Sandbox unless AT_ENV=production (brief 8.2: real SMS only after approval).
 * Env: SEND_SMS_HOOK_SECRET (v1,whsec_...), AT_USERNAME, AT_API_KEY, AT_ENV, AT_SENDER_ID (optional).
 */
interface HookPayload {
  user?: { phone?: string; user_metadata?: { locale?: string } };
  sms?: { otp?: string };
}

const fail = (status: number, message: string) =>
  Response.json({ error: { http_code: status, message } }, { status });

export async function POST(request: Request) {
  await connection();
  const secret = process.env.SEND_SMS_HOOK_SECRET ?? '';
  const body = await request.text();
  const ok = verifyStandardWebhook(
    secret,
    {
      id: request.headers.get('webhook-id'),
      timestamp: request.headers.get('webhook-timestamp'),
      signature: request.headers.get('webhook-signature'),
    },
    body,
  );
  if (!ok) return fail(401, 'Invalid signature');

  let payload: HookPayload;
  try {
    payload = JSON.parse(body) as HookPayload;
  } catch {
    return fail(400, 'Invalid JSON');
  }
  const phone = payload.user?.phone?.replace(/\D/g, '');
  const otp = payload.sms?.otp;
  if (!phone || !otp) return fail(400, 'Missing phone or code');

  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;
  if (!username || !apiKey) return fail(500, 'SMS is not configured');
  const mode = process.env.AT_ENV === 'production' ? 'production' : 'sandbox';
  const sms = africasTalkingSms({
    username,
    apiKey,
    mode,
    senderId: process.env.AT_SENDER_ID || undefined,
  });

  const sw = payload.user?.user_metadata?.locale === 'sw';
  const text = sw
    ? `Nambari yako ya Duka Books ni ${otp}. Usimpe mtu yeyote.`
    : `Your Duka Books code is ${otp}. Do not share it with anyone.`;
  const r = await sms.sendText('+' + phone, text);
  if (!r.ok) {
    console.error('send-sms hook failed', r.code, r.message);
    return fail(r.retryable ? 503 : 500, 'Could not send the SMS. Try again.');
  }
  return Response.json({});
}
