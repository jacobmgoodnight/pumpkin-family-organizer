import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findBrowser} from './browser-executable.mjs';

// Loads index.html and guest.html with their real, unmodified
// Content-Security-Policy and checks that the pages start without a single
// violation while an injected inline script is still refused. The probe is
// served from the page's own origin, which the policy allows. Supabase is
// pointed at this local server, so nothing here contacts the real project.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=findBrowser();
const probe=`
window.__cspViolations=[];
document.addEventListener('securitypolicyviolation',event=>{
 window.__cspViolations.push({directive:event.effectiveDirective,blocked:String(event.blockedURI||'inline')});
});
setTimeout(()=>{
 const out=document.createElement('pre');out.id='csp-result';
 out.textContent=JSON.stringify({violations:window.__cspViolations,inlineRan:!!window.__inlineRan,
  catalog:typeof zombieCatalog!=='undefined'&&typeof BUILT_IN_EXTRAS!=='undefined'?zombieCatalog.length+BUILT_IN_EXTRAS.length:null,
  cards:document.querySelectorAll('.card').length});
 document.body.append(out);
},2500);`;

function server(){
 return createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(pathname==='/__csp-probe.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(probe);return;}
  if(pathname==='/cloud-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});
   res.end("window.PUMPKIN_CLOUD_CONFIG={url:location.origin,publishableKey:'test',bucket:'pc-previews'};");return;}
  if(pathname.includes('..')){res.writeHead(400);res.end();return;}
  try{
   let data=readFileSync(path.join(root,pathname==='/'?'index.html':pathname.slice(1)));
   if(pathname==='/index.html'||pathname==='/guest.html'){
    const html=data.toString();
    const csp=html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)?.[0];
    assert.ok(csp,'page declares a CSP');
    data=Buffer.from(html.replace(csp,csp+'<script src="/__csp-probe.js"></script><script>window.__inlineRan=true</script>'));
   }
   const type=pathname.endsWith('.js')?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.json')?'application/json':pathname.endsWith('.svg')?'image/svg+xml':'text/html';
   res.writeHead(200,{'Content-Type':type});res.end(data);
  }catch{res.writeHead(404);res.end();}
 });
}

async function load(page){
 const app=server();
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const profile=mkdtempSync(path.join(tmpdir(),'pumpkin-csp-'));
 try{
  const url=`http://127.0.0.1:${app.address().port}/${page}`;
  const args=['--headless','--disable-gpu','--disable-extensions','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--no-sandbox','--window-size=375,812','--virtual-time-budget=5000',`--user-data-dir=${profile}`,'--dump-dom',url];
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(browser,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});let stdout='',stderr='';
   const timer=setTimeout(()=>{child.kill();reject(new Error('Browser did not exit within 60 seconds'));},60000);
   child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);child.on('error',error=>{clearTimeout(timer);reject(error);});
   child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
  });
  assert.equal(result.code,0,result.stderr);
  const match=result.stdout.match(/<pre id="csp-result">([^<]+)<\/pre>/);
  assert.ok(match,'CSP probe did not report: '+result.stderr.slice(-2000));
  return JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
 }finally{app.close();try{rmSync(profile,{recursive:true,force:true});}catch{}}
}

const skip={skip:!browser&&'No Chromium-compatible browser found',timeout:90000};
test('organizer page starts under its CSP with the full catalog and refuses inline script',skip,async()=>{
 const result=await load('index.html');
 assert.deepEqual(result.violations.filter(v=>v.blocked!=='inline'),[],'no external resource is blocked');
 assert.equal(result.inlineRan,false,'inline script is refused');
 assert.ok(result.violations.some(v=>v.directive==='script-src-elem'&&v.blocked==='inline'),'inline refusal is reported');
 assert.equal(result.catalog,2053,'catalog-data.js loaded before organizer.js');
 assert.ok(result.cards>0,'organizer rendered catalog cards');
});
test('private gallery page starts under its CSP and refuses inline script',skip,async()=>{
 const result=await load('guest.html');
 assert.deepEqual(result.violations.filter(v=>v.blocked!=='inline'),[]);
 assert.equal(result.inlineRan,false);
});
