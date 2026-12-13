import {notFound} from 'next/navigation';
import {createSupabaseServerClient} from '@/lib/supabase/server';
import {billingAdmin} from '@/lib/duka/paystack';


export const dynamic = 'force-dynamic';
export const metadata = {title:'Platform administration | Duka Books',robots:{index:false,follow:false}};

export default async function AdminPage() {
  let allowed = false;
  try {
    const client = await createSupabaseServerClient();
    const {data,error} = await client.auth.getUser();
    if (!error && data.user) {
      const result = await billingAdmin().from('platform_admins').select('user_id')
        .eq('user_id',data.user.id).eq('role','super_admin').maybeSingle();
      allowed = !result.error && Boolean(result.data);
    }
  } catch {
    // Fail closed, including missing server configuration and provider errors.
  }
  if (!allowed) notFound();
  return notFound(); // Separate platform administration milestone is not mounted yet.
}
