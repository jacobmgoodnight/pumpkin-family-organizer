import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as nodeModule from 'node:module';
import {runInNewContext} from 'node:vm';

// Runs the real pumpkin-profile-invites Edge Function against an in-memory,
// filter-aware fake of two separate households. Nothing contacts Supabase.
// Covers the invitation lifecycle (create, accept, expire, revoke, replace)
// and the boundary between the organizer (parent JWT) and a family member
// (single-person link), including cross-household isolation.
const source=readFileSync(new URL('../supabase/functions/pumpkin-profile-invites/index.ts',import.meta.url),'utf8')
 .replace(/^import \{createClient\} from [^;]+;\s*/m,'');
const javascript=nodeModule.stripTypeScriptTypes?.(source);
const supported={skip:!javascript&&'TypeScript stripping requires Node 22.13 or later'};
const DAY=86400000;
const sha=value=>createHash('sha256').update(value).digest('hex');
const iso=ms=>new Date(ms).toISOString();
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const JWT={[A]:'a'.repeat(120),[B]:'b'.repeat(120),stranger:'s'.repeat(120)};
const IMPORT_A='a1b2c3d4-1111-4111-8111-11111111111f',IMPORT_B='22222222-2222-4222-8222-222222222222';
const BUILTIN='ccd5c6ea6de81bc1';

function households(){
 return {
  pc_accounts:[{user_id:A},{user_id:B}],
  pc_people:[{user_id:A,person_id:'charlotte',display_name:'Charlotte'},{user_id:A,person_id:'violet',display_name:'Violet'},
   {user_id:B,person_id:'charlotte',display_name:'Other Charlotte'},{user_id:B,person_id:'sam',display_name:'Sam'}],
  pc_choices:[{user_id:A,person_id:'violet',template_id:BUILTIN,favorite:true,final_pick:false},
   {user_id:B,person_id:'sam',template_id:'732f385ed6484077',favorite:true,final_pick:true}],
  pc_imports:[{id:IMPORT_A,user_id:A,name:'Our cat',category:'Family imports',difficulty:'',tags:[],thumbnail_path:A+'/imports/'+IMPORT_A+'-original.png',original_path:A+'/imports/'+IMPORT_A+'-original.png',created_at:iso(Date.now()-DAY)},
   {id:IMPORT_B,user_id:B,name:'Their bat',category:'Family imports',difficulty:'',tags:[],thumbnail_path:B+'/imports/'+IMPORT_B+'-original.png',original_path:B+'/imports/'+IMPORT_B+'-original.png',created_at:iso(Date.now()-DAY)}],
  pc_web_ideas:[{id:'idea-b',user_id:B,title:'Private idea',source_url:'https://example.com/b',created_at:iso(Date.now())}],
  pc_profile_invites:[],pc_search_overrides:[],pc_builtin_originals:[]
 };
}

