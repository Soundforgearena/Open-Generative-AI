import { timingSafeEqual,createHash } from 'node:crypto';
import { enabled,json,fail } from '../../../../lib/cinexbridge/server.js';
import { runCinexbridgeWorker } from '../../../../lib/cinexbridge/worker.js';
import { isMaintenanceEnabled } from '../../../../lib/cinexvideo-server';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
const hash=x=>createHash('sha256').update(x).digest();
export async function POST(request){
 if(!enabled())return fail('CinexBridge disabled.',503);
 const configured=process.env.CINEXBRIDGE_WORKER_SECRET||'';
 const supplied=request.headers.get('authorization')||'';
 if(configured.length<32||!timingSafeEqual(hash(supplied),hash('Bearer '+configured)))return fail('Unauthorized.',401);
 try{if(await isMaintenanceEnabled())return fail('Maintenance enabled.',503);return json({jobs:await runCinexbridgeWorker()});}catch{return fail('Worker queue unavailable.',503);}
}
