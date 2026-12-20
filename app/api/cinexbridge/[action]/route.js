import { enabled,browserUser,registerClient,exchangeToken,issueConnection,json,fail } from '../../../../lib/cinexbridge/server.js';
import { boundedText } from '../../../../lib/cinexbridge/http.js';
import { selectRows,updateRows } from '../../../../lib/cinexvideo-server';
import { UUID } from '../../../../lib/cinexbridge/contract.js';
import { rateLimit } from '../../../../lib/rate-limit.js';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request,{params}){
 if(!enabled())return fail('CinexBridge is not enabled.',503);
 try{
 const {action}=await params;if(action!=='connections')return fail('Not found.',404);
 const user=await browserUser(request);if(!user)return fail('Sign in required.',401);
 const connections=await selectRows('cinexbridge_connections',{user_id:'eq.'+user.id,revoked_at:'is.null',order:'created_at.desc',limit:50},'id,label,expires_at,created_at');
 const revisions=await selectRows('cinexbridge_revisions',{user_id:'eq.'+user.id,order:'created_at.desc',limit:50},'id,project_id,notes,created_at');
 return json({connections,revisions});
 }catch{return fail('Connection details could not be loaded.',503);}
}
export async function POST(request,{params}){
 if(!enabled())return fail('CinexBridge is not enabled.',503);
 try{
 const {action}=await params;
 if(action==='register')return await registerClient(JSON.parse(await boundedText(request,16000)),request);
 if(action==='token'){
  if(rateLimit('bridge-token:'+(request.headers.get('x-real-ip')||'shared'),{limit:120,windowMs:60000}))return fail('Too many requests.',429);
  return await exchangeToken(new URLSearchParams(await boundedText(request,16000)));
 }
 if(action!=='connections')return fail('Not found.',404);
 const user=await browserUser(request,true);if(!user)return fail('Sign in required.',401);
 if(rateLimit('bridge-connect:'+user.id,{limit:10,windowMs:60000}))return fail('Too many requests.',429);
 const body=JSON.parse(await boundedText(request,16000));
 if(body.action==='revoke'){
  if(!UUID.test(body.id||''))return fail('Invalid connection id.');
  const revoked=await updateRows('cinexbridge_connections',{id:'eq.'+body.id,user_id:'eq.'+user.id},{revoked_at:new Date().toISOString()});
  return revoked.ok&&revoked.data?.length===1?json({revoked:true}):fail('Connection not found.',404);
 }
 if(body.action==='create'){
  if(!['Claude','Perplexity','Other MCP client'].includes(body.label))return fail('Choose a client.');
  const active=await selectRows('cinexbridge_connections',{user_id:'eq.'+user.id,revoked_at:'is.null',expires_at:'gt.'+new Date().toISOString(),limit:10},'id');
  if(active.length>=10)return fail('Revoke an old connection first.',409);
  return json(await issueConnection({userId:user.id,label:body.label,personal:true}),201);
 }
 return fail('Unknown action.');
 }catch{return fail('Connection request failed.',400);}
}
