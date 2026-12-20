import { randomUUID } from 'node:crypto';
import { createClient,selectRows,selectOne,insertRows,updateRows,callRpc,isMaintenanceEnabled,uploadStorageObject,deleteStorageObject } from '../cinexvideo-server';
import { normalizeSeriesPlan } from '../director/series.js';
import { rateLimit } from '../rate-limit.js';
import { digest,secret,UUID,publicOrigin,resource,validateBundle,validRedirect,validChallenge,validVerifier,nonempty,allowedFileUrl,sniffImage } from './contract.js';
export const enabled = () => process.env.CINEXBRIDGE_ENABLED === 'true';
export const json = (body,status=200,headers={}) => Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
export const fail = (message,status=400) => json({error:message},status);
export function unauthorized() {
  return json({error:'unauthorized'},401,{'WWW-Authenticate': 'Bearer resource_metadata="'+publicOrigin()+'/.well-known/oauth-protected-resource/mcp"'});
}
const now = () => new Date().toISOString();
const future = (seconds) => new Date(Date.now()+seconds*1000).toISOString();
const active = async userId => (await selectOne('user_account_status',{user_id:'eq.'+userId},'active'))?.active !== false;
export async function browserUser(request,write=false) {
  if (write && request.headers.get('origin') !== publicOrigin()) return null;
  const supabase = await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  return user && await active(user.id) ? user : null;
}
export async function tokenUser(request) {
  const value=request.headers.get('authorization')?.match(/^Bearer (cb_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!value) return null;
  const c=await selectOne('cinexbridge_connections',{token_hash:'eq.'+digest(value),revoked_at:'is.null',expires_at:'gt.'+now()},'id,user_id,label');
  return c && await active(c.user_id) ? c : null;
}
export async function paidCredits(userId) {
  const x=await callRpc('paid_credits_available',{p_user_id:userId});
  if (!x.ok || !Number.isFinite(Number(x.data))) throw Error('Purchased credit balance is unavailable. Please try again.');
  return Math.max(0,Number(x.data));
}
async function requirePaid(userId) {
  if (await isMaintenanceEnabled()) throw Error('Creative services are temporarily unavailable.');
  if (await paidCredits(userId) < 1) throw Error('Purchased credits are required. Add credits at '+publicOrigin()+'/account?buy=1. Bonus credits do not qualify.');
}
export async function issueConnection({userId,clientId=null,label,personal=false}) {
  const access=secret('cb_'), refresh=personal?null:secret('cbr_');
  const expires=personal?60*60*24*30:3600;
  const result=await insertRows('cinexbridge_connections',{user_id:userId,client_id:clientId,label,token_hash:digest(access),refresh_hash:refresh?digest(refresh):null,expires_at:future(expires),refresh_expires_at:refresh?future(60*60*24*30):null});
  if (!result.ok) throw Error('Unable to create connection.');
  return {access_token:access,token_type:'Bearer',expires_in:expires,scope:'cinexbridge',...(refresh?{refresh_token:refresh}:{})};
}
export async function registerClient(body,request) {
  const ip=request.headers.get('x-real-ip')||'shared';
  if (rateLimit('bridge-reg:'+ip,{limit:30,windowMs:60000})) return fail('Too many requests.',429);
  const redirects=body.redirect_uris;
  if (!Array.isArray(redirects)||!redirects.length||redirects.length>5||!redirects.every(validRedirect) || (body.token_endpoint_auth_method && body.token_endpoint_auth_method!=='none')) return json({error:'invalid_client_metadata'},400);
  const id=secret('cbc_');
  const label=String(body.client_name||'Creative assistant').slice(0,80);
  const row=await insertRows('cinexbridge_clients',{id,label,redirects});
  return row.ok ? json({client_id:id,client_name:label,redirect_uris:redirects,token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code'],scope:'cinexbridge'},201) : fail('Registration unavailable.',503);
}
export async function authorizationRequest(p) {
  const clientId=p.get('client_id'), redirect=p.get('redirect_uri'), challenge=p.get('code_challenge');
  if (!/^cbc_[A-Za-z0-9_-]{43}$/.test(clientId||'') || !validRedirect(redirect) || !validChallenge(challenge) || p.get('response_type')!=='code' || p.get('code_challenge_method')!=='S256' || (p.get('resource') && p.get('resource')!==resource()) || (p.get('scope') && p.get('scope')!=='cinexbridge') || (p.get('state')||'').length>2048) return null;
  const client=await selectOne('cinexbridge_clients',{id:'eq.'+clientId});
  return client?.redirects?.includes(redirect)?{client,redirect,challenge,state:p.get('state')}:null;
}
export async function authorizeCode(user,auth) {
  const code=secret('cba_');
  const saved=await insertRows('cinexbridge_codes',{code_hash:digest(code),user_id:user.id,client_id:auth.client.id,redirect_uri:auth.redirect,challenge:auth.challenge,expires_at:future(300)});
  if (!saved.ok) throw Error('Unable to authorize.');
  const target=new URL(auth.redirect);target.searchParams.set('code',code);if(auth.state!==null)target.searchParams.set('state',auth.state);
  return target;
}
export async function exchangeToken(p) {
  const clientId=p.get('client_id');
  if (!/^cbc_[A-Za-z0-9_-]{43}$/.test(clientId||'') || (p.get('resource') && p.get('resource')!==resource())) return json({error:'invalid_client'},400);
  const invalid=()=>json({error:'invalid_grant'},400);
  if (p.get('grant_type')==='authorization_code') {
    const code=p.get('code'), verifier=p.get('code_verifier');
    if (!/^cba_[A-Za-z0-9_-]{43}$/.test(code||'') || !validVerifier(verifier)) return invalid();
    const c=await selectOne('cinexbridge_codes',{code_hash:'eq.'+digest(code),client_id:'eq.'+clientId,consumed_at:'is.null',expires_at:'gt.'+now()});
    if (!c || c.redirect_uri!==p.get('redirect_uri') || c.challenge!==digest(verifier) || !await active(c.user_id)) return invalid();
    const claimed=await updateRows('cinexbridge_codes',{code_hash:'eq.'+c.code_hash,consumed_at:'is.null',expires_at:'gt.'+now()},{consumed_at:now()});
    if(!claimed.ok||claimed.data?.length!==1)return invalid();
    const client=await selectOne('cinexbridge_clients',{id:'eq.'+clientId});
    if (!client) return invalid();
    return json(await issueConnection({userId:c.user_id,clientId,label:new URL(c.redirect_uri).hostname}));
  }
  if (p.get('grant_type')==='refresh_token') {
    const refresh=p.get('refresh_token');
    if (!/^cbr_[A-Za-z0-9_-]{43}$/.test(refresh||''))return invalid();
    const h=digest(refresh);
    const c=await selectOne('cinexbridge_connections',{refresh_hash:'eq.'+h,client_id:'eq.'+clientId,revoked_at:'is.null',refresh_expires_at:'gt.'+now()});
    if(!c||!await active(c.user_id))return invalid();
    const access=secret('cb_'), next=secret('cbr_');
    const upd=await updateRows('cinexbridge_connections',{id:'eq.'+c.id,refresh_hash:'eq.'+h,revoked_at:'is.null'},{token_hash:digest(access),refresh_hash:digest(next),expires_at:future(3600),refresh_expires_at:future(60*60*24*30)});
    if(!upd.ok||upd.data?.length!==1)return invalid();
    return json({access_token:access,refresh_token:next,token_type:'Bearer',expires_in:3600,scope:'cinexbridge'});
  }
  return json({error:'unsupported_grant_type'},400);
}
export async function ownerProject(userId,id) {
  if(!UUID.test(id||''))throw Error('Invalid production ID.');
  const project=await selectOne('projects',{id:'eq.'+id,owner_id:'eq.'+userId},'id,title,status,visual_identity,director_plan,updated_at');
  if(!project)throw Error('Production not found.');
  return project;
}
async function importSeries(userId,args) {
  await requirePaid(userId);
  const b=validateBundle(args), native=normalizeSeriesPlan(b);
  if (!native || native.episodes.length!==b.episodes.length) throw Error('Every episode requires a valid outline.');
  const id=randomUUID(), series={id,title:native.title,logline:native.logline,bible:native.bible,style:b.settings};
  const projects=native.episodes.map((ep,i)=>({
    id:randomUUID(),title:(native.title+' · Ep '+ep.number+': '+ep.title).slice(0,200),logline:ep.logline||null,
    visual_identity:{...b.settings,series:{id,title:native.title,episode_number:ep.number,episode_count:native.episodes.length}},
    director_plan:{series,series_episode:ep,scenes:[],cinexbridge:{source:b.source,import_key:b.import_key,screenplay:b.episodes[i].script}}
  }));
  const result={series_id:id,episodes:projects.map((p,i)=>({project_id:p.id,number:i+1,title:b.episodes[i].title})),url:publicOrigin()+'/create/series',status:'draft',screenplay_preparation:'queued_for_worker',credits_charged:0,next:'Review and plan scenes in Maestro using purchased credits.'};
  const saved=await callRpc('cinexbridge_import_series',{p_user_id:userId,p_import_key:b.import_key,p_hash:digest(JSON.stringify(b)),p_projects:projects,p_result:result});
  if (!saved.ok) throw Error('Import failed. Retry with the same import key.');
  if(saved.data?.conflict)throw Error('Import key already belongs to different content. Submit a revision instead.');
  return saved.data;
}
async function attachImage(userId,args) {
  await requirePaid(userId); const p=await ownerProject(userId,args.project_id);
  if(!nonempty(args.name,200)||!nonempty(args.file?.file_id,256))throw Error('Choose a named image.');
  const url=allowedFileUrl(args.file.download_url);
  if(!url)throw Error('File transfer is unavailable from this host. Upload the image privately in the Studio.');
  const cap=15*1024*1024;
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),cache:'no-store'});
  if(!r.ok||Number(r.headers.get('content-length')||0)>cap||!r.body)throw Error('Image unavailable or too large.');
  const chunks=[];let size=0;const reader=r.body.getReader();
  try{ for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>cap){await reader.cancel();throw Error('Image too large.');}chunks.push(Buffer.from(value));} }finally{reader.releaseLock();}
  const data=Buffer.concat(chunks), type=sniffImage(data);
  if(!type)throw Error('Only JPEG, PNG and WebP images are supported.');
  const path=userId+'/'+p.id+'/cinexbridge-'+digest(data)+'.'+type.extension;
  const existing=await selectOne('project_assets',{project_id:'eq.'+p.id,storage_path:'eq.'+path},'id,name');
  if(existing)return {asset_id:existing.id,name:existing.name,reused:true};
  const assets=await selectRows('project_assets',{project_id:'eq.'+p.id,limit:30},'id');
  if(assets.length>=30)throw Error('Reference library is full.');
  const used=await callRpc('storage_used_bytes',{p_user_id:userId});
  if(!used.ok||Number(used.data)+size>(Number(process.env.UPLOAD_QUOTA_MB)||500)*1048576)throw Error('Reference quota unavailable or exceeded.');
  if(!await uploadStorageObject('cinexvideo-references',path,data,type.mime))throw Error('Image storage failed.');
  const created=await insertRows('project_assets',{project_id:p.id,kind:'reference',name:args.name.trim(),notes:'Imported via CinexBridge. Review rights and likeness before using.',storage_path:path,locked:false});
  if(!created.ok){const duplicate=await selectOne('project_assets',{project_id:'eq.'+p.id,storage_path:'eq.'+path},'id,name');if(duplicate)return {asset_id:duplicate.id,reused:true};await deleteStorageObject('cinexvideo-references',path);throw Error('Image reference could not be saved.');}
  return {asset_id:created.data[0].id,name:args.name,project_url:publicOrigin()+'/create/project/'+p.id,requires_review:true};
}
export async function callTool(userId,name,args={}) {
  if(name==='cinexbridge_account')return {paid_credits:await paidCredits(userId),credit_url:publicOrigin()+'/account?buy=1',paid_work_required:true};
  if(name==='list_productions')return {projects:await selectRows('projects',{owner_id:'eq.'+userId,order:'updated_at.desc',limit:50},'id,title,lane,status,updated_at')};
  if(name==='production_status'||name==='prepare_reference_upload'){
    const p=await ownerProject(userId,args.project_id),url=publicOrigin()+'/create/project/'+p.id;
    if(name==='prepare_reference_upload')return {url,steps:'Open Reference Library in the Studio, choose your file, and confirm use rights. Do not share credentials.'};
    const scenes=await selectRows('scenes',{project_id:'eq.'+p.id,limit:60},'id,status');
    const revisions=await selectRows('cinexbridge_revisions',{user_id:'eq.'+userId,project_id:'eq.'+p.id,order:'created_at.desc',limit:20},'id,notes,created_at');
    const job=await selectOne('cinexbridge_jobs',{user_id:'eq.'+userId,project_id:'eq.'+p.id},'status,last_error');
    return {id:p.id,title:p.title,status:p.status,url,scenes:scenes.length,approved:scenes.filter(s=>s.status==='approved').length,revisions,screenplay_preparation:job?.status||null,screenplay_hash:p.director_plan?.cinexbridge ? digest(p.director_plan.cinexbridge.screenplay||'') : null};
  }
  if(name==='import_series')return importSeries(userId,args);
  if(name==='attach_chatgpt_reference')return attachImage(userId,args);
  if(name==='revise_draft_screenplay'){
    await requirePaid(userId);const p=await ownerProject(userId,args.project_id);
    if(!nonempty(args.revision_key,128)||!nonempty(args.screenplay,40000)||!nonempty(args.expected_screenplay_hash,43))throw Error('A revision key, expected screenplay hash and complete new screenplay are required.');
    const nextHash=digest(args.screenplay);
    const prior=await selectOne('cinexbridge_script_versions',{user_id:'eq.'+userId,project_id:'eq.'+p.id,revision_key:'eq.'+args.revision_key},'id,new_hash');
    if(prior){if(prior.new_hash!==nextHash)throw Error('Revision key conflict.');return {project_id:p.id,revision_id:prior.id,status:'queued_or_prepared',reused:true};}
    const previous=p.director_plan?.cinexbridge?.screenplay||'';
    if(!p.director_plan?.cinexbridge||digest(previous)!==args.expected_screenplay_hash)throw Error('The draft changed. Refresh its production status before revising.');
    const updated=await callRpc('cinexbridge_revise_draft',{p_user_id:userId,p_project_id:p.id,p_revision_key:args.revision_key,p_previous:previous,p_next:args.screenplay,p_new_hash:nextHash});
    if(!updated.ok)throw Error('Draft revision unavailable; retry with the same key.');
    if(updated.data?.error==='production_locked')throw Error('This production has existing scenes. Submit a revision proposal instead.');
    if(updated.data?.error)throw Error('Draft revision conflict. Refresh production status.');
    return {...updated.data,url:publicOrigin()+'/create/series',credits_charged:0};
  }
  if(name==='propose_revision'){
    await requirePaid(userId);const p=await ownerProject(userId,args.project_id);
    if(!nonempty(args.revision_key,128)||!nonempty(args.notes,12000))throw Error('Revision key and notes are required.');
    const filters={user_id:'eq.'+userId,project_id:'eq.'+p.id,revision_key:'eq.'+args.revision_key};
    let r=await selectOne('cinexbridge_revisions',filters);
    if(!r){await insertRows('cinexbridge_revisions',{user_id:userId,project_id:p.id,revision_key:args.revision_key,notes:args.notes});r=await selectOne('cinexbridge_revisions',filters);}
    if(!r||r.notes!==args.notes)throw Error('Revision key conflict or save failure.');
    return {revision_id:r.id,status:'pending_review',url:publicOrigin()+'/account/bridge',message:'Revision saved for review. No locked content has been changed.'};
  }
  throw Error('Unknown CinexBridge tool.');
}