function fakeSupabase(tables,{failNextInsert=null}={}){
 const writes=[],signed=[];
 const compare=(a,b)=>{const x=Date.parse(a),y=Date.parse(b);return Number.isFinite(x)&&Number.isFinite(y)?x-y:String(a).localeCompare(String(b));};
 function from(table){
  const filters=[];let mode='select',payload=null,columns=null,order=null,limit=null,range=null,head=false,returning=false;
  const rows=()=>tables[table]||(tables[table]=[]);
  const project=row=>columns?Object.fromEntries(columns.map(c=>[c,row[c]])):{...row};
  const matches=()=>rows().filter(row=>filters.every(check=>check(row)));
  function run(){
   if(mode==='insert'){
    if(failNextInsert&&failNextInsert.table===table){const error=failNextInsert.error;failNextInsert=null;return {data:null,error};}
    const row={id:globalThis.crypto.randomUUID(),created_at:iso(Date.now()),revoked_at:null,...payload};
    if(table==='pc_profile_invites'&&rows().some(x=>x.owner_id===row.owner_id&&x.person_id===row.person_id&&!x.revoked_at))
     return {data:null,error:{code:'23505',message:'one live link per person'}};
    rows().push(row);writes.push({table,insert:row});return {data:[project(row)],error:null};
   }
   if(mode==='update'){const found=matches();for(const row of found)Object.assign(row,payload);writes.push({table,update:payload,count:found.length});return {data:found.map(project),error:null};}
   if(mode==='upsert'){rows().push({...payload});writes.push({table,upsert:payload});return {data:null,error:null};}
   let found=matches();
   if(order)found=[...found].sort((a,b)=>compare(a[order.column],b[order.column])*(order.ascending?1:-1));
   if(range)found=found.slice(range[0],range[1]+1);
   if(limit!==null)found=found.slice(0,limit);
   return head?{data:null,count:found.length,error:null}:{data:found.map(project),count:found.length,error:null};
  }
  const q={
   select(list,options={}){if(mode==='select'){if(list&&list!=='*')columns=list.split(',').map(c=>c.trim());head=!!options.head;}else{returning=true;if(list)columns=list.split(',').map(c=>c.trim());}return q;},
   insert(row){mode='insert';payload=row;return q;},
   update(values){mode='update';payload=values;return q;},
   async upsert(row){mode='upsert';payload=row;return run();},
   eq(column,value){filters.push(row=>row[column]===value);return q;},
   is(column,value){filters.push(row=>(row[column]??null)===value);return q;},
   gt(column,value){filters.push(row=>compare(row[column],value)>0);return q;},
   gte(column,value){filters.push(row=>compare(row[column],value)>=0);return q;},
   or(expression){const parts=expression.split(',').map(p=>p.split('.'));filters.push(row=>parts.some(([c,,v])=>String(row[c])===v));return q;},
   order(column,{ascending=true}={}){order={column,ascending};return q;},
   limit(n){limit=n;return q;},
   range(a,b){range=[a,b];return q;},
   async maybeSingle(){const r=run();return {data:r.data?.[0]||null,error:r.error};},
   async single(){const r=run();return r.error?r:{data:r.data[0],error:r.data.length===1?null:{message:'not single'}};},
   then(resolve,reject){try{resolve(run());}catch(error){reject(error);}}
  };
  return q;
 }
 const auth={async getUser(jwt){
  const id=Object.keys(JWT).find(k=>JWT[k]===jwt);
  return id?{data:{user:{id,email:id+'@example.test',is_anonymous:false}},error:null}:{data:{user:null},error:{message:'invalid JWT'}};
 }};
 const storage={from(bucket){return {
  async createSignedUrls(paths,seconds){signed.push(...paths.map(path=>({bucket,path,seconds})));return {data:paths.map(path=>({signedUrl:'https://storage.example/'+path})),error:null};},
  async createSignedUrl(path,seconds){signed.push({bucket,path,seconds});return {data:{signedUrl:'https://storage.example/'+path},error:null};}
 };}};
 async function rpc(){return {data:'ok',error:null};}
 return {client:{from,auth,storage,rpc},writes,signed};
}

function endpoint(tables=households(),options){
 let handler;const db=fakeSupabase(tables,options);
 const Deno={env:{get(name){return name==='SUPABASE_URL'?'https://example.invalid':name==='SUPABASE_SERVICE_ROLE_KEY'?'test-key':undefined;}},serve(fn){handler=fn;}};
 runInNewContext(javascript,{Deno,createClient:()=>db.client,Response,Request,URL,TextEncoder,TextDecoder,Uint8Array,crypto,console:{error(){}},btoa,atob,AbortSignal});
 return {tables,db,async call(body,{jwt}={}){
  const response=await handler(new Request('https://example.invalid/functions/v1/pumpkin-profile-invites',{method:'POST',
   headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{})},body:JSON.stringify(body)}));
  return {status:response.status,body:await response.json()};
 }};
}
const organizer=id=>({jwt:JWT[id]});

