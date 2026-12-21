import { enabled,browserUser,authorizationRequest,authorizeCode,fail } from '../../../../lib/cinexbridge/server.js';
import { boundedText } from '../../../../lib/cinexbridge/http.js';
import { publicOrigin } from '../../../../lib/cinexbridge/contract.js';
export const dynamic='force-dynamic';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function GET(request){
 if(!enabled())return fail('CinexBridge is not enabled.',503);
 try{
  const url=new URL(request.url),auth=await authorizationRequest(url.searchParams);
  if(!auth)return fail('Invalid authorization request.');
  const user=await browserUser(request);
  if(!user)return Response.redirect(publicOrigin()+'/auth?next='+encodeURIComponent(url.pathname+url.search),303);
  const fields=Array.from(url.searchParams).map(([k,v])=>'<input type="hidden" name="'+esc(k)+'" value="'+esc(v)+'">').join('');
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect CinexBridge</title><body style="font:18px system-ui;background:#10131b;color:#f7f8fc;margin:0;padding:32px"><main style="max-width:580px;margin:36px auto"><h1>Connect CinexBridge</h1><p>Authorize <strong>'+esc(new URL(auth.redirect).hostname)+'</strong> to access this CinexVideo account.</p><p>Signed in as '+esc(user.email||'your account')+'.</p><ul><li>Read your production status and purchased-credit balance.</li><li>Import selected stories, references and draft revisions.</li><li>No credit purchases, rendering, account administration or deletion.</li></ul><p>Only authorize a client you trust. You can revoke its access anytime in your CinexVideo account.</p><form method="post" action="/account/bridge/authorize">'+fields+'<button style="padding:12px 20px" name="decision" value="approve">Authorize</button> <button style="padding:12px 20px" name="decision" value="deny">Cancel</button></form></main></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 }catch{return fail('Authorization unavailable.',503);}
}
export async function POST(request){
 if(!enabled())return fail('CinexBridge is not enabled.',503);
 try{
 const user=await browserUser(request,true);if(!user)return fail('Sign in required.',401);
 const p=new URLSearchParams(await boundedText(request,16000)),auth=await authorizationRequest(p);
 if(!auth)return fail('Invalid authorization request.');
 if(p.get('decision')==='deny'){const dest=new URL(auth.redirect);dest.searchParams.set('error','access_denied');if(auth.state!==null)dest.searchParams.set('state',auth.state);return Response.redirect(dest,303);}
 if(p.get('decision')!=='approve')return fail('Confirm authorization.');
 return Response.redirect(await authorizeCode(user,auth),303);
 }catch{return fail('Authorization failed.',503);}
}
