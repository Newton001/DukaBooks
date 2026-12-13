'use server';

import { z } from 'zod';
import { createClient } from '../supabase/server';

/**
 * Business settings kept on the organisation row (name, KRA PIN, tax regime, how prices are typed)
 * and in organizations.settings (phone, address, logo, rates, module switches, defaults, controls).
 * RLS lets only people with settings.manage change them; every change is in the audit log.
 */
const settingsSchema = z
  .object({
    phone: z.string().max(20),
    address: z.string().max(120),
    logo: z
      .object({
        d: z.string().startsWith('data:image/jpeg;base64,').max(150_000),
        w: z.number().int().positive().max(400),
        h: z.number().int().positive().max(400),
      })
      .nullable(),
    vatRate: z.number().min(0).max(100).nullable(),
    vatRed: z.number().min(0).max(100).nullable(),
    totRate: z.number().min(0).max(100).nullable(),
    off: z.record(z.string().max(20), z.boolean()),
    reorder: z.number().min(0).max(1e9),
    pay: z.string().max(64),
    wh: z.string().max(64),
    cuInv: z.boolean(),
    cuBill: z.boolean(),
  })
  .partial();

const patchSchema = z.object({
  org: z.uuid(),
  name: z.string().trim().min(1).max(120).optional(),
  kra_pin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]\d{9}[A-Z])?$/)
    .optional(),
  tax_regime: z.enum(['none', 'tot', 'vat']).optional(),
  prices_include_vat: z.boolean().optional(),
  settings: settingsSchema.optional(),
});

export type OrgPatch = z.input<typeof patchSchema>;

export async function saveOrgSettings(patch: OrgPatch): Promise<{ ok: true } | { error: string }> {
  const p = patchSchema.safeParse(patch);
  if (!p.success)
    return { error: p.error.issues[0]?.path.join('.') === 'kra_pin' ? 'BAD_PIN' : 'INVALID' };
  const { org, settings, kra_pin, ...cols } = p.data;
  const sb = await createClient();
  const update: Record<string, unknown> = { ...cols };
  if (kra_pin !== undefined) update.kra_pin = kra_pin || null;
  if (settings) {
    const { data: cur, error } = await sb
      .from('organizations')
      .select('settings')
      .eq('id', org)
      .single();
    if (error) return { error: 'FORBIDDEN' };
    const merged: Record<string, unknown> = { ...(cur.settings as object) };
    for (const [k, v] of Object.entries(settings)) {
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    update.settings = merged;
  }
  const { data, error } = await sb.from('organizations').update(update).eq('id', org).select('id');
  if (error || !data?.length) return { error: 'FORBIDDEN' };
  return { ok: true };
}
