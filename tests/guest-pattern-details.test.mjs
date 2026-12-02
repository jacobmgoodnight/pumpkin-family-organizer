import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalogConstant} from '../scripts/catalog-source.mjs';

test('guest details preserve organizer themes and catalog values',()=>{
 const metadata=catalogConstant('TEMPLATE_METADATA');
 assert.ok(Object.keys(metadata).length>0,'organizer metadata exists');
 const catalog=JSON.parse(readFileSync(new URL('../guest-catalog.json',import.meta.url),'utf8'));
 const actual=JSON.parse(readFileSync(new URL('../guest-pattern-details.json',import.meta.url),'utf8'));
 const expected={};
 for(const item of catalog){
  const theme=metadata[item.id]?.[0];
  const rating=metadata[item.id]?.[1];
  const level=item.source==='extra'&&/^Level [1-5]$/.test(rating)&&rating===item.category?rating:'';
  const catalogRating=item.source==='zombie'&&typeof rating==='string'?rating:'';
  const keptRating=level||catalogRating;
  if(typeof theme==='string'&&theme.trim()||keptRating)expected[item.id]={
   ...(typeof theme==='string'&&theme.trim()?{theme}:{}),...(keptRating?{difficulty:keptRating}:{})};
 }
 assert.deepEqual(actual,expected);
 assert.ok(Object.keys(actual).length>0,'verified ratings are available');
});
