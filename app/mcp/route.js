import { enabled,tokenUser,unauthorized,json,callTool } from '../../lib/cinexbridge/server.js';
import { SUPPORTED_PROTOCOLS,tools,responseText } from '../../lib/cinexbridge/contract.js';
import { boundedText,originAllowed } from '../../lib/cinexbridge/http.js';
import { rateLimit } from '../../lib/rate-limit.js';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const off=()=>json({error:'CinexBridge is not enabled.'},503);
export async function GET(request){
 if(!enabled())return off();if(!originAllowed(request))return json({error:'Invalid origin'},403);
 try{if(!await tokenUser(request))return unauthorized();return new Response(null,{status:405,headers:{Allow:'POST'}});}catch{return json({error:'Bridge unavailable.'},503);}
}
export async function DELETE(request){return GET(request);}
export async function POST(request){
 if(!enabled())return off();if(!originAllowed(request))return json({error:'Invalid origin'},403);
 let id=null;
 try{
  const connection=await tokenUser(request);if(!connection)return unauthorized();
  const limited=rateLimit('bridge:'+connection.user_id,{limit:40,windowMs:60000});if(limited)return limited;
  let message;try{message=JSON.parse(await boundedText(request));}catch{return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid or oversized JSON'}},400);}
  id=message?.id??null;
  const err=(code,message)=>json({jsonrpc:'2.0',id,error:{code,message}});
  const ok=result=>json({jsonrpc:'2.0',id,result});
  if(!message||Array.isArray(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string')return err(-32600,'Invalid Request');
  const protocol=request.headers.get('mcp-protocol-version');
  if(protocol&&!SUPPORTED_PROTOCOLS.includes(protocol))return json({error:'Unsupported protocol version'},400);
  if(message.method.startsWith('notifications/')&&!Object.hasOwn(message,'id'))return new Response(null,{status:202});
  if(!Object.hasOwn(message,'id'))return new Response(null,{status:202});
  if(message.method==='initialize')return ok({protocolVersion:SUPPORTED_PROTOCOLS.includes(message.params?.protocolVersion)?message.params.protocolVersion:SUPPORTED_PROTOCOLS[0],capabilities:{tools:{}},serverInfo:{name:'cinexbridge',version:'0.1.0'},instructions:'Operate only on the connected creator’s selected content. Import creates draft episodes only. Purchased credits are required to import, attach images or propose revisions. All AI planning and renders occur in Maestro under existing credit and confirmation rules.'});
  if(message.method==='ping')return ok({});
  if(message.method==='tools/list')return ok({tools});
  if(message.method==='tools/call'){
    const name=message.params?.name,args=message.params?.arguments??{};
    if(!tools.some(t=>t.name===name)||!args||typeof args!=='object'||Array.isArray(args))return err(-32602,'Invalid tool arguments');
    try{return ok(responseText(await callTool(connection.user_id,name,args)));}
    catch(e){return ok(responseText({error:e.message||'Request failed.'},true));}
  }
  return err(-32601,'Method not found');
 }catch{return json({jsonrpc:'2.0',id,error:{code:-32603,message:'Bridge unavailable. Please retry.'}},503);}
}