test('creating a link returns the secret once and stores only its hash',supported,async()=>{
 const app=endpoint();
 const before=Date.now();
 const created=await app.call({action:'create',personId:'charlotte',days:14},organizer(A));
 assert.equal(created.status,200);
 assert.match(created.body.token,/^[A-Za-z0-9_-]{43}$/,'256-bit URL-safe token');
 assert.equal(created.body.name,'Charlotte');
 const [stored]=app.tables.pc_profile_invites;
 assert.equal(stored.token_hash,sha(created.body.token));
 assert.ok(!JSON.stringify(app.tables).includes(created.body.token),'plaintext token is never stored');
 assert.equal(stored.owner_id,A);assert.equal(stored.person_id,'charlotte');
 const lifetime=Date.parse(stored.expires_at)-before;
 assert.ok(lifetime>=14*DAY-1000&&lifetime<=14*DAY+5000,'14-day link');
 const listed=await app.call({action:'list'},organizer(A));
 assert.deepEqual(listed.body.invites.map(x=>x.id),[stored.id]);
 assert.ok(listed.body.invites.every(x=>!('token_hash' in x)&&!('token' in x)),'list never returns secrets or hashes');
});

test('link lifetimes are limited to 7, 14 or 30 days',supported,async()=>{
 for(const [days,expected] of [[7,7],[14,14],[30,30],[365,30],['7',30],[-1,30],[undefined,30]]){
  const app=endpoint();const now=Date.now();
  assert.equal((await app.call({action:'create',personId:'violet',days},organizer(A))).status,200);
  const lifetime=Date.parse(app.tables.pc_profile_invites[0].expires_at)-now;
  assert.ok(Math.abs(lifetime-expected*DAY)<5000,`days=${days} gives ${expected} days`);
 }
});

test('two links for different people get different secrets',supported,async()=>{
 const app=endpoint();
 const one=await app.call({action:'create',personId:'charlotte'},organizer(A));
 const two=await app.call({action:'create',personId:'violet'},organizer(A));
 assert.notEqual(one.body.token,two.body.token);
 assert.equal(app.tables.pc_profile_invites.filter(x=>!x.revoked_at).length,2);
});

test('accepting a link opens only that household and that person',supported,async()=>{
 const app=endpoint();
 const {body:{token}}=await app.call({action:'create',personId:'violet'},organizer(A));
 const opened=await app.call({action:'guest',token});
 assert.equal(opened.status,200);
 assert.equal(opened.body.personId,'violet');assert.equal(opened.body.name,'Violet');
 assert.deepEqual(opened.body.people.map(x=>x.id).sort(),['charlotte','violet']);
 assert.deepEqual(opened.body.choices,[{template_id:BUILTIN,favorite:true,final_pick:false}]);
 assert.deepEqual(opened.body.imports.map(x=>x.id),[IMPORT_A]);
 const text=JSON.stringify(opened.body);
 for(const leak of [B,'Other Charlotte','Sam','Their bat','Private idea','732f385ed6484077','@example.test'])assert.ok(!text.includes(leak),'does not expose '+leak);
});

test('creating a new link replaces the person\'s previous link',supported,async()=>{
 const app=endpoint();
 const first=await app.call({action:'create',personId:'charlotte'},organizer(A));
 const second=await app.call({action:'create',personId:'charlotte'},organizer(A));
 assert.equal(second.status,200);
 assert.equal((await app.call({action:'guest',token:first.body.token})).status,401,'old link stops working');
 assert.equal((await app.call({action:'guest',token:second.body.token})).status,200,'new link works');
 assert.equal(app.tables.pc_profile_invites.filter(x=>x.person_id==='charlotte'&&!x.revoked_at).length,1);
});

test('a create that races another create for the same person is retried, not failed',supported,async()=>{
 const tables=households();
 tables.pc_profile_invites.push({id:'33333333-3333-4333-8333-333333333333',owner_id:A,person_id:'charlotte',token_hash:sha('x'),created_at:iso(Date.now()),expires_at:iso(Date.now()+DAY),revoked_at:null});
 // The first insert loses the race to the one-live-link-per-person index.
 const app=endpoint(tables,{failNextInsert:{table:'pc_profile_invites',error:{code:'23505',message:'duplicate key'}}});
 const created=await app.call({action:'create',personId:'charlotte'},organizer(A));
 assert.equal(created.status,200);
 assert.equal(app.tables.pc_profile_invites.filter(x=>x.person_id==='charlotte'&&!x.revoked_at).length,1);
 assert.equal(app.tables.pc_profile_invites.find(x=>!x.revoked_at).token_hash,sha(created.body.token));
});

