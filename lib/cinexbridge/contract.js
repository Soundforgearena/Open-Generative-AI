import { createHash, randomUUID, randomBytes } from 'node:crypto';

export const SCOPE = 'cinexbridge';
export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const digest = (value) => createHash('sha256').update(value).digest('base64url');
export const secret = (prefix) => prefix + randomBytes(32).toString('base64url');
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const publicOrigin = () => {
  const u = new URL(process.env.CINEXBRIDGE_ORIGIN || 'https://cinexvideo.app');
  if (u.protocol !== 'https:' || u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw Error('Invalid bridge origin');
  return u.origin;
};
export const resource = () => publicOrigin() + '/mcp';
export const nonempty = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const str = (v, max) => typeof v === 'string' ? v.slice(0,max) : '';
const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function validRedirect(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && !u.hash && !!u.hostname
      && !/^(localhost|127\.|\[|10\.|192\.168\.|169\.254\.)/i.test(u.hostname);
  } catch { return false; }
}
export const validChallenge = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
export const validVerifier = (v) => typeof v === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(v);
export function validateBundle(a) {
  if (!obj(a) || !nonempty(a.import_key, 128) || !nonempty(a.title, 200) || !Array.isArray(a.episodes) || !a.episodes.length || a.episodes.length > 12)
    throw Error('Provide a stable import key, a title and 1–12 episode outlines.');
  if (!['chatgpt','claude','perplexity','other'].includes(a.source)) throw Error('Select the source assistant.');
  if (JSON.stringify(a).length > 350000) throw Error('Import is too large. Send up to twelve episodes at a time.');
  if (a.episodes.some((e) => !obj(e) || !nonempty(e.title,120) || !nonempty(e.summary,1200) || (e.script != null && !nonempty(e.script,40000)))) throw Error('Each episode needs a title and summary; scripts are optional (40,000 characters each).');
  if (a.characters != null && (!Array.isArray(a.characters) || a.characters.length > 10 || a.characters.some(c => !obj(c) || !nonempty(c.name,60)))) throw Error('Supply up to ten named character cards.');
  if (a.locations != null && (!Array.isArray(a.locations) || a.locations.length > 12 || a.locations.some(l => !obj(l) || !nonempty(l.name,80)))) throw Error('Supply up to twelve named locations.');
  if (a.plot_threads != null && (!Array.isArray(a.plot_threads) || a.plot_threads.length > 8)) throw Error('Supply up to eight plot threads.');
  return {
    import_key: a.import_key, source: a.source,
    title: a.title.trim(), logline: str(a.logline,600), tone: str(a.tone,400),
    characters: (a.characters || []).map(c=>({name:c.name,role:str(c.role,200),look:str(c.look,400),outfit:str(c.outfit,300),voice:str(c.voice,200),personality:str(c.personality,300),relationships:str(c.relationships,400)})),
    locations: (a.locations || []).map(l=>({name:l.name,look:str(l.look,300)})),
    plot_threads: (a.plot_threads || []).filter(obj).map(t=>({name:str(t.name,120),setup:str(t.setup,400),payoff_episode:Number.isSafeInteger(t.payoff_episode)?t.payoff_episode:null})),
    episodes: a.episodes.map((e,i)=>({number:i+1,title:e.title,summary:e.summary,logline:str(e.logline,400),cliffhanger:str(e.cliffhanger,400),script:str(e.script,40000)})),
    settings: {style: str(a.style,40) || 'Cinematic', aspect_ratio: ['16:9','9:16','4:3','1:1','2.39:1'].includes(a.aspect_ratio)?a.aspect_ratio:'16:9',duration:60}
  };
}
const string = {type:'string'};
const named = (keys, required=['name']) => ({type:'object',properties:Object.fromEntries(keys.map(k=>[k,string])),required,additionalProperties:false});
const input = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
function tool(name,title,description,properties,required,write=false,extra={}) {
  const securitySchemes=[{type:'oauth2',scopes:[SCOPE]}];
  return {name,title,description,inputSchema:input(properties,required),annotations:{readOnlyHint:!write,destructiveHint:false,idempotentHint:true,openWorldHint:false},securitySchemes,_meta:{securitySchemes,...extra}};
}
export const tools = [
  tool('cinexbridge_account','Check CinexVideo account','Check purchased credit availability. No generation or purchase occurs.',{},[]),
  tool('list_productions','List my productions','List only the connected creator’s own native CinexVideo productions.',{},[]),
  tool('production_status','Get production status','Get the status and scene counts of an owned production.',{project_id:string},['project_id']),
  tool('import_series','Import a series into Maestro','Import the selected original story, character cards, episode outlines, and optional full scripts as reviewable native drafts. Use the same import_key for retries. Requires purchased credits; does not generate media or debit credits.',{
    import_key:string,source:{type:'string',enum:['chatgpt','claude','perplexity','other']},title:string,logline:string,tone:string,style:string,aspect_ratio:string,
    characters:{type:'array',maxItems:10,items:named(['name','role','look','outfit','voice','personality','relationships'])},
    locations:{type:'array',maxItems:12,items:named(['name','look'])},
    plot_threads:{type:'array',maxItems:8,items:input({name:string,setup:string,payoff_episode:{type:'integer'}},['name','setup'])},
    episodes:{type:'array',minItems:1,maxItems:12,items:input({title:string,summary:string,logline:string,cliffhanger:string,script:string},['title','summary'])}
  },['import_key','source','title','episodes'],true),
  tool('prepare_reference_upload','Open private reference uploader','Return the owner-only studio link for adding images/audio with the existing upload checks and likeness consent. Never pass arbitrary public image URLs or credentials.',{project_id:string},['project_id']),
  tool('propose_revision','Propose a draft revision','Queue an approved project-specific script change for creator review. Never replaces locked content or renders media.',{project_id:string,revision_key:string,notes:string},['project_id','revision_key','notes'],true)
];
export function responseText(data,isError=false) {
  return {content:[{type:'text',text:JSON.stringify(data)}],...(isError?{isError:true}:{})};
}

const file = input({download_url:string,file_id:string,mime_type:string,file_name:string},['download_url','file_id']);
tools.push(tool('attach_chatgpt_reference','Import an authorized ChatGPT image','Copy one explicitly selected ChatGPT image into the private production reference library. It is not automatically approved for likeness use. If unsupported, use the studio uploader.',{project_id:string,name:string,file},['project_id','name','file'],true,{'openai/fileParams':['file']}));
export function allowedFileUrl(value) {
  try {
    const u = new URL(value);
    const known = (process.env.CINEXBRIDGE_FILE_HOSTS || 'files.oaiusercontent.com,*.oaiusercontent.com').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    return u.protocol==='https:' && !u.username && !u.password && !u.port && !u.hash && known.some(h => h.startsWith('*.') ? u.hostname.endsWith(h.slice(1)) : u.hostname===h) ? u : null;
  } catch { return null; }
}
export function sniffImage(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return {mime:'image/png',extension:'png'};
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return {mime:'image/jpeg',extension:'jpg'};
  if (bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return {mime:'image/webp',extension:'webp'};
  return null;
}
tools.push(tool('revise_draft_screenplay','Update an imported draft screenplay','Replace only the screenplay of an owned, unplanned draft with an expressly approved new version. Previous text is retained, worker preparation reruns, and scenes are never overwritten. Get expected_screenplay_hash from production_status first. Requires purchased credits.',{project_id:string,revision_key:string,expected_screenplay_hash:string,screenplay:string},['project_id','revision_key','expected_screenplay_hash','screenplay'],true));
