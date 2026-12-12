import type { EmailOtpType } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { safeNext } from '@/lib/phone';
import { createClient } from '@/lib/supabase/server';

/**
 * Landing point for links in auth emails (confirm sign-up, reset password, change email).
 * Handles both the token-hash link (recommended email template) and the PKCE code link (default template).
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const next = safeNext(q.get('next'));
  const supabase = await createClient();
  let ok = false;
  const tokenHash = q.get('token_hash');
  const type = q.get('type') as EmailOtpType | null;
  const code = q.get('code');
  if (tokenHash && type)
    ok = !(await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error;
  else if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  const to = new URL(ok ? next : '/login?error=link', request.url);
  return NextResponse.redirect(to);
}