test('expired links are refused for every family-member action and write nothing',supported,async()=>{
 const tables=households();const token='E'.repeat(43);
 tables.pc_profile_invites.push({id:'44444444-4444-4444-8444-444444444444',owner_id:A,person_id:'violet',token_hash:sha(token),created_at:iso(Date.now()-31*DAY),expires_at:iso(Date.now()-1000),revoked_at:null});
 const app=endpoint(tables);
 for(const body of [{action:'guest'},{action:'choice',templateId:BUILTIN,favorite:true,finalPick:false},{action:'thumbs',paths:['Thumbnails/'+'a'.repeat(16)+'.jpg']},
  {action:'print',importId:IMPORT_A},{action:'search',query:'cat'},{action:'idea',title:'x',sourceUrl:'https://example.com/x'},{action:'feedback',templateId:BUILTIN,note:'bat'}]){
  const response=await app.call({...body,token});
  assert.equal(response.status,401,body.action);
  assert.equal(response.body.error,'Invitation invalid or expired');
 }
 assert.deepEqual(app.db.writes,[]);assert.deepEqual(app.db.signed,[]);
});

test('a revoked link stops working immediately',supported,async()=>{
 const app=endpoint();
 const created=await app.call({action:'create',personId:'violet'},organizer(A));
 assert.equal((await app.call({action:'choice',token:created.body.token,templateId:BUILTIN,favorite:true,finalPick:true})).status,200);
 assert.equal((await app.call({action:'revoke',id:created.body.id},organizer(A))).status,200);
 const writes=app.db.writes.length;
 assert.equal((await app.call({action:'guest',token:created.body.token})).status,401);
 assert.equal((await app.call({action:'choice',token:created.body.token,templateId:BUILTIN,favorite:false,finalPick:false})).status,401);
 assert.equal(app.db.writes.length,writes,'no write after revocation');
 assert.deepEqual((await app.call({action:'list'},organizer(A))).body.invites,[],'revoked link is no longer listed');
});

test('organizers can neither revoke nor list another household\'s links',supported,async()=>{
 const app=endpoint();
 const created=await app.call({action:'create',personId:'violet'},organizer(A));
 assert.equal((await app.call({action:'revoke',id:created.body.id},organizer(B))).status,200,'no information about foreign IDs');
 assert.equal(app.tables.pc_profile_invites[0].revoked_at,null,'other household\'s revoke has no effect');
 assert.deepEqual((await app.call({action:'list'},organizer(B))).body.invites,[]);
 assert.equal((await app.call({action:'guest',token:created.body.token})).status,200);
 assert.equal((await app.call({action:'create',personId:'violet'},organizer(B))).status,404,'cannot mint a link for another household\'s person');
 assert.equal((await app.call({action:'revoke',id:'not-a-uuid'},organizer(A))).status,400);
});

test('only a signed-in family organizer can list, create or revoke links',supported,async()=>{
 const app=endpoint();
 const {body:{token,id}}=await app.call({action:'create',personId:'violet'},organizer(A));
 for(const body of [{action:'list'},{action:'create',personId:'violet'},{action:'revoke',id}]){
  assert.equal((await app.call(body)).status,401,body.action+' without sign-in');
  assert.equal((await app.call({...body,token})).status,401,body.action+' with only a family link');
  assert.equal((await app.call(body,{jwt:token.padEnd(120,'x')})).status,401,body.action+' with a link as bearer');
  assert.equal((await app.call(body,organizer('stranger'))).status,403,body.action+' by a user without a family account');
 }
 assert.equal(app.tables.pc_profile_invites.filter(x=>x.revoked_at).length,0);
});

test('a family member writes only their own choices, whatever the request names',supported,async()=>{
 const app=endpoint();
 const {body:{token}}=await app.call({action:'create',personId:'charlotte'},organizer(A));
 const saved=await app.call({action:'choice',token,templateId:BUILTIN,favorite:false,finalPick:true,personId:'violet',user_id:B,owner_id:B});
 assert.equal(saved.status,200);
 assert.deepEqual(saved.body,{ok:true,templateId:BUILTIN,favorite:true,finalPick:true},'a final pick is always a favorite');
 const upsert=app.db.writes.find(x=>x.upsert).upsert;
 assert.equal(upsert.user_id,A);assert.equal(upsert.person_id,'charlotte');
});

