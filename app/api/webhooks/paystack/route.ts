import {NextRequest,NextResponse} from 'next/server';
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {billingAdmin,verifyCharge} from '@/lib/duka/paystack';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(req:NextRequest){const reply=(v:unknown,status=200)=>NextResponse.json(v,{status,headers:{'Cache-Control':'no-store'}});const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret?.startsWith('sk_test_'))return reply({error:'Test billing unavailable.'},503);
 try{
  if(Number(req.headers.get('content-length')||0)>262144)return reply({error:'Payload too large.'},413);
  const reader=req.body?.getReader();if(!reader)return reply({error:'Missing body.'},400);const chunks:Uint8Array[]=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();return reply({error:'Payload too large.'},413)}chunks.push(value)}const raw=Buffer.concat(chunks);
  const signature=req.headers.get('x-paystack-signature')||'';if(!/^[a-f0-9]{128}$/i.test(signature))return reply({error:'Invalid signature.'},401);const expected=createHmac('sha512',secret).update(raw).digest();if(!timingSafeEqual(expected,Buffer.from(signature,'hex')))return reply({error:'Invalid signature.'},401);
  let event:any;try{event=JSON.parse(raw.toString('utf8'))}catch{return reply({error:'Invalid JSON.'},400)}
  if(!['charge.success','subscription.create','subscription.disable','invoice.payment_failed'].includes(event.event))return reply({received:true});
  if(!event.data||event.data.domain!=='test')return reply({error:'Only test-mode events are accepted.'},400);
  let data=event.data;
  if(event.event==='charge.success'){
   if(typeof data.reference!=='string'||data.reference.length>200)return reply({error:'Invalid reference.'},400);
   data=await verifyCharge(data.reference);
  }
  const id=event.event==='charge.success'?'charge.success:'+data.reference:event.event+':'+createHash('sha256').update(JSON.stringify(event.data)).digest('hex');
  const r=await billingAdmin().rpc('apply_paystack_event',{p_id:id,p_kind:event.event,p_data:data});if(r.error)return reply({error:'Event has not been applied; retry required.'},503);
  return reply({received:true});
 }catch{return reply({error:'Webhook could not be processed; retry required.'},503)}
}
