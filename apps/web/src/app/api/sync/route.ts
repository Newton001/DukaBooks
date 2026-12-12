import { z } from 'zod';
import { handleSync } from '@/lib/books/server';
import { createClient } from '@/lib/supabase/server';

/**
 * Offline sync: one round trip pushes what a device queued and pulls what changed since its cursor.
 * Acts as the signed-in user, so RLS, permissions, the period lock and numbering apply as usual.
 * Each pushed entry is checked with the ledger's rules (stock, credit limit, CU number) first.
 */
const body = z.object({
  org: z.uuid(),
  device: z.string().min(8).max(64),
  deviceLabel: z.string().max(60).optional(),
  since: z.number().int().min(0),
  tx: z.array(z.unknown()).max(500).optional(),
  voids: z
    .array(z.object({ id: z.uuid(), reason: z.string().max(200).optional() }))
    .max(500)
    .optional(),
  records: z
    .array(
      z.object({
        kind: z.string().max(20),
        id: z.string().min(1).max(64),
        data: z.unknown(),
        base: z.number().int().nullable(),
        deleted: z.boolean().optional(),
      }),
    )
    .max(500)
    .optional(),
});

export async function POST(request: Request) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'INVALID' }, { status: 400 });
  const sb = await createClient();
  const { data: claims } = await sb.auth.getClaims();
  if (!claims?.claims?.sub) return Response.json({ error: 'SIGNED_OUT' }, { status: 401 });
  try {
    const res = await handleSync(sb, parsed.data as never);
    return Response.json(res, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    if (status === 500) console.error('sync failed', e);
    return Response.json({ error: status === 403 ? 'FORBIDDEN' : 'SERVER' }, { status });
  }
}
