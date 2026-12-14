import 'server-only'

/* Africa's Talking SMS. AT_USERNAME "sandbox" uses the sandbox, which delivers only
   to the simulator at simulator.africastalking.com, never to real phones. */
export const smsReady = () => !!(process.env.AT_USERNAME && process.env.AT_API_KEY)
export const smsSandbox = () => process.env.AT_USERNAME === 'sandbox'

export async function sendSms(to: string[], message: string): Promise<{ sent: number; failed: string[]; detail: string }> {
  const url = smsSandbox()
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging'
  const body = new URLSearchParams({
    username: String(process.env.AT_USERNAME),
    to: to.map((n) => '+' + n.replace(/^\+/, '')).join(','),
    message,
  })
  if (process.env.AT_SENDER_ID) body.set('from', process.env.AT_SENDER_ID)
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      apiKey: String(process.env.AT_API_KEY),
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    cache: 'no-store',
  })
  const text = await r.text()
  let v: any = {}
  try {
    v = JSON.parse(text)
  } catch {}
  if (!r.ok) throw Error('SMS service refused the message: ' + (text.slice(0, 120) || r.status))
  const rec: any[] = v?.SMSMessageData?.Recipients || []
  const ok = rec.filter((x) => /success|sent|queued/i.test(String(x.status)))
  return {
    sent: ok.length,
    failed: rec.filter((x) => !ok.includes(x)).map((x) => `${x.number}: ${x.status}`),
    detail: String(v?.SMSMessageData?.Message || ''),
  }
}
