// Run as a Railway cron command (e.g. every five minutes). Exit nonzero for
// misconfiguration or failed invocation; never print authorization data.
const origin=process.env.CINEXBRIDGE_ORIGIN||'https://cinexvideo.app';
const secret=process.env.CINEXBRIDGE_WORKER_SECRET;
if(!secret||secret.length<32)throw Error('Worker secret is not configured.');
const url=new URL('/api/cinexbridge/worker',origin);
if(url.protocol!=='https:')throw Error('Worker origin must use HTTPS.');
const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+secret},redirect:'error',signal:AbortSignal.timeout(55000)});
if(!r.ok)throw Error('Worker request failed: '+r.status);
const body=await r.json();console.log(JSON.stringify({processed:body.jobs?.length||0,states:body.jobs?.map(j=>j.status)||[]}));
