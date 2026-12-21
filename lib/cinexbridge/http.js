import { publicOrigin, resource, SCOPE } from './contract.js';
export const metadata = () => ({
 issuer:publicOrigin(),authorization_endpoint:publicOrigin()+'/account/bridge/authorize',token_endpoint:publicOrigin()+'/api/cinexbridge/token',
 registration_endpoint:publicOrigin()+'/api/cinexbridge/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
 token_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256'],scopes_supported:[SCOPE]
});
export const protectedResource = () => ({resource:resource(),authorization_servers:[publicOrigin()],scopes_supported:[SCOPE],bearer_methods_supported:['header'],resource_name:'CinexVideo CinexBridge'});
export function originAllowed(request){
  const o=request.headers.get('origin');
  return !o || [publicOrigin(),'https://chatgpt.com','https://claude.ai','https://www.perplexity.ai','https://perplexity.ai'].includes(o);
}
export async function boundedText(request,max=500000){
  if(Number(request.headers.get('content-length')||0)>max)throw Error('Request too large.');
  const chunks=[];let size=0;const reader=request.body?.getReader();if(!reader)return '';
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('Request too large.');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  return Buffer.concat(chunks).toString('utf8');
}
