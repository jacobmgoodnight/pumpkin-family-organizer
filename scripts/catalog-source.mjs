// Reads the built-in catalog constants from catalog-data.js without executing
// it. Shared by the guest export scripts and the test suite so they all parse
// the same source the organizer page loads.
import {readFileSync} from 'node:fs';

export const CATALOG_DATA_URL=new URL('../catalog-data.js',import.meta.url);
export function catalogSource(){return readFileSync(CATALOG_DATA_URL,'utf8');}

// Each constant is a single JSON literal on its own line: `const NAME=<json>;`
export function catalogConstant(name,source=catalogSource()){
 const marker=`\nconst ${name}=`;
 const start=source.indexOf(marker);
 if(start<0)throw Error(`Missing ${name} in catalog-data.js`);
 const begin=start+marker.length;
 const end=source.indexOf('\n',begin);
 const literal=source.slice(begin,end<0?undefined:end).replace(/;\s*$/,'');
 return JSON.parse(literal);
}
