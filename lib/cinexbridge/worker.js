import { callRpc,selectOne,updateRows } from '../cinexvideo-server';
import { paidCredits } from './server.js';
import { segmentScreenplay } from './segment.js';
export async function runCinexbridgeWorker({limit=5}={}){
 const results=[];
 for(let i=0;i<Math.max(1,Math.min(10,limit));i++){
  const claimed=await callRpc('cinexbridge_claim_job',{});
  if(!claimed.ok)throw Error('Worker queue unavailable.');
  const j=claimed.data?.[0];if(!j)break;
  const lease={id:'eq.'+j.id,lease_token:'eq.'+j.lease_token,status:'eq.running'};
  try{
   const status=await selectOne('user_account_status',{user_id:'eq.'+j.user_id},'active');
   if(status?.active===false){await updateRows('cinexbridge_jobs',lease,{status:'failed',last_error:'Account inactive',lease_token:null,lease_until:null});results.push({job_id:j.id,status:'failed'});continue;}
   if(await paidCredits(j.user_id)<1){
    await updateRows('cinexbridge_jobs',lease,{status:'waiting_credits',attempts:Math.max(0,j.attempts-1),next_attempt_at:new Date(Date.now()+900000).toISOString(),lease_token:null,lease_until:null,last_error:'Purchased credits required'});
    results.push({job_id:j.id,status:'waiting_credits'});continue;
   }
   const project=await selectOne('projects',{id:'eq.'+j.project_id,owner_id:'eq.'+j.user_id},'id,director_plan');
   const script=project?.director_plan?.cinexbridge?.screenplay;
   if(typeof script!=='string'||!script.length||script.length>40000)throw Error('Invalid source script');
   const segments=segmentScreenplay(script);
   const completed=await callRpc('cinexbridge_complete_job',{p_job_id:j.id,p_lease:j.lease_token,p_script:script,p_segments:segments});
   if(!completed.ok||completed.data!==true)throw Error('Could not commit script preparation');
   results.push({job_id:j.id,status:'prepared',segments:segments.length});
  }catch{
   const failed=j.attempts>=5;
   await updateRows('cinexbridge_jobs',lease,{status:failed?'failed':'queued',last_error:'Script preparation could not complete',next_attempt_at:new Date(Date.now()+Math.min(300000,15000*2**j.attempts)).toISOString(),lease_token:null,lease_until:null});
   results.push({job_id:j.id,status:failed?'failed':'retrying'});
  }
 }
 return results;
}
