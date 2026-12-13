import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findBrowser} from './browser-executable.mjs';

// Runs the self-hosted supabase-js and PDF.js copies in a real browser, inside
// index.html with its unmodified Content-Security-Policy (script-src 'self'):
// the Supabase client must start and send its requests to the configured
// project URL, and a PDF must render to a first-page thumbnail through the
// PDF.js worker. Both pass only if no CDN is needed. The "project" here is
// this local test server, so nothing contacts the real Supabase project.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=findBrowser();

function tinyPdf(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 4 0 R >>'];
 const stream='1 0.5 0 rg 20 20 160 260 re f';
 objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
 let body='%PDF-1.4\n';const offsets=[];
 objects.forEach((object,i)=>{offsets.push(body.length);body+=`${i+1} 0 obj\n${object}\nendobj\n`;});
 const xref=body.length;
 body+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('');
 return body+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

const probe=`
const result={violations:[]};
document.addEventListener('securitypolicyviolation',e=>result.violations.push({directive:e.effectiveDirective,blocked:String(e.blockedURI||'inline')}));
// Headless Chrome's virtual clock does not wait for the PDF worker, but it
// does wait for network loads, so keep one slow request open until finished.
let finished=false;(async()=>{while(!finished)await fetch('/__wait').catch(()=>{});})();
const done=()=>{finished=true;const out=document.createElement('pre');out.id='vendor-result';out.textContent=JSON.stringify(result);document.body.append(out);};
(async()=>{
 try{
  const lib=await import('./vendor/supabase-js/supabase-js-2.57.0.js');
  const client=lib.createClient(location.origin,'test-publishable-key',{auth:{persistSession:false,autoRefreshToken:false}});
  result.session=(await client.auth.getSession()).data.session;
  const rows=await client.from('pc_people').select('id').eq('user_id','owner-1');
  result.rows=rows.data;result.rowError=rows.error&&rows.error.message;
  result.channel=typeof client.channel('probe').on==='function';
 }catch(e){result.supabaseError=String(e&&e.stack||e);}
 try{
  const bytes=await (await fetch('/__fixture.pdf')).arrayBuffer();
  const {makePdfThumbnail}=await import('./pdf-preview.js');
  const png=await makePdfThumbnail(new File([bytes],'fixture.pdf',{type:'application/pdf'}));
  const head=new Uint8Array(await png.slice(0,8).arrayBuffer());
  const bitmap=await createImageBitmap(png);
  result.thumbnail={type:png.type,size:png.size,png:head[1]===0x50&&head[2]===0x4e&&head[3]===0x47,width:bitmap.width,height:bitmap.height};
 }catch(e){result.pdfError=String(e&&e.stack||e);}
 done();
})();`;

async function run(){
 const requests=[];
 const app=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),pathname=decodeURIComponent(url.pathname);
  requests.push({path:pathname,query:url.search,apikey:req.headers.apikey||null});
  if(pathname==='/__vendor-probe.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(probe);return;}
  if(pathname==='/__wait'){setTimeout(()=>{res.writeHead(204);res.end();},100);return;}
  if(pathname==='/__fixture.pdf'){res.writeHead(200,{'Content-Type':'application/pdf'});res.end(tinyPdf());return;}
  if(pathname.startsWith('/rest/v1/')){res.writeHead(200,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*'});res.end('[{"id":"p1"}]');return;}
  if(pathname.startsWith('/auth/')||pathname.startsWith('/realtime/')){res.writeHead(404);res.end();return;}
  if(pathname==='/cloud-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.PUMPKIN_CLOUD_CONFIG=null;');return;}
  if(pathname.includes('..')){res.writeHead(400);res.end();return;}
  try{
   let data=readFileSync(path.join(root,pathname==='/'?'index.html':pathname.slice(1)));
   if(pathname==='/index.html'){
    const html=data.toString(),csp=html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0];
    data=Buffer.from(html.replace(csp,csp+'<script type="module" src="/__vendor-probe.js"></script>'));
   }
   const type=/\.m?js$/.test(pathname)?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.json')?'application/json':pathname.endsWith('.svg')?'image/svg+xml':'text/html';
   res.writeHead(200,{'Content-Type':type});res.end(data);
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const profile=mkdtempSync(path.join(tmpdir(),'pumpkin-vendor-'));
 try{
  const args=['--headless','--disable-gpu','--disable-extensions','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--no-sandbox','--window-size=375,812','--virtual-time-budget=15000',`--user-data-dir=${profile}`,'--dump-dom',`http://127.0.0.1:${app.address().port}/index.html`];
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(browser,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});let stdout='',stderr='';
   const timer=setTimeout(()=>{child.kill();reject(new Error('Browser did not exit within 60 seconds'));},60000);
   child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);child.on('error',error=>{clearTimeout(timer);reject(error);});
   child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
  });
  assert.equal(result.code,0,result.stderr);
  const match=result.stdout.match(/<pre id="vendor-result">([^<]+)<\/pre>/);
  assert.ok(match,'probe did not report: '+result.stderr.slice(-2000));
  return {result:JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>')),requests};
 }finally{app.close();try{rmSync(profile,{recursive:true,force:true});}catch{}}
}

test('self-hosted supabase-js and PDF.js work under the page CSP with no CDN',{skip:!browser&&'No Chromium-compatible browser found',timeout:90000},async()=>{
 const {result,requests}=await run();
 assert.equal(result.supabaseError,undefined);
 assert.equal(result.pdfError,undefined);
 assert.deepEqual(result.violations,[],'nothing is blocked by script-src/worker-src');
 assert.equal(result.session,null);
 assert.deepEqual(result.rows,[{id:'p1'}]);
 assert.equal(result.channel,true);
 const rest=requests.find(r=>r.path==='/rest/v1/pc_people');
 assert.ok(rest,'query was sent to the configured project URL');
 assert.equal(rest.query,'?select=id&user_id=eq.owner-1');
 assert.equal(rest.apikey,'test-publishable-key');
 assert.ok(requests.some(r=>r.path==='/vendor/pdfjs/pdf-4.10.38.min.js'));
 assert.ok(requests.some(r=>r.path==='/vendor/pdfjs/pdf.worker-4.10.38.min.js'),'worker came from this site');
 assert.equal(result.thumbnail.type,'image/png');
 assert.equal(result.thumbnail.png,true);
 assert.ok(result.thumbnail.size>100);
 assert.equal(result.thumbnail.width/result.thumbnail.height,2/3,'first page rendered at its aspect ratio');
});
