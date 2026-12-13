// Rebuilds vendor/ from the exact versions pinned in package-lock.json.
//   cd scripts/vendor && npm ci && node build.mjs
// The output is committed; tests/vendor.test.mjs checks it against vendor/MANIFEST.json,
// and CI rebuilds it and fails if a single byte differs.
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const out=join(here,'..','..','vendor');
const lock=JSON.parse(readFileSync(join(here,'package-lock.json'),'utf8'));
const version=name=>lock.packages['node_modules/'+name].version;

mkdirSync(join(out,'supabase-js'),{recursive:true});
mkdirSync(join(out,'pdfjs'),{recursive:true});

const supabase=`supabase-js/supabase-js-${version('@supabase/supabase-js')}.js`;
await build({
  stdin:{contents:"export * from '@supabase/supabase-js';",resolveDir:here,loader:'js'},
  bundle:true,format:'esm',platform:'browser',target:'es2020',minify:true,
  legalComments:'eof',charset:'utf8',outfile:join(out,supabase),logLevel:'warning'
});

const pdf=version('pdfjs-dist');
const pdfFiles=[`pdfjs/pdf-${pdf}.min.js`,`pdfjs/pdf.worker-${pdf}.min.js`];
copyFileSync(join(here,'node_modules/pdfjs-dist/build/pdf.min.mjs'),join(out,pdfFiles[0]));
copyFileSync(join(here,'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),join(out,pdfFiles[1]));
copyFileSync(join(here,'node_modules/pdfjs-dist/LICENSE'),join(out,'pdfjs/LICENSE'));
copyFileSync(join(here,'node_modules/@supabase/supabase-js/LICENSE'),join(out,'supabase-js/LICENSE'));

const files={};
for(const file of [supabase,...pdfFiles,'pdfjs/LICENSE','supabase-js/LICENSE'].sort()){
  files[file]='sha256-'+createHash('sha256').update(readFileSync(join(out,file))).digest('base64');
}
const packages=Object.fromEntries(Object.entries(lock.packages)
  .filter(([key,value])=>key.startsWith('node_modules/')&&!key.includes('esbuild'))
  .map(([key,value])=>[key.slice(13),value.version]).sort());
writeFileSync(join(out,'MANIFEST.json'),JSON.stringify({files,packages},null,2)+'\n');
console.log(files);
