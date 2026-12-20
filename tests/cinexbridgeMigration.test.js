import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('CinexBridge migration is repeatable, idempotent and denies client roles; worker leases commit only once',async()=>{
 const db=new PGlite();
 const user='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',project='00000000-0000-4000-8000-000000000003';
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create table auth.users(id uuid primary key);
   create table public.projects(id uuid primary key,owner_id uuid not null references auth.users(id),lane text,title text,logline text,visual_identity jsonb,director_plan jsonb,status text);
   create table public.scenes(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id));
   create table public.project_assets(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),storage_path text);
   insert into auth.users values ('${user}'),('${other}');
  `);
  const sql=await readFile(new URL('../supabase/migrations/20261220120000_cinexbridge.sql',import.meta.url),'utf8');
  await db.exec(sql);await db.exec(sql);
  const script='INT. DOCK - NIGHT\nOriginal words.';
  const projects=[{id:project,title:'Test Ep 1',logline:'Test',visual_identity:{},director_plan:{cinexbridge:{screenplay:script}}}];
  const result={series_id:'test',episodes:[{project_id:project}]};
  const args=[user,'same-key','same-hash',JSON.stringify(projects),JSON.stringify(result)];
  const invoke=async(p)=> (await db.query('select cinexbridge_import_series($1::uuid,$2,$3,$4::jsonb,$5::jsonb) result',p)).rows[0].result;
  assert.deepEqual(await invoke(args),result);
  assert.deepEqual(await invoke(args),result);
  assert.deepEqual(await invoke([user,'same-key','different-hash',JSON.stringify(projects),JSON.stringify(result)]),{conflict:true});
  assert.equal(Number((await db.query('select count(*) n from public.projects')).rows[0].n),1);
  assert.equal(Number((await db.query('select count(*) n from public.cinexbridge_jobs')).rows[0].n),1);
  const claimed=(await db.query('select * from public.cinexbridge_claim_job()')).rows[0];
  assert.equal(claimed.user_id,user);assert.equal(claimed.status,'running');
  assert.equal((await db.query('select * from public.cinexbridge_claim_job()')).rows.length,0);
  const complete=async(lease,text)=> (await db.query('select cinexbridge_complete_job($1::uuid,$2::uuid,$3,$4::jsonb) ok',[claimed.id,lease,text,JSON.stringify([{number:1,text:script}])])).rows[0].ok;
  assert.equal(await complete(other,script),false);
  assert.equal(await complete(claimed.lease_token,script),true);
  assert.equal(await complete(claimed.lease_token,script),false);
  const saved=(await db.query('select director_plan,status from public.projects')).rows[0];
  assert.equal(saved.director_plan.cinexbridge.screenplay,script);assert.equal(saved.director_plan.cinexbridge.worker_status,'prepared');assert.equal(saved.status,'draft');
  const revision=async(owner,key,previous,next,hash)=>(await db.query('select cinexbridge_revise_draft($1::uuid,$2::uuid,$3,$4,$5,$6) result',[owner,project,key,previous,next,hash])).rows[0].result;
  assert.deepEqual(await revision(other,'bad',script,'new','hash2'),{error:'not_found'});
  const revised=await revision(user,'r1',script,'new words','hash2');
  assert.equal(revised.status,'queued');
  assert.deepEqual(await revision(user,'r1',script,'new words','hash2'),revised);
  assert.deepEqual(await revision(user,'r2',script,'stale','hash3'),{error:'stale_screenplay'});
  await db.query('insert into public.scenes(project_id) values($1::uuid)',[project]);
  assert.deepEqual(await revision(user,'r3','new words','blocked','hash4'),{error:'production_locked'});
  for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(db.query('select * from public.cinexbridge_connections'),e=>e.code==='42501');
   await assert.rejects(db.query('select * from public.cinexbridge_claim_job()'),e=>e.code==='42501');
   await db.exec('reset role');
  }
 }finally{await db.close();}
});
