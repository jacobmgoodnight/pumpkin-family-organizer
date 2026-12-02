import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findBrowser} from './browser-executable.mjs';
import {allowTestDrivers} from './test-page.mjs';
import {catalogConstant} from '../scripts/catalog-source.mjs';

// Regression checks for moving the catalog data and organizer script out of
// index.html. The fingerprints below were recorded from the original
// single-file page (commit bfa936a) and must not change unless the catalog or
// the search ranking is changed on purpose.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=findBrowser();
const CATALOG_FINGERPRINT='e3b8b3fa01d3adca0abf45b236d949c16790a93cb5764ffefa208074db45afd0';
const SEARCH_FINGERPRINT='b4fcb774728a7732a00746fa44d9487cbd5951da26434796fc9d691f87868dde';
const QUERIES=['vampire','black cat','ghost','mario','skeletn','kitty','level 3','witch hat','dolly parton','spider web','',' Zombie '];
const sha=value=>createHash('sha256').update(value).digest('hex');

test('catalog IDs, template paths and thumbnails are unchanged',()=>{
 const zombie=catalogConstant('zombieCatalog'),extras=catalogConstant('BUILT_IN_EXTRAS');
 const rows=[...zombie.map(x=>['zombie',x.id,x.path,x.thumbnail]),...extras.map(x=>['extra',x.id,x.path,x.thumbnail])];
 assert.equal(sha(JSON.stringify(rows)),CATALOG_FINGERPRINT);
});

test('index.html loads the catalog and organizer as ordered, blocking classic scripts',()=>{
 const html=readFileSync(path.join(root,'index.html'),'utf8');
 const scripts=[...html.matchAll(/<script\b([^>]*)>/g)].map(m=>m[1]);
 const position=name=>scripts.findIndex(attrs=>attrs.includes(`src="${name}`));
 const [core,data,app,sync]=['search-core.js','catalog-data.js','organizer.js','family-sync.js'].map(position);
 assert.ok(core>=0&&core<data&&data<app&&app<sync,'search-core, catalog-data, organizer, then family-sync');
 for(const index of [data,app]){
  assert.doesNotMatch(scripts[index],/\b(?:defer|async|type="module")\b/,'must run synchronously, in order');
  assert.match(scripts[index],/\?v=\d{8}[a-z]"/,'cache-busting version');
 }
 assert.ok(!/<script>/.test(html),'no inline scripts remain (required by the CSP)');
 assert.ok(Buffer.byteLength(html)<100*1024,'index.html stays small; data lives in catalog-data.js');
 const data_=readFileSync(path.join(root,'catalog-data.js'),'utf8');
 const declared=[...data_.matchAll(/^const ([A-Za-z_]+)=/gm)].map(m=>m[1]);
 assert.deepEqual(declared,['VISUAL_CAPTIONS','SEARCH_KEYWORDS','zombieCatalog','TEMPLATE_METADATA','BUILT_IN_EXTRAS']);
 const organizer=readFileSync(path.join(root,'organizer.js'),'utf8');
 for(const name of declared)assert.ok(!new RegExp(`(?:const|let|var) ${name}\\b`).test(organizer),name+' is declared only once');
});

const driver=`<script>
(async()=>{
 const checks=[];const check=(name,ok,detail)=>checks.push({name:name+(ok?'':' '+JSON.stringify(detail??null)),ok:!!ok});
 const $=id=>document.getElementById(id);
 const finish=()=>{const pre=document.createElement('pre');pre.id='organizer-result';pre.textContent=JSON.stringify(checks);document.body.append(pre);};
 try{
  const mode=new URLSearchParams(location.search).get('mode');
  const first=normalizedZombie[0].id;
  if(mode==='search'){
   const out={};
   for(const q of ${JSON.stringify(QUERIES)}){const s=$('search');s.value=q;s.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,400));out[q]=findVisible().map(x=>x.id);}
   const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(out))));
   const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
   check('organizer search results match the original page',hex===${JSON.stringify(SEARCH_FINGERPRINT)},Object.fromEntries(Object.entries(out).map(([k,v])=>[k,v.length])));
  }
  if(mode==='favorite'){
   toggleFavorite(first);
   const saved=JSON.parse(localStorage.getItem('pumpkin-family-v2')||'{}');
   check('favorite is saved for the active person',(saved.favorites?.[saved.active]||[]).includes(first),saved);
  }
  if(mode==='reload'){
   const saved=JSON.parse(localStorage.getItem('pumpkin-family-v2')||'{}');
   check('favorite survives a reload',(saved.favorites?.[saved.active]||[]).includes(first),saved);
   const heart=document.querySelector('.heart[data-choice-id="'+first+'"]');
   check('favorite heart is filled after reload',heart&&heart.textContent.includes('♥'),heart&&heart.textContent);
  }
  if(mode==='layout'){
   check('no horizontal page scroll',document.documentElement.scrollWidth<=innerWidth,{scroll:document.documentElement.scrollWidth,width:innerWidth});
   if(innerWidth<=600)check('search input is at least 16px (no iPhone zoom)',parseFloat(getComputedStyle($('search')).fontSize)>=16,getComputedStyle($('search')).fontSize);
   check('catalog cards rendered',document.querySelectorAll('.card').length>0);
   const print=[...document.styleSheets].flatMap(sheet=>{try{return [...sheet.cssRules]}catch{return []}})
     .filter(rule=>rule instanceof CSSMediaRule&&rule.media.mediaText==='print').map(rule=>rule.cssText).join('\\n');
   check('print styles hide the gallery and keep the family lineup',/#grid[^{]*\\{[^}]*display:\\s*none/.test(print.replace(/\\n/g,' '))&&/\\.overview\\s*\\{[^}]*display:\\s*block/.test(print));
   check('print page margins are defined',/@page/.test(print));
  }
 }catch(error){check('driver error',false,String(error&&error.stack||error));}
 finish();
})();
</script>`;

function server(){
 return createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  // No cloud configuration: the organizer runs locally and never contacts Supabase.
  if(pathname==='/cloud-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.PUMPKIN_CLOUD_CONFIG=null;');return;}
  if(pathname.includes('..')){res.writeHead(400);res.end();return;}
  try{
   let data=readFileSync(path.join(root,pathname.slice(1)));
   if(pathname==='/index.html')data=Buffer.from(allowTestDrivers(data.toString()).replace('</body>',driver+'</body>'));
   res.writeHead(200,{'Content-Type':pathname.endsWith('.js')?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.svg')?'image/svg+xml':'text/html'});
   res.end(data);
  }catch{res.writeHead(404);res.end();}
 });
}

