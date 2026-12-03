// Keep the private gallery's search metadata in sync with the organizer.
// Run after changing VISUAL_CAPTIONS or SEARCH_KEYWORDS in catalog-data.js.
import {writeFileSync} from 'node:fs';
import {catalogConstant} from './catalog-source.mjs';
const visuals=catalogConstant('VISUAL_CAPTIONS'),keywords=catalogConstant('SEARCH_KEYWORDS');
const metadata={};
for(const id of new Set([...Object.keys(visuals),...Object.keys(keywords)])){
 const visual=visuals[id];
 metadata[id]={...(visual?{visual:{description:visual.description,tags:visual.tags}}:{}),
   ...(keywords[id]?.length?{keywords:keywords[id]}:{})};
}
writeFileSync(new URL('../guest-search-metadata.json',import.meta.url),JSON.stringify(metadata)+'\n');
console.log(`Exported search metadata for ${Object.keys(metadata).length} designs`);

