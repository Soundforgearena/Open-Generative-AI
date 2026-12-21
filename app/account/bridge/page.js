'use client';
import { useEffect,useState } from 'react';
import Link from 'next/link';
import CinexRoutePage from '@/components/CinexRoutePage';
export default function BridgePage(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[label,setLabel]=useState('Claude'),[token,setToken]=useState(''),[busy,setBusy]=useState(false);
 async function reload(){try{const r=await fetch('/api/cinexbridge/connections',{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error);setData(j);setError('');}catch(e){setError(e.message);}}
 useEffect(()=>{reload();},[]);
 async function change(action,id){setBusy(true);setToken('');try{const r=await fetch('/api/cinexbridge/connections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id,label})});const j=await r.json();if(!r.ok)throw Error(j.error);if(j.access_token)setToken(j.access_token);await reload();}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <CinexRoutePage eyebrow="Connected assistants" title="CinexBridge" description="Bring your selected stories and images from ChatGPT, Claude and Perplexity into Maestro.">
  <section className="cinex-review-summary"><h2>Connect an assistant</h2><p>Use the remote MCP URL in your assistant's custom connector settings. Choose OAuth with automatic registration where supported; sign in here and approve the access request.</p><p><code>https://cinexvideo.app/mcp</code></p><p>ChatGPT: install a custom MCP plugin where available. Claude: Settings → Connectors → Add custom connector. Perplexity: Settings → Connectors → Custom connector → Remote.</p><p>Paid credits are required for creative imports. Maestro planning and rendering use the existing paid credit workflow. <Link href="/account?buy=1">Add credits</Link>.</p>
   <h3>API key alternative</h3><p>For clients offering API key authentication, create an individual key below. It expires after 30 days. Use Authorization: Bearer. Never paste it into a chat.</p>
   <label>Assistant <select value={label} onChange={e=>setLabel(e.target.value)}><option>Claude</option><option>Perplexity</option><option>Other MCP client</option></select></label>
   <button className="cinex-route-primary" type="button" disabled={!data||busy} onClick={()=>change('create')}>Create connection key</button>
   {token&&<div role="status"><p>Copy your key now. We will not show it again.</p><input readOnly aria-label="New connection key" value={token}/><button type="button" onClick={()=>navigator.clipboard.writeText(token).catch(()=>setError('Copy manually from the key field.'))}>Copy key</button><button type="button" onClick={()=>setToken('')}>Hide</button></div>}
  </section>
  {error&&<p role="alert" className="cinex-form-error">{error}</p>}
  {data&&<section className="cinex-review-summary"><h2>Active connections</h2>{data.connections.length?data.connections.map(c=><div key={c.id}><strong>{c.label}</strong> · expires {new Date(c.expires_at).toLocaleDateString()} <button type="button" disabled={busy} onClick={()=>change('revoke',c.id)}>Disconnect</button></div>):<p>No connections yet.</p>}<h2>Imported revision proposals</h2><p>Review the notes and apply them in Maestro; proposals never overwrite existing scenes.</p>{data.revisions.length?data.revisions.map(r=><article key={r.id}><p style={{whiteSpace:'pre-wrap'}}>{r.notes}</p><Link href={'/create/project/'+r.project_id}>Open production</Link></article>):<p>No revisions pending review.</p>}</section>}
  <Link href="/create/series">Open series studio</Link> · <Link href="/account">Back to account</Link>
 </CinexRoutePage>;
}