async function listen(){const app=server();await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));return app;}
async function run(mode,{width=1280,height=900,profile,app:shared}={}){
 const app=shared||await listen();
 const own=!profile;profile??=mkdtempSync(path.join(tmpdir(),'pumpkin-organizer-'));
 try{
  const url=`http://127.0.0.1:${app.address().port}/index.html?mode=${mode}`;
  const args=['--headless','--disable-gpu','--disable-extensions','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--no-sandbox','--hide-scrollbars',`--window-size=${width},${height}`,'--virtual-time-budget=10000',`--user-data-dir=${profile}`,'--dump-dom',url];
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(browser,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});let stdout='',stderr='';
   const timer=setTimeout(()=>{child.kill();reject(new Error('Browser did not exit within 60 seconds'));},60000);
   child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);child.on('error',error=>{clearTimeout(timer);reject(error);});
   child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
  });
  assert.equal(result.code,0,result.stderr);
  const match=result.stdout.match(/<pre id="organizer-result">([^<]+)<\/pre>/);
  assert.ok(match,'Organizer driver did not finish: '+result.stderr.slice(-2000));
  const checks=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.ok(checks.length>0,'driver ran checks');
  assert.deepEqual(checks.filter(c=>!c.ok),[]);
 }finally{if(!shared)app.close();if(own)try{rmSync(profile,{recursive:true,force:true});}catch{}}
}

const skip={skip:!browser&&'No Chromium-compatible browser found',timeout:120000};
test('organizer search ranking is unchanged by the module split',skip,()=>run('search'));
test('organizer favorites persist across a reload',skip,async()=>{
 // Same origin and browser profile for both runs, so localStorage carries over.
 const profile=mkdtempSync(path.join(tmpdir(),'pumpkin-organizer-')),app=await listen();
 try{await run('favorite',{profile,app});await run('reload',{profile,app});}
 finally{app.close();try{rmSync(profile,{recursive:true,force:true});}catch{}}
});
for(const [width,height] of [[320,640],[375,812],[390,844],[430,932],[768,1024],[1280,900]]){
 test(`organizer layout and print styles at ${width}px`,skip,()=>run('layout',{width,height}));
}