test('family-member choices are limited to designs that household can see',supported,async()=>{
 const app=endpoint();
 const {body:{token}}=await app.call({action:'create',personId:'charlotte'},organizer(A));
 const ok=async templateId=>(await app.call({action:'choice',token,templateId,favorite:true,finalPick:false})).status;
 assert.equal(await ok(BUILTIN),200,'built-in design');
 assert.equal(await ok('extra:level1-1ab8636c3eeac74812b089ce'),200,'built-in collection design');
 assert.equal(await ok('family:'+IMPORT_A),200,'own household import');
 assert.equal(await ok('family:'+IMPORT_B),400,'another household\'s import');
 assert.equal(await ok('family:'+IMPORT_A.toUpperCase()),400,'non-canonical import ID');
 for(const id of ['0123456789abcdef','extra:not-in-catalog','anything',' ','x'.repeat(161)])assert.equal(await ok(id),400,id.slice(0,20));
 assert.equal(app.db.writes.filter(x=>x.upsert).length,3);
 for(const body of [{favorite:'yes',finalPick:false},{favorite:true},{finalPick:true}])
  assert.equal((await app.call({action:'choice',token,templateId:BUILTIN,...body})).status,400);
});

test('private previews and printables are signed only for the link\'s household',supported,async()=>{
 const app=endpoint();
 const {body:{token}}=await app.call({action:'create',personId:'charlotte'},organizer(A));
 const builtin='Thumbnails/'+'a'.repeat(16)+'.jpg';
 const ownImport=A+'/imports/'+IMPORT_A+'-original.png',otherImport=B+'/imports/'+IMPORT_B+'-original.png';
 const thumbs=await app.call({action:'thumbs',token,paths:[builtin,ownImport,otherImport,'../'+otherImport,B+'/'+builtin]});
 assert.equal(thumbs.status,200);
 assert.deepEqual(Object.keys(thumbs.body.links).sort(),[ownImport,builtin].sort());
 assert.deepEqual(app.db.signed.map(x=>x.bucket+':'+x.path).sort(),['pc-family-imports:'+ownImport,'pc-previews:'+A+'/'+builtin].sort());
 assert.ok(app.db.signed.every(x=>x.seconds<=1200),'short-lived links');
 app.db.signed.length=0;
 assert.equal((await app.call({action:'print',token,importId:IMPORT_B})).status,404,'another household\'s printable');
 assert.equal(app.db.signed.length,0);
 const printed=await app.call({action:'print',token,importId:IMPORT_A});
 assert.equal(printed.status,200);
 assert.deepEqual(app.db.signed,[{bucket:'pc-family-imports',path:ownImport,seconds:120}]);
 assert.equal((await app.call({action:'thumbs',token,paths:new Array(61).fill(builtin)})).status,400,'bounded batch');
});

test('malformed tokens, oversized bodies, other origins and methods are rejected',supported,async()=>{
 const app=endpoint();
 for(const token of [undefined,'','short','A'.repeat(42),'A'.repeat(44),'A'.repeat(42)+'/',{}])
  assert.equal((await app.call({action:'guest',token})).status,401,String(token).slice(0,10));
 assert.equal((await app.call({action:'unknown',token:'A'.repeat(43)})).status,400);
 let handler;
 runInNewContext(javascript,{Deno:{env:{get:n=>n==='SUPABASE_URL'?'https://x.invalid':n==='SUPABASE_SERVICE_ROLE_KEY'?'k':undefined},serve(fn){handler=fn;}},createClient:()=>fakeSupabase(households()).client,Response,Request,URL,TextEncoder,TextDecoder,Uint8Array,crypto,console:{error(){}},btoa,atob,AbortSignal});
 const send=init=>handler(new Request('https://x.invalid/',init)).then(r=>r.status);
 assert.equal(await send({method:'GET'}),405);
 assert.equal(await send({method:'POST',headers:{origin:'https://evil.example'},body:'{}'}),403);
 assert.equal(await send({method:'POST',body:JSON.stringify({action:'guest',pad:'x'.repeat(13000)})}),413);
 assert.equal(await send({method:'POST',body:'[1]'}),400);
 assert.equal(await send({method:'POST',body:'not json'}),400);
});
