import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// The browser libraries are served from this site (vendor/), never from a CDN.
// These checks keep it that way: the committed files must match the hashes in
// vendor/MANIFEST.json (CI also rebuilds them from scripts/vendor and diffs),
// no page or script may load code from another origin, and both pages'
// Content-Security-Policy must allow scripts and workers from this site only.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=file=>readFileSync(path.join(root,file));
const manifest=JSON.parse(read('vendor/MANIFEST.json'));
const sha=data=>'sha256-'+createHash('sha256').update(data).digest('base64');

test('vendored files match vendor/MANIFEST.json and nothing else is in vendor/',()=>{
 const onDisk=[];
 for(const dir of readdirSync(path.join(root,'vendor'),{withFileTypes:true}))
  if(dir.isDirectory())for(const f of readdirSync(path.join(root,'vendor',dir.name)))onDisk.push(dir.name+'/'+f);
 assert.deepEqual(onDisk.sort(),Object.keys(manifest.files).sort());
 for(const [file,hash] of Object.entries(manifest.files))assert.equal(sha(read('vendor/'+file)),hash,file);
});

test('manifest versions match the pinned build lockfile and the URLs the app loads',()=>{
 const lock=JSON.parse(read('scripts/vendor/package-lock.json'));
 const pkg=JSON.parse(read('scripts/vendor/package.json'));
 for(const [name,version] of Object.entries(pkg.devDependencies))
  assert.equal(lock.packages['node_modules/'+name].version,version,name+' is pinned exactly');
 for(const [name,version] of Object.entries(manifest.packages))
  assert.equal(lock.packages['node_modules/'+name].version,version,name);
 const supabase=manifest.packages['@supabase/supabase-js'],pdf=manifest.packages['pdfjs-dist'];
 assert.match(read('family-sync.js').toString(),new RegExp(`import\\('\\./vendor/supabase-js/supabase-js-${supabase.replaceAll('.','\\.')}\\.js'\\)`));
 const preview=read('pdf-preview.js').toString();
 assert.ok(preview.includes(`"./vendor/pdfjs/pdf-${pdf}.min.js"`));
 assert.ok(preview.includes(`"./vendor/pdfjs/pdf.worker-${pdf}.min.js"`),'worker is the same pinned version');
});

test('the vendored supabase-js bundle is self-contained',()=>{
 const bundle=read(`vendor/supabase-js/supabase-js-${manifest.packages['@supabase/supabase-js']}.js`).toString();
 assert.doesNotMatch(bundle,/\bimport\s*\(|\bimport\s*["'{*]|\brequire\(/,'no further module loads');
 assert.match(bundle,/export\{[^}]*\bcreateClient\b/);
});

test('no page or app script loads code from another origin',()=>{
 const files=readdirSync(root).filter(f=>/\.(html|js|mjs)$/.test(f));
 assert.ok(files.includes('index.html')&&files.includes('family-sync.js'));
 for(const file of files){
  const text=read(file).toString();
  assert.doesNotMatch(text,/<script[^>]+src=["']?(https?:)?\/\//i,file+': external <script src>');
  assert.doesNotMatch(text,/\bimport\s*\(\s*["'`](https?:)?\/\//,file+': external dynamic import');
  assert.doesNotMatch(text,/\bimport[^'"\n]*from\s*["'](https?:)?\/\//,file+': external static import');
  assert.doesNotMatch(text,/cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|esm\.sh/,file+': CDN reference');
 }
});

test('both pages allow scripts and workers from this site only',()=>{
 for(const page of ['index.html','guest.html']){
  const csp=read(page).toString().match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(csp,page);
  const directives=Object.fromEntries(csp.split(';').map(d=>d.trim().split(/\s+/)).map(([k,...v])=>[k,v]));
  assert.deepEqual(directives['script-src'],["'self'"],page+' script-src');
  assert.deepEqual(directives['object-src'],["'none'"]);
  assert.deepEqual(directives['base-uri'],["'self'"]);
  if(page==='index.html')assert.deepEqual(directives['worker-src'],["'self'",'blob:'],'PDF.js worker (wrapped in a blob:) from this site');
 }
});
