import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import {billingAdmin,paystack,paystackConfig} from '@/lib/duka/paystack';
import {getEntitlements} from '@/lib/duka/entitlements';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(req:NextRequest){const respond=(v:unknown,status=200)=>NextResponse.json(v,{status,headers:{'Cache-Control':'private, no-store','Vary':'Authorization'}});try{
 if(Number(req.headers.get('content-length')||0)>12000)return respond({error:'Request too large.'},413);
 const token=req.headers.get('authorization');if(!token?.startsWith('Bearer '))return respond({error:'Sign in again.'},401);
 const c=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:identity,error}=await c.auth.getUser();if(error||!identity.user)return respond({error:'Sign in again.'},401);
 const x=await req.json();if(typeof x.business!=='string'||!/^[a-f0-9-]{36}$/i.test(x.business))return respond({error:'Choose a business.'},400);
 const m=await c.from('memberships').select('role').eq('business_id',x.business).eq('user_id',identity.user.id).maybeSingle();if(m.error||m.data?.role!=='owner')return respond({error:'Billing is available to business owners only.'},403);
 const lifecycle=await c.from('businesses').select('deletion_requested_at,delete_after').eq('id',x.business).single();
 if(lifecycle.error||!lifecycle.data)return respond({error:'This business is unavailable.'},403);
 if(lifecycle.data.delete_after&&Date.parse(lifecycle.data.delete_after)<=Date.now())return respond({error:'The business recovery period has ended.'},403);
 if(lifecycle.data.deletion_requested_at&&x.action==='checkout')return respond({error:'Cancel business deletion in Settings before starting a new payment.'},403);
 const admin=billingAdmin();
 const sr=await admin.from('subscriptions').select('*').eq('business_id',x.business).single();if(sr.error)throw Error('Billing is unavailable. Please refresh.');const subscription=sr.data;
 if(x.action==='status'){
  const [p,h,e]=await Promise.all([c.from('plans').select('*').order('monthly_amount'),c.from('billing_payments').select('id,reference,plan_id,billing_period,channel,amount,currency,status,created_at,paid_at').eq('business_id',x.business).order('created_at',{ascending:false}).limit(50),getEntitlements(c,x.business)]);if(p.error||h.error)throw Error('Could not load billing history.');let configured=true;try{paystackConfig()}catch{configured=false}
  return respond({plans:(p.data||[]).map(({monthly_plan_code,yearly_plan_code,...plan})=>plan),subscription:{plan_id:subscription.plan_id,status:subscription.status,billing_period:subscription.billing_period,current_period_end:subscription.current_period_end,payment_channel:subscription.payment_channel,cancel_at_period_end:subscription.cancel_at_period_end},payments:h.data,entitlements:e,configured,testMode:true});
 }
 if(!['checkout','cancel'].includes(x.action))return respond({error:'Unknown billing action.'},400);
 try{paystackConfig()}catch{return respond({error:'Paystack test billing is not configured in this environment yet. No payment has been taken.'},503)}
 if(x.action==='cancel'){
  if(subscription.paystack_subscription_code){const remote=await paystack('/subscription/'+encodeURIComponent(subscription.paystack_subscription_code));if(remote.customer?.customer_code!==subscription.paystack_customer_code)throw Error('Subscription could not be confirmed.');await paystack('/subscription/disable',{code:subscription.paystack_subscription_code,token:remote.email_token});}
  return respond({notice:subscription.paystack_subscription_code?'Renewal cancellation requested. Your paid access remains until its renewal date. The verified webhook will confirm cancellation.':'This trial or M-Pesa period does not auto-renew. It will fall back to Free at expiry; no financial data will be deleted.'});
 }
 if(!['monthly','yearly'].includes(x.period)||!['card','mpesa'].includes(x.channel))return respond({error:'Choose a billing period and payment method.'},400);
 const pr=await admin.from('plans').select('*').eq('id',x.plan).single();if(pr.error||!pr.data||pr.data.id==='free')return respond({error:'Choose a paid plan, or stop renewal to return to Free.'},400);const plan=pr.data;
 if(subscription.paystack_subscription_code&&!subscription.cancel_at_period_end)return respond({error:'Stop your existing card renewal and wait for confirmation before starting a replacement subscription. Your current paid time is preserved.'},409);
 if(subscription.status!=='trialing'&&new Date(subscription.current_period_end)>new Date()&&subscription.plan_id!==plan.id)return respond({error:'Plan changes take effect after the current paid period. Stop renewal now, then choose your next plan at expiry.'},409);
 const amount=x.period==='monthly'?plan.monthly_amount:plan.yearly_amount;if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Plan pricing is unavailable.');
 let providerPlan:string|undefined;if(x.channel==='card'){const field=x.period==='monthly'?'monthly_plan_code':'yearly_plan_code';providerPlan=plan[field]||undefined;if(!providerPlan){const made=await paystack('/plan',{name:`Duka Books ${plan.name} ${x.period} test`,amount,currency:'KES',interval:x.period==='monthly'?'monthly':'annually'});providerPlan=made.plan_code;if(!providerPlan)throw Error('Payment plan is unavailable.');const saved=await admin.from('plans').update({[field]:providerPlan}).eq('id',plan.id).is(field,null).select(field).maybeSingle();if(saved.error)throw Error('Payment plan could not be saved.');if(!saved.data){const fresh=await admin.from('plans').select(field).eq('id',plan.id).single();providerPlan=(fresh.data as any)?.[field];}}}
 const email=identity.user.email;if(!email||!identity.user.email_confirmed_at)return respond({error:'Confirm your account email before paying.'},400);
 const pending=await admin.from('billing_payments').select('id').eq('business_id',x.business).eq('status','pending').gte('created_at',new Date(Date.now()-30*60000).toISOString()).limit(1);if(pending.error)throw Error('Could not check pending payments.');if(pending.data?.length)return respond({error:'A payment is already pending. Complete it or wait 30 minutes before opening another checkout.'},409);
 const reference='duka-'+randomUUID();const intent=await admin.from('billing_payments').insert({business_id:x.business,reference,plan_id:plan.id,billing_period:x.period,channel:x.channel==='mpesa'?'mobile_money':'card',amount,currency:'KES',status:'pending',provider_data:{email,customer_code:subscription.paystack_customer_code||undefined}});if(intent.error)throw Error('Could not reserve this payment.');
 const initialized=await paystack('/transaction/initialize',{email,amount,currency:'KES',reference,channels:[x.channel==='card'?'card':'mobile_money'],...(providerPlan?{plan:providerPlan}:{}),metadata:{business_id:x.business,reference}});
 if(typeof initialized.authorization_url!=='string'||!initialized.authorization_url.startsWith('https://checkout.paystack.com/'))throw Error('Paystack returned an invalid checkout address.');
 return respond({authorization_url:initialized.authorization_url,reference,notice:'Payment is pending until a verified Paystack webhook confirms it.'});
 }catch(e){const text=e instanceof Error?e.message:'';return respond({error:/Paystack|[Pp]lan|[Bb]illing|[Ss]ubscription|[Pp]ayment|[Cc]onfirm|[Cc]ould not/.test(text)?text:'Billing could not be completed. Refresh and try again.'},400)}}
