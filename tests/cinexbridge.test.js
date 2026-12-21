import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBundle,digest,secret,validRedirect,validChallenge,validVerifier,allowedFileUrl,sniffImage,tools} from '../lib/cinexbridge/contract.js';
import {seriesEpisodesFromProjects,normalizeSeriesPlan} from '../lib/director/series.js';
import {boundedText,originAllowed,metadata,protectedResource} from '../lib/cinexbridge/http.js';
const fixture={source:'chatgpt',import_key:'test-series-1',title:'The Lantern',characters:[{name:'Ari',voice:'quiet baritone',look:'silver jacket'}],locations:[{name:'Dock',look:'Rain'}],episodes:[{title:'Arrival',summary:'Ari finds a lantern.',script:'INT. DOCK - NIGHT\nAri looks up.'}]};
test('import keeps script newlines and does not accept client ownership or payment fields',()=>{
 const p=validateBundle({...fixture,owner_id:'attacker',credits:1000,episodes:[{...fixture.episodes[0],status:'delivered'}]});
 assert.equal(p.episodes[0].script,fixture.episodes[0].script);assert.equal(p.owner_id,undefined);assert.equal(p.episodes[0].status,undefined);assert.equal(p.settings.aspect_ratio,'16:9');
 assert.equal(normalizeSeriesPlan(p).bible.characters[0].voice,'quiet baritone');
});
test('bad, oversized and unstructured imports fail',()=>{
 for(const b of [{...fixture,episodes:[]},{...fixture,episodes:[{title:'x',summary:'x',script:'x'.repeat(40001)}]},{...fixture,source:'bad'},{...fixture,characters:[{}]}])assert.throws(()=>validateBundle(b));
});
test('stored screenplay is returned to native series planner',()=>{
 const [e]=seriesEpisodesFromProjects([{id:'1',visual_identity:{series:{episode_number:1}},director_plan:{cinexbridge:{screenplay:fixture.episodes[0].script},series_episode:{title:'Arrival'}}}]);
 assert.equal(e.bridge_screenplay,fixture.episodes[0].script);
});
test('OAuth uses strict HTTPS, high entropy and PKCE',()=>{
 assert.equal(validRedirect('https://claude.ai/api/mcp/auth_callback'),true);
 for(const u of ['http://example.org','https://localhost','https://127.0.0.1','https://a:b@example.org','https://example.org/#x'])assert.equal(validRedirect(u),false);
 const code=secret('cba_');assert.equal(code.length,47);assert.equal(validChallenge(digest(code)),true);assert.equal(validVerifier('a'.repeat(43)),true);assert.equal(validVerifier('a'),false);
 assert.equal(metadata().code_challenge_methods_supported[0],'S256');assert.equal(protectedResource().resource,'https://cinexvideo.app/mcp');
});
test('reference import rejects arbitrary URLs and invalid content',()=>{
 assert.ok(allowedFileUrl('https://files.oaiusercontent.com/foo'));
 for(const u of ['https://127.0.0.1/a','https://files.oaiusercontent.com.evil.com/foo','http://files.oaiusercontent.com/foo','https://user:pass@files.oaiusercontent.com/x','https://files.oaiusercontent.com:8443/x'])assert.equal(allowedFileUrl(u),null);
 assert.equal(sniffImage(Buffer.from('<html>bad</html>')),null);assert.equal(sniffImage(Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0])).mime,'image/png');
});
test('MCP descriptor permits no generation or billing bypass; correct file schema',()=>{
 assert.equal(tools.some(t=>/render|generate|purchase/i.test(t.name)),false);
 const t=tools.find(t=>t.name==='attach_chatgpt_reference');
 assert.deepEqual(t._meta['openai/fileParams'],['file']);
 assert.deepEqual(t.inputSchema.properties.file.required,['download_url','file_id']);
 assert.equal(tools.find(t=>t.name==='import_series').annotations.readOnlyHint,false);
});
test('HTTP size and origin checks',async()=>{
 assert.equal(originAllowed(new Request('https://cinexvideo.app/mcp',{headers:{origin:'https://evil.invalid'}})),false);
 await assert.rejects(()=>boundedText(new Request('https://cinexvideo.app/mcp',{method:'POST',body:'123456'}),5));
});

import {segmentScreenplay} from '../lib/cinexbridge/segment.js';
test('worker segments long scripts losslessly and respects Director limit',()=>{
 const script=('EXT. CITY — NIGHT\nAn original hero arrives. 🦸\n\nAri: Hello.\n').repeat(300);
 const parts=segmentScreenplay(script);
 assert.ok(parts.length>1);
 assert.equal(parts.map(p=>p.text).join(''),script);
 assert.ok(parts.every((p,i)=>p.text.length<=4200 && p.number===i+1 && p.text===script.slice(p.start,p.end)));
});
test('worker handles a long unbroken Unicode passage without data loss',()=>{
 const text='🦸'.repeat(9000);
 const parts=segmentScreenplay(text,4199);
 assert.equal(parts.map(p=>p.text).join(''),text);
 assert.ok(parts.every(p=>!/[\uD800-\uDBFF]$/.test(p.text)));
});
