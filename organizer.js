// Organizer application script for index.html (formerly inline).
// Loaded as a blocking classic script after catalog-data.js; do not add defer/async.
'use strict';
// Original catalog entries are preserved; added patterns use new stable identifiers.
const APP_KEY='pumpkin-family-v2', LEGACY_KEY='pumpkin-favorites-v1', EXTRA_KEY='pumpkin-extra-catalog-v1';
const DEFAULT_PEOPLE=[{id:'jacob',name:'Jacob'},{id:'shelby',name:'Shelby'},{id:'charlotte',name:'Charlotte'},{id:'violet',name:'Violet'}];
const $=id=>document.getElementById(id);
const defaultApp=()=>({version:3,people:DEFAULT_PEOPLE.map(x=>({...x})),active:'jacob',favorites:{},picks:{}});
function safeRead(key){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}}
let persistent=true;
function persist(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{persistent=false;$('storage-note').hidden=false;return false}}
function isObj(x){return x&&typeof x==='object'&&!Array.isArray(x)}
function cleanIDs(obj){const result={};if(!isObj(obj))return result;for(const [k,v] of Object.entries(obj))if(Array.isArray(v))result[k]=[...new Set(v.filter(x=>typeof x==='string'))];return result}
function normalizeApp(value){
 const state=defaultApp();if(!isObj(value))return state;
 state.favorites=cleanIDs(value.favorites);state.picks=cleanIDs(value.picks);
 const input=Array.isArray(value.people)?value.people:[];
 const people=input.filter(x=>isObj(x)&&typeof x.id==='string'&&typeof x.name==='string'&&x.id.trim()&&x.name.trim())
  .map(x=>({id:x.id.slice(0,70),name:x.name.trim().slice(0,32)}))
  .filter((x,i,all)=>all.findIndex(y=>y.id===x.id)===i);
 // Family is no longer a forced profile. Keep an older shared profile only when it has saved work.
 state.people=people.filter(x=>x.id!=='family'||Number(value.version)>=3||(state.favorites.family||[]).length||(state.picks.family||[]).length);
 if(!state.people.length)state.people=DEFAULT_PEOPLE.map(x=>({...x}));
 // On upgrading from v2, stop defaulting to Family, even if its old favorites are retained.
 const oldFamilyDefault=(Number(value.version)||0)<3&&value.active==='family';
 state.active=!oldFamilyDefault&&state.people.some(x=>x.id===value.active)?value.active:
  (state.people.find(x=>x.id!=='family')||state.people[0]).id;
 return state;
}
let app=normalizeApp(safeRead(APP_KEY));
// One-time, non-destructive migration: old shared stars are retained in an optional Family profile.
if(!safeRead(APP_KEY)){
 const legacy=safeRead(LEGACY_KEY);
 if(Array.isArray(legacy)&&legacy.length){app.favorites.family=[...new Set(legacy.filter(x=>typeof x==='string'))];if(app.favorites.family.length)app.people.push({id:'family',name:'Family'});}
 persist(APP_KEY,app);
}else if(safeRead(APP_KEY).version!==3){persist(APP_KEY,app);}
const normalizedZombie=zombieCatalog.map(x=>({...x,source:'zombie',theme:(TEMPLATE_METADATA[x.id]||[])[0]||'Other / Unsorted',difficulty:(TEMPLATE_METADATA[x.id]||[])[1]||'',keywords:SEARCH_KEYWORDS[x.id]||[]}));
let extras=[]; let cloudExtras=[]; let view='all',visible=96,queryTimer=null;
const compareSelection=new Set();
function validRelativePath(x){return typeof x==='string'&&x.length<600&&!/^(?:\/|\\|[a-z][a-z\d+.-]*:)/i.test(x)&&!x.split(/[\\/]/).some(p=>p==='..')&&!!x.trim()}
function normalizeExtras(value){const rows=Array.isArray(value)?value:(isObj(value)&&Array.isArray(value.templates)?value.templates:[]);const existing=new Set();const output=[];for(const x of rows){if(!isObj(x)||typeof x.name!=='string'||!x.name.trim()||!validRelativePath(x.path)||!validRelativePath(x.thumbnail))continue;const candidate=(typeof x.id==='string'&&x.id.trim()?x.id.trim():x.path);const id=candidate.startsWith('extra:')?candidate:'extra:'+candidate;if(existing.has(id))continue;existing.add(id);output.push({id,name:x.name.slice(0,240),category:typeof x.category==='string'&&x.category.trim()?x.category:'Uncategorized',tags:Array.isArray(x.tags)?x.tags.filter(y=>typeof y==='string').slice(0,25):[],path:x.path,thumbnail:x.thumbnail,pages:Number.isInteger(x.pages)?x.pages:1,source:'extra',keywords:[...(SEARCH_KEYWORDS[id]||[]),...(Array.isArray(x.keywords)?x.keywords.filter(k=>typeof k==='string').slice(0,30):[])],theme:(TEMPLATE_METADATA[id]||[])[0]||'Other / Unsorted',difficulty:(TEMPLATE_METADATA[id]||[])[1]||(/^Level [1-5]$/.test(x.category)?x.category:'')})}return output}
const builtInIds=new Set(BUILT_IN_EXTRAS.map(x=>'extra:'+x.id));
extras=normalizeExtras([...BUILT_IN_EXTRAS,...normalizeExtras(safeRead(EXTRA_KEY))]);
function allData(){return normalizedZombie.concat(extras,cloudExtras)}
function namesMap(arr){return new Map(arr.map(x=>[x.id,x.name]))}
function otherPickers(id){return app.people.filter(p=>p.id!==app.active&&(app.picks[p.id]||[]).includes(id)).map(p=>p.name)}
function otherPicksLabel(id){const names=otherPickers(id);return names.length?'🎃 '+names.join(' + ')+(names.length===1?' picked this':' picked this'):''}
let shuffleRanks=new Map();
function reshuffle(){shuffleRanks=new Map(allData().map(x=>[x.id,Math.random()]));}
function sortVisible(items,scores){
  const mode=$('sort').value;
  // Curated-quality preference: Zombie Pumpkins wins near-ties in smart search,
  // but a clearly more relevant Additional Template (especially exact names) still ranks higher.
  if(mode==='best'&&scores&&normalizeSearch($('search').value))return items.sort((a,b)=>{
    const diff=(scores.get(b.id)||0)-(scores.get(a.id)||0);
    if(Math.abs(diff)>=1)return diff;
    const curated=(b.source==='zombie'?1:0)-(a.source==='zombie'?1:0);
    return curated||diff||a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'});
  });
 if(mode==='za')return items.sort((a,b)=>b.name.localeCompare(a.name,undefined,{numeric:true,sensitivity:'base'}));
 if(mode==='shuffle'){if(shuffleRanks.size!==allData().length)reshuffle();return items.sort((a,b)=>(shuffleRanks.get(a.id)||0)-(shuffleRanks.get(b.id)||0));}
 if(mode==='recent'){
  const ids=app.favorites[app.active]||[],ranks=new Map(ids.map((id,i)=>[id,i]));
  return items.sort((a,b)=>(ranks.get(b.id)??-1)-(ranks.get(a.id)??-1)||a.name.localeCompare(b.name));
 }
 return items.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
}
function surpriseMe(){const matches=findVisible();if(!matches.length){alert('No designs match your current filters. Try clearing a filter first.');return;}const x=matches[Math.floor(Math.random()*matches.length)];openPreview(x.id);}

function currentPerson(){return app.people.find(x=>x.id===app.active)||app.people[0]}
function selectedSet(map,person=app.active){return new Set(map[person]||[])}
function countFor(person,kind){return (app[kind][person]||[]).length}
function saveApp(){persist(APP_KEY,app);window.dispatchEvent(new CustomEvent('pumpkin:statechange'));}
function updateMember(member){choiceUndo=null;app.active=member;compareSelection.clear();if($('compare-dialog').open)$('compare-dialog').close();if($('preview-dialog').open)$('preview-dialog').close();saveApp();visible=96;renderAll()}
function createElement(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el}
function importExtraCatalog(file){
 if(!file)return;
 file.text().then(body=>{
  const parsed=JSON.parse(body),incoming=normalizeExtras(parsed);
  if(!incoming.length)throw new Error('No valid template records were found.');
  const existing=new Set(extras.map(x=>x.id));
  const fresh=incoming.filter(x=>!existing.has(x.id));
  if(!fresh.length){alert('All designs in that catalog are already indexed.');return;}
  if(!confirm('Add '+fresh.length+' new templates to the existing '+extras.length+' additional designs? Your current catalog and family favorites will remain unchanged.'))return;
  extras=extras.concat(fresh);
  const userEntries=extras.filter(x=>!builtInIds.has(x.id));
  const saved=persist(EXTRA_KEY,userEntries);
  renderFilters();$('source').value='extra';setView('all');
  alert('Added '+fresh.length+' new templates.'+(saved?'':' They are available for this session; browser storage is full, so load the catalog again next time.'));
 }).catch(e=>alert('Could not add templates: '+e.message));
 $('extras-input').value='';
}
function renderProfiles(){const wrapper=$('profiles');wrapper.replaceChildren();for(const p of app.people){const btn=createElement('button','profile');btn.type='button';btn.setAttribute('aria-pressed',String(app.active===p.id));btn.textContent=p.name;const cnt=countFor(p.id,'favorites');if(cnt){const label=createElement('span','number',String(cnt)+' ♥');btn.append(label)}btn.addEventListener('click',()=>updateMember(p.id));wrapper.append(btn)}}
function refillSelect(select,values,defaultLabel){const prev=select.value;select.replaceChildren(new Option(defaultLabel,''));for(const label of [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b)))select.add(new Option(label,label));select.value=[...select.options].some(x=>x.value===prev)?prev:''}
function syncDifficultyFilter(){
 const show=view==='all'&&['extra','family'].includes($('source').value);
 $('difficulty-control').hidden=!show;
 $('difficulty').disabled=!show;
 document.querySelector('.filters').classList.toggle('has-difficulty',show);
 if(!show)$('difficulty').value='';
}
function renderFilters(){
 const source=$('source').value;
 const rows=source==='zombie'?normalizedZombie:source==='extra'?extras:source==='family'?cloudExtras:allData();
 refillSelect($('category'),rows.map(x=>x.theme),'All themes');
 // Source-verified difficulty options only; publisher-specific Zombie Pumpkins ratings are not mixed into this dropdown.
 refillSelect($('difficulty'),(source==='family'?cloudExtras:extras).map(x=>x.difficulty||'Not rated'),'All difficulties');
 syncDifficultyFilter();
 $('zp-total').textContent=normalizedZombie.length.toLocaleString('en-US');  $('extra-total').textContent=extras.length.toLocaleString('en-US');  $('all-total').textContent=(normalizedZombie.length+extras.length+cloudExtras.length).toLocaleString('en-US');
}
function updateHeader(){const person=currentPerson();$('current-title').textContent=person.name+(person.name.endsWith('s')?'\'':'\'s')+' pumpkin picks';$('favcount').textContent='('+countFor(person.id,'favorites')+')';$('pickcount').textContent='('+countFor(person.id,'picks')+')';for(const button of document.querySelectorAll('[data-view]'))button.setAttribute('aria-pressed',String(button.dataset.view===view));}
function normalizeSearch(value){return String(value||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim()}
// Both galleries share subject aliases, scoring and broad-label matching.
const SEARCH_CACHE={clear(){globalThis.PUMPKIN_SEARCH.clearCache();}};
let SEARCH_OVERRIDES=new Map();
function currentSearchVisual(id,item){return SEARCH_OVERRIDES.get(id)||VISUAL_CAPTIONS[id]||(item||allData().find(x=>x.id===id))?.visual||null;}
function getQueryTerms(){const raw=normalizeSearch($('search').value);return {raw};}
function searchScore(x,raw){return raw?globalThis.PUMPKIN_SEARCH.score(x,raw,currentSearchVisual(x.id,x),{ignoreKeywords:SEARCH_OVERRIDES.has(x.id)}):1;}
function findVisible(){const query=getQueryTerms();const source=$('source').value,category=$('category').value,difficulty=(['extra','family'].includes(source)&&view==='all')?$('difficulty').value:'';const fav=selectedSet(app.favorites),picks=selectedSet(app.picks);const scores=new Map();const matches=allData().filter(x=>{
 if((source&&x.source!==source)||(category&&x.theme!==category)||(difficulty&&(difficulty==='Not rated'?!!x.difficulty:x.difficulty!==difficulty))||(view==='favorites'&&!fav.has(x.id))||(view==='picks'&&!picks.has(x.id)))return false;
 const score=searchScore(x,query.raw);if(score<=0)return false;scores.set(x.id,score);return true;
 });return sortVisible(matches,scores)}
function fileHref(path){return /^https:\/\//.test(path)?path:path.split('/').map(encodeURIComponent).join('/')}
function openFamilyOriginal(x){
 if(typeof window.PUMPKIN_OPEN_FAMILY_ORIGINAL==='function')window.PUMPKIN_OPEN_FAMILY_ORIGINAL(x.cloud_id);
 else alert('Connect the parent account to open this family original.');
}
function originalAction(x){
 if(x?.source==='family'&&x.cloud_id&&x.hasOriginal){const b=createElement('button','button small','Open original ↗');b.type='button';b.addEventListener('click',()=>openFamilyOriginal(x));return b;}
 if(!x?.path)return createElement('span','muted','Preview only · No printable original');
 const isCloud=x.path.startsWith('https://');
 const a=createElement('a','pdf',isCloud?'Open printable ↗':window.PUMPKIN_HAS_BUILTIN_ORIGINAL?.(x.id)?'Open / manage original ↗':'Find original ↗');
 if(isCloud){a.href=x.path;a.target='_blank';a.rel='noopener noreferrer';}
 else{a.href='#';a.dataset.originalId=x.id;a.title='Find the original in your local library';}
 return a;
}
function cardFor(x,favorites,picks){const card=createElement('article','card');if(picks.has(x.id))card.classList.add('selected');const imageLink=createElement('button','preview-open');imageLink.type='button';imageLink.title='Enlarge '+x.name;imageLink.setAttribute('aria-label','Enlarge preview: '+x.name);const img=document.createElement('img');img.src=x.thumbnail;img.alt=x.name+' carving preview';img.loading='lazy';img.decoding='async';imageLink.append(img);imageLink.addEventListener('click',()=>openPreview(x.id));
 const heart=createElement('button','heart',favorites.has(x.id)?'♥':'♡');heart.type='button';heart.dataset.choiceId=x.id;heart.title=(favorites.has(x.id)?'Remove from':'Add to')+' '+currentPerson().name+' favorites';heart.setAttribute('aria-label',heart.title+': '+x.name);heart.setAttribute('aria-pressed',String(favorites.has(x.id)));heart.addEventListener('click',()=>toggleFavorite(x.id));
 const preview=createElement('div','preview');preview.append(imageLink,heart);if(picks.has(x.id))preview.append(createElement('span','chosen-chip','🎃 My pumpkin!'));const others=otherPicksLabel(x.id);if(others)preview.append(createElement('span','other-picked-chip',others));
 if(view==='favorites'){
   const marked=compareSelection.has(x.id);
   const compare=createElement('button','compare-toggle',marked?'☑ Selected':'☐ Compare');
   compare.type='button';compare.setAttribute('aria-pressed',String(marked));compare.setAttribute('aria-label',(marked?'Remove from comparison: ':'Add to comparison: ')+x.name);
   compare.addEventListener('click',()=>toggleCompare(x.id));preview.append(compare);
 }const body=createElement('div','card-body');const label=createElement('span','card-label',x.source==='zombie'?'★ Zombie Pumpkins · Curated':x.source==='family'?'♥ Family import':'Additional · '+x.category);const title=createElement('h3','',x.name);const subtitle=createElement('div','card-sub',x.theme+(x.difficulty?' · '+x.difficulty:''));subtitle.title='Original category: '+x.category+(x.tags.length?' · '+x.tags.join(', '):'');
 const actions=createElement('div','card-action');if(view!=='all')actions.append(originalAction(x));
 if(view==='favorites'||view==='picks'){
   const pick=createElement('button','pick',picks.has(x.id)?'🎃 My pumpkin!':'Choose this');pick.type='button';pick.setAttribute('aria-pressed',String(picks.has(x.id)));pick.setAttribute('aria-label',(picks.has(x.id)?'Remove final pick':'Choose as final pick')+': '+x.name);pick.addEventListener('click',()=>togglePick(x.id));actions.append(pick);
 }body.append(title,subtitle,label);if(actions.childElementCount)body.append(actions);else card.classList.add('browse-card');card.append(preview,body);return card}
function updateEmptyCollectionAction(items){
 const button=$('empty-all-collections'),source=$('source').value,category=$('category').value,query=getQueryTerms().raw;
 const fav=selectedSet(app.favorites),picks=selectedSet(app.picks);
 const hasElsewhere=!items.length&&!!source&&!!query&&allData().some(x=>x.source!==source&&(!category||x.theme===category)
  &&(view!=='favorites'||fav.has(x.id))&&(view!=='picks'||picks.has(x.id))&&searchScore(x,query)>0);
 button.hidden=!hasElsewhere;
 button.textContent=$('difficulty').value?'Search all collections (clears difficulty)':'Search all collections';
}
function renderGallery(){const hint=$('search-interpretation'),explanation=globalThis.PUMPKIN_SEARCH.interpretation($('search').value);if(hint.textContent!==explanation)hint.textContent=explanation;hint.hidden=!explanation;const items=findVisible();
 updateEmptyCollectionAction(items);
 const onlineButton=$('search-online');const text=$('search').value.trim();
 onlineButton.hidden=!(text.length>=2&&items.length<=5&&view==='all');
 onlineButton.title='See more printable patterns for '+text+' on Google Images';
const fav=selectedSet(app.favorites),picks=selectedSet(app.picks);$('count').textContent=items.length+' of '+allData().length+' templates shown · '+fav.size+(fav.size===1?' favorite ':' favorites ')+'· '+picks.size+(picks.size===1?' final pick':' final picks');const fragment=document.createDocumentFragment();for(const x of items.slice(0,visible))fragment.append(cardFor(x,fav,picks));$('grid').replaceChildren(fragment);$('grid').classList.toggle('favorites-grid',view==='favorites');$('grid').classList.toggle('picks-grid',view==='picks');$('grid').classList.toggle('picks-one',view==='picks'&&items.length===1);$('grid').classList.toggle('picks-two',view==='picks'&&items.length===2);$('compare-panel').hidden=view!=='favorites';refreshCompareBar();$('loadmore').hidden=items.length<=visible;$('loadmore').textContent='Show more templates ('+Math.min(items.length-visible,96)+' next)';$('empty').hidden=items.length!==0;if(items.length===0)$('empty-text').textContent=$('source').value==='extra'&&!extras.length?'No additional collection has been indexed yet. Your curated Zombie Pumpkins templates are unchanged.':'Try clearing filters or switching collections.';window.dispatchEvent(new CustomEvent('pumpkin:resultschange',{detail:{count:items.length,query:text,view,source:$('source').value}}));}
function refreshCompareBar(){
 const n=compareSelection.size;
 $('compare-count').textContent=n+' of 3 selected';
 $('compare-open').disabled=n<2;
 $('compare-open').textContent=n>=2?'Compare '+n+' designs':'Compare side by side';
 $('compare-clear').disabled=n===0;
}
function toggleCompare(id){
 if(compareSelection.has(id))compareSelection.delete(id);
 else if(compareSelection.size>=3){alert('Compare up to three designs at once. Uncheck one to add another.');return;}
 else compareSelection.add(id);
 renderGallery();
}
function compareItems(){
 const lookup=new Map(allData().map(x=>[x.id,x]));
 const fav=selectedSet(app.favorites);
 return [...compareSelection].filter(id=>fav.has(id)&&lookup.has(id)).map(id=>lookup.get(id));
}
function renderCompare(){
 const items=compareItems(),host=$('compare-grid');host.replaceChildren();
 host.style.setProperty('--compare-columns',String(items.length));
 $('compare-heading').textContent='Compare '+items.length+' favorites for '+currentPerson().name;
 $('compare-subtitle').textContent='Tap any design to enlarge it, or choose your pumpkin below.';
 const picks=selectedSet(app.picks);
 for(const x of items){
   const item=createElement('article','compare-item');
   const link=createElement('button','enlarged-preview compare-zoom');link.type='button';link.title='Enlarge '+x.name;link.setAttribute('aria-label','Enlarge comparison preview: '+x.name);link.addEventListener('click',()=>openPreview(x.id,'compare'));
   const img=document.createElement('img');img.src=x.thumbnail;img.alt=x.name+' enlarged carving preview';img.loading='eager';link.append(img);
   if(picks.has(x.id))item.append(createElement('span','compare-chosen','🎃 My pumpkin!'));
   const info=createElement('div','compare-item-info');const others=otherPicksLabel(x.id);if(others)info.append(createElement('span','other-picked-compare',others));const label=createElement('span','card-label',x.source==='zombie'?'★ ZOMBIE PUMPKINS':'ADDITIONAL COLLECTION');const name=createElement('h3','',x.name);const category=createElement('div','card-sub',x.theme+(x.difficulty?' · '+x.difficulty:''));
   const actions=createElement('div','card-action');const original=originalAction(x);
   const choose=createElement('button','pick',picks.has(x.id)?'🎃 My pumpkin!':'Choose this');choose.type='button';choose.setAttribute('aria-pressed',String(picks.has(x.id)));choose.setAttribute('aria-label',(picks.has(x.id)?'Unchoose ':'Choose ')+x.name+' as final pumpkin');
   choose.addEventListener('click',()=>{togglePick(x.id);renderCompare()});
   actions.append(original,choose);info.append(label,name,category,actions);item.append(link,info);host.append(item);
 }
}
function openCompare(){if(compareItems().length<2)return;renderCompare();$('compare-dialog').showModal();renderChoiceUndo()}
let previewID=null,previewContext='gallery';
function openPreview(id,context='gallery'){
 previewContext=context;previewID=id;renderPreview();if(!$('preview-dialog').open)$('preview-dialog').showModal();renderChoiceUndo();
}
function previewItems(){return previewContext==='compare'?compareItems():findVisible()}
function renderPreview(){
 const current=allData().find(x=>x.id===previewID);if(!current)return;
 const list=previewItems(),idx=list.findIndex(x=>x.id===previewID),favorites=selectedSet(app.favorites),picks=selectedSet(app.picks);
 $('preview-heading').textContent=current.name;
 $('preview-image').src=current.thumbnail;$('preview-image').alt=current.name+' large carving preview';
 $('preview-image-error').hidden=true;
 $('preview-source').textContent=current.source==='zombie'?'★ ZOMBIE PUMPKINS · CURATED':current.source==='family'?'♥ FAMILY LIBRARY · SHARED':'ADDITIONAL COLLECTION';
 $('preview-category').textContent='Theme: '+current.theme;
 const visualDetails=currentSearchVisual(current.id,current);$('preview-visual-caption').hidden=!visualDetails;$('preview-visual-caption').textContent=visualDetails?'Visual description ('+(visualDetails.confidence==='family edited'?'family corrected':visualDetails.confidence+' confidence')+'): '+visualDetails.description:'';
 $('preview-difficulty').hidden=false;
 $('preview-difficulty').textContent=!current.difficulty?'Difficulty: Not rated':
  current.source==='family'?'Family-entered difficulty: '+current.difficulty:
  current.source==='extra'&&/^Level [1-5]$/.test(current.difficulty)?'Collection level: '+current.difficulty:
  'Catalog difficulty: '+current.difficulty+' · source not verified';
 $('preview-tags').textContent='Original category: '+current.category+(current.tags.length?' · '+(current.source==='zombie'?'Original subcollection: ':'Source folder: ')+current.tags.join(' · '):'');
 const keywordList=[...new Set([...(SEARCH_OVERRIDES.has(current.id)?[]:(current.keywords||[])),...((currentSearchVisual(current.id,current)||{}).tags||[])])];$('preview-keywords').hidden=!keywordList.length;$('preview-keywords').textContent=keywordList.length?'Search keywords: '+keywordList.join(' · '):'';
 const otherLabel=otherPicksLabel(current.id);$('preview-others').hidden=!otherLabel;$('preview-others').textContent=otherLabel;
 const favorite=$('preview-favorite');const isFavorite=favorites.has(current.id);
 favorite.textContent=isFavorite?'♥ Saved to favorites':'♡ Save to my favorites';favorite.setAttribute('aria-pressed',String(isFavorite));
 favorite.setAttribute('aria-label',(isFavorite?'Remove from':'Save to')+' '+currentPerson().name+' favorites: '+current.name);
 const familyOriginal=current.source==='family'&&current.cloud_id&&current.hasOriginal;
 $('preview-original').hidden=!current.path&&!familyOriginal;
 if(familyOriginal){
  $('preview-original').href='#';$('preview-original').textContent='Open original ↗';
  delete $('preview-original').dataset.originalId;$('preview-original').removeAttribute('target');
 }else if(current.path){
  const privateLink=current.path.startsWith('https://');
  $('preview-original').href=privateLink?current.path:'#';
  $('preview-original').textContent=privateLink?'Open printable ↗':window.PUMPKIN_HAS_BUILTIN_ORIGINAL?.(current.id)?'Open / manage original ↗':'Find original ↗';
  if(privateLink){delete $('preview-original').dataset.originalId;$('preview-original').target='_blank'}
  else{$('preview-original').dataset.originalId=current.id;$('preview-original').removeAttribute('target')}
 }else delete $('preview-original').dataset.originalId;
 const pick=$('preview-pick');pick.hidden=view==='all';pick.textContent=picks.has(current.id)?'🎃 This is my pumpkin!':'🎃 Choose this pumpkin';pick.setAttribute('aria-pressed',String(picks.has(current.id)));
 pick.classList.toggle('chosen-action',picks.has(current.id));
 $('preview-prev').disabled=idx<=0;$('preview-next').disabled=idx<0||idx>=list.length-1;
 $('preview-position').textContent=idx<0?'No longer in this view':(idx+1)+' of '+list.length+(previewContext==='compare'?' compared':'');
}
$('preview-original').addEventListener('click',e=>{const x=allData().find(item=>item.id===previewID);if(x?.source==='family'&&x.cloud_id&&x.hasOriginal){e.preventDefault();openFamilyOriginal(x)}});
function movePreview(delta){const list=previewItems(),idx=list.findIndex(x=>x.id===previewID);const next=idx+delta;if(next>=0&&next<list.length){previewID=list[next].id;renderPreview()}}
function renderSummary(){
 const host=$('summary-list');host.replaceChildren();
 const catalog=new Map(allData().map(x=>[x.id,x]));let total=0,saved=0,needed=0;
 for(const person of app.people){
  const ids=app.picks[person.id]||[],section=createElement('section','overview-member');
  section.append(createElement('h3','',person.name+' — '+ids.length+' final '+(ids.length===1?'pick':'picks')));
  const row=createElement('div','overview-items');
  if(!ids.length)row.append(createElement('span','muted','No final design chosen yet'));
  for(const id of ids){
   const x=catalog.get(id),entry=createElement('div','overview-item family-print-item');
   if(!x){needed++;entry.textContent='Original needed · This selection is unavailable. Connect the family account or restore the original catalog.';row.append(entry);continue;}
   const img=document.createElement('img');img.src=x.thumbnail;img.alt=x.name+' carving preview';img.loading='lazy';img.className='family-print-preview';
   const info=createElement('div','family-print-info');
   const familySaved=(x.source==='family'&&x.cloud_id&&x.hasOriginal)||!!window.PUMPKIN_HAS_BUILTIN_ORIGINAL?.(x.id);
   if(familySaved)saved++;else needed++;
   const status=familySaved?'Saved original · open to check':'Original needed';
   const help=familySaved?'Open the saved file and check its quality before printing.':x.path?'Find the original on the computer or drive where your library is stored.':'Find or import a printable original.';
   info.append(createElement('strong','',x.name),createElement('span','muted',x.source==='family'?'♥ Family import':x.source==='zombie'?'★ Zombie Pumpkins':'Additional collection'),createElement('span','family-print-status',status),createElement('span','family-print-explainer',help),originalAction(x));
   entry.append(img,info);row.append(entry);
  }
  section.append(row);host.append(section);total+=ids.length;
 }
 const counts=$('print-queue-counts');counts.replaceChildren(createElement('strong','',total+' final '+(total===1?'pick':'picks')),createElement('p','',saved+' saved original'+(saved===1?'':'s')+' to check · '+needed+' original'+(needed===1?'':'s')+' needed'),createElement('p','muted','Open each original and use its print controls. Printing the lineup only prints this list and its previews.'));
 if(!total)host.prepend(createElement('p','muted','No final design selected. Save favorites, compare, and choose a pumpkin.'));
}
function renderAll(){renderChoiceUndo();syncStickySearch();syncDifficultyFilter();$('sort').querySelector('[value=recent]').hidden=view!=='favorites';if(view!=='favorites'&&$('sort').value==='recent')$('sort').value='az';renderProfiles();updateHeader();$('catalog-area').hidden=view==='summary';$('summary').hidden=view!=='summary';if(view==='summary')renderSummary();else renderGallery();updateStickyVisibility()}
function setView(next){if($('preview-dialog').open)$('preview-dialog').close();view=next;compareSelection.clear();if(next==='favorites'||next==='picks'){$('source').value='';$('category').value='';$('difficulty').value='';$('search').value='';}visible=96;renderFilters();renderAll()}
function updateSet(key,id,shouldAdd){const set=selectedSet(app[key]);shouldAdd?set.add(id):set.delete(id);app[key][app.active]=[...set];saveApp();renderAll()}
let choiceUndo=null;
function focusChoiceAfterChange(id){
 if($('preview-dialog').open){$('preview-favorite').focus();return;}
 if($('compare-dialog').open){$('compare-close').focus();return;}
 const heart=[...$('grid').querySelectorAll('.heart')].find(button=>button.dataset.choiceId===id);
 (heart||document.querySelector('[data-view="'+view+'"]')||$('search')).focus();
}
function renderChoiceUndo(){
 const focused=document.activeElement,focusedHost=focused?.closest?.('.choice-undo,.choice-undo-inline'),focusedAction=focusedHost&&focused.dataset.undoAction;
 const previous=choiceUndo;
 if(choiceUndo&&(app.active!==choiceUndo.person||selectedSet(app.favorites,choiceUndo.person).has(choiceUndo.id)||selectedSet(app.picks,choiceUndo.person).has(choiceUndo.id)))choiceUndo=null;
 const target=$('preview-dialog').open?'preview-choice-undo':$('compare-dialog').open?'compare-choice-undo':'choice-undo';
 for(const id of ['choice-undo','preview-choice-undo','compare-choice-undo']){
  const host=$(id);host.replaceChildren();host.hidden=!choiceUndo||id!==target;
  if(host.hidden)continue;
  const message=createElement('span','',choiceUndo.name+' removed from favorites and final picks.');
  const undo=createElement('button','','Undo');undo.type='button';undo.dataset.undoAction='undo';undo.setAttribute('aria-label','Undo removal of '+choiceUndo.name);undo.addEventListener('click',undoFavoriteRemoval);
  const dismiss=createElement('button','','Dismiss');dismiss.type='button';dismiss.dataset.undoAction='dismiss';dismiss.setAttribute('aria-label','Dismiss undo for '+choiceUndo.name);dismiss.addEventListener('click',()=>{const id=choiceUndo?.id;choiceUndo=null;renderChoiceUndo();if(id)focusChoiceAfterChange(id)});
  host.append(message,undo,dismiss);
 }
 if(focusedAction&&choiceUndo)$(target).querySelector('[data-undo-action="'+focusedAction+'"]')?.focus();
 else if(focusedAction&&previous)queueMicrotask(()=>{if(!choiceUndo&&document.activeElement===document.body)focusChoiceAfterChange(previous.id)});
}
function undoFavoriteRemoval(){
 const previous=choiceUndo;choiceUndo=null;
 if(!previous||app.active!==previous.person||selectedSet(app.favorites,previous.person).has(previous.id)||selectedSet(app.picks,previous.person).has(previous.id)){renderChoiceUndo();return;}
 const favorites=selectedSet(app.favorites,previous.person),picks=selectedSet(app.picks,previous.person);
 favorites.add(previous.id);picks.add(previous.id);app.favorites[previous.person]=[...favorites];app.picks[previous.person]=[...picks];
 saveApp();renderAll();if($('preview-dialog').open)renderPreview();if($('compare-dialog').open)renderCompare();focusChoiceAfterChange(previous.id);
}
function toggleFavorite(id){
 const invokedFromChoice=document.activeElement?.matches?.('.heart,#preview-favorite');
 const fav=selectedSet(app.favorites),was=fav.has(id),picks=selectedSet(app.picks),wasPicked=picks.has(id);
 const design=allData().find(x=>x.id===id),name=design?.name||'This design';
 if(was&&wasPicked&&!window.confirm('Remove '+name+' from '+currentPerson().name+' favorites? This will also remove it from their final picks.'))return;
 if(choiceUndo?.id===id&&choiceUndo.person===app.active)choiceUndo=null;
 if(was){fav.delete(id);compareSelection.delete(id);picks.delete(id);app.picks[app.active]=[...picks];if(wasPicked)choiceUndo={id,person:app.active,name};}else fav.add(id);
 app.favorites[app.active]=[...fav];saveApp();renderAll();if($('preview-dialog').open)renderPreview();if($('compare-dialog').open)renderCompare();
 if(invokedFromChoice){if(was&&wasPicked)document.querySelector('#'+($('preview-dialog').open?'preview-choice-undo':$('compare-dialog').open?'compare-choice-undo':'choice-undo')+' [data-undo-action="undo"]')?.focus();else focusChoiceAfterChange(id)}
}
let celebrateTimer=null;
function celebratePick(id){
 const design=allData().find(x=>x.id===id),panel=$('celebrate-dialog');
 $('celebrate-heading').textContent='🎉 '+currentPerson().name+', you found your pumpkin!';
 $('celebrate-design').textContent=design?design.name:'Your final design';
 if(celebrateTimer)clearTimeout(celebrateTimer);
 if(panel.open)panel.close();
 panel.showModal();
 celebrateTimer=setTimeout(()=>{if(panel.open)panel.close();celebrateTimer=null},3100);
}
function togglePick(id){
 if(choiceUndo?.id===id&&choiceUndo.person===app.active)choiceUndo=null;
 const picks=selectedSet(app.picks),isPicked=picks.has(id);
 if(isPicked)picks.delete(id);
 else{picks.add(id);const fav=selectedSet(app.favorites);fav.add(id);app.favorites[app.active]=[...fav]}
 app.picks[app.active]=[...picks];saveApp();renderAll();
 if($('preview-dialog').open)renderPreview();
 if($('compare-dialog').open)renderCompare();
 if(!isPicked)celebratePick(id);
}
function clearFilters(){if(queryTimer)clearTimeout(queryTimer);$('search').value='';$('source').value='';$('category').value='';$('difficulty').value='';visible=96;if(view==='summary')view='all';renderFilters();renderAll()}
function download(name,text,format){const a=document.createElement('a'),blob=new Blob([text],{type:format||'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function readableList(finalOnly=false){const lookup=new Map(allData().map(x=>[x.id,x]));const text=['GOODNIGHT FAMILY · PUMPKIN CARVING SELECTIONS','',new Date().toLocaleDateString(),''];for(const person of app.people){text.push(person.name,'='.repeat(person.name.length));for(const [title,kind] of (finalOnly?[['Final picks','picks']]:[['Final picks','picks'],['Favorites','favorites']])){text.push(title+':');const ids=app[kind][person.id]||[];if(!ids.length)text.push('  (none)');for(const id of ids){const x=lookup.get(id);text.push('  • '+(x?x.name+' | '+x.category+' | '+(x.path||(x.hasOriginal?'Saved in family library':'No printable original')):'Unavailable template: '+id))}text.push('')}text.push('')}return text.join('\n')}
function exportBackup(){const payload={format:'goodnight-pumpkin-family-backup',version:2,exportedAt:new Date().toISOString(),state:app};download('Pumpkin_Family_Backup.json',JSON.stringify(payload,null,2),'application/json')}
function restoreBackup(file){if(!file)return;file.text().then(s=>{const parsed=JSON.parse(s);if(parsed.format!=='goodnight-pumpkin-family-backup'||parsed.version!==2||!isObj(parsed.state))throw new Error('Not a supported family backup');if(!confirm('Restoring while signed in also syncs these profiles and selections to the cloud, possibly changing choices on other devices. Back up current selections first. Pattern files are unchanged. Continue?'))return;choiceUndo=null;app=normalizeApp(parsed.state);saveApp();view='all';visible=96;renderAll();alert('Family backup restored.')}).catch(e=>alert('Could not restore backup: '+e.message));$('backup-input').value=''}
function showPeople(){
 const host=$('people-list');host.replaceChildren();for(const p of app.people){
  const line=createElement('div','dialog-person');line.append(createElement('strong','',p.name));const actions=createElement('div','person-actions');
  const rename=createElement('button','button small quiet','Rename');rename.type='button';rename.addEventListener('click',()=>{const name=prompt('Rename '+p.name+':',p.name);if(name===null)return;const trimmed=name.trim().slice(0,32);if(!trimmed)return alert('Name cannot be blank.');if(app.people.some(x=>x.id!==p.id&&x.name.toLowerCase()===trimmed.toLowerCase()))return alert('That name is already in use.');p.name=trimmed;saveApp();showPeople();renderAll()});
  const remove=createElement('button','button small danger','Remove');remove.type='button';remove.disabled=app.people.length===1;remove.title=remove.disabled?'Keep at least one person':'Remove this profile and its saved designs';remove.addEventListener('click',()=>{if(app.people.length===1)return;if(!confirm('Remove '+p.name+' and their saved favorites/final picks? Back up your preferences first if needed.'))return;app.people=app.people.filter(x=>x.id!==p.id);delete app.favorites[p.id];delete app.picks[p.id];if(app.active===p.id)app.active=app.people[0].id;saveApp();showPeople();renderAll()});
  actions.append(rename,remove);line.append(actions);host.append(line);
 }if(!$('people-dialog').open)$('people-dialog').showModal()
}
$('settings-open').addEventListener('click',()=>{if(!$('settings-dialog').open)$('settings-dialog').showModal()});$('settings-close').addEventListener('click',()=>$('settings-dialog').close());$('settings-dialog').addEventListener('click',e=>{if(e.target===$('settings-dialog'))$('settings-dialog').close()});$('manage').addEventListener('click',showPeople);$('people-close').addEventListener('click',()=>$('people-dialog').close());$('add-person-form').addEventListener('submit',e=>{e.preventDefault();const field=$('new-person'),name=field.value.trim().slice(0,32);if(!name)return;if(app.people.some(x=>x.name.toLowerCase()===name.toLowerCase()))return alert('That name is already in use.');const id='person-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);app.people.push({id,name});app.active=id;field.value='';saveApp();showPeople();renderAll()});
for(const tab of document.querySelectorAll('[data-view]'))tab.addEventListener('click',()=>setView(tab.dataset.view));
$('source').addEventListener('change',()=>{visible=96;$('difficulty').value='';renderFilters();renderGallery()});
$('sort').addEventListener('change',()=>{visible=96;if($('sort').value==='shuffle')reshuffle();renderGallery()});
$('search-online').addEventListener('click',()=>{const text=$('search').value.trim();if(text)window.dispatchEvent(new CustomEvent('pumpkin:searchweb',{detail:{query:text}}));});
$('surprise').addEventListener('click',surpriseMe);$('category').addEventListener('change',()=>{visible=96;renderGallery()});$('difficulty').addEventListener('change',()=>{visible=96;renderGallery()});$('search').addEventListener('input',()=>{if(normalizeSearch($('search').value)){if(['az','best'].includes($('sort').value))$('sort').value='best'}else if($('sort').value==='best'){$('sort').value='az'}},true);
$('search').addEventListener('input',()=>{clearTimeout(queryTimer);queryTimer=setTimeout(()=>{visible=96;renderGallery()},90)});
$('load-extras').addEventListener('click',()=>$('extras-input').click());$('extras-input').addEventListener('change',e=>importExtraCatalog(e.target.files?.[0]));$('clear-filters').addEventListener('click',clearFilters);$('empty-clear').addEventListener('click',clearFilters);$('loadmore').addEventListener('click',()=>{visible+=96;renderGallery()});
$('empty-all-collections').addEventListener('click',()=>{$('source').value='';visible=96;renderFilters();renderAll()});
$('preview-close').addEventListener('click',()=>$('preview-dialog').close());
$('preview-dialog').addEventListener('close',renderChoiceUndo);$('compare-dialog').addEventListener('close',renderChoiceUndo);
window.addEventListener('pumpkin:cloudsignedout',()=>{choiceUndo=null;renderChoiceUndo()});window.addEventListener('pumpkin:cloudownerchange',()=>{choiceUndo=null;renderChoiceUndo()});
$('preview-favorite').addEventListener('click',()=>{if(previewID)toggleFavorite(previewID)});
$('preview-pick').addEventListener('click',()=>{if(previewID)togglePick(previewID)});
$('preview-prev').addEventListener('click',()=>movePreview(-1));$('preview-next').addEventListener('click',()=>movePreview(1));
$('preview-image').addEventListener('error',()=>{$('preview-image-error').hidden=false});
$('preview-dialog').addEventListener('click',e=>{if(e.target===$('preview-dialog'))$('preview-dialog').close()});
document.addEventListener('keydown',e=>{if(!$('preview-dialog').open)return;if(e.target.matches('input,textarea,select'))return;if(e.key==='ArrowLeft'){e.preventDefault();movePreview(-1)}else if(e.key==='ArrowRight'){e.preventDefault();movePreview(1)}});
$('compare-open').addEventListener('click',openCompare);$('compare-clear').addEventListener('click',()=>{compareSelection.clear();renderGallery()});$('compare-close').addEventListener('click',()=>$('compare-dialog').close());
$('export-txt').addEventListener('click',()=>download('Pumpkin_Family_Favorites.txt',readableList()));$('export-json').addEventListener('click',exportBackup);$('import-json').addEventListener('click',()=>$('backup-input').click());$('backup-input').addEventListener('change',e=>restoreBackup(e.target.files?.[0]));$('print-summary').addEventListener('click',()=>window.print());$('download-summary').addEventListener('click',()=>download('Pumpkin_Family_Final_Picks.txt',readableList(true)));

/* Quick search: the full filter panel remains the source of truth. */
function syncStickySearch(){
 const quick=$('sticky-search'),full=$('search');
 if(quick&&full&&quick.value!==full.value)quick.value=full.value;
}
function updateStickyVisibility(){
 const bar=$('sticky-quick-search'),hero=document.getElementById('search-first');
 if(!bar||!hero)return;
 bar.hidden=view==='summary'||hero.getBoundingClientRect().bottom>=0;
}
$('sticky-search').addEventListener('input',()=>{
 const full=$('search');full.value=$('sticky-search').value;
 full.dispatchEvent(new Event('input',{bubbles:true}));
});
$('search').addEventListener('input',syncStickySearch);
$('sticky-filters').addEventListener('click',()=>{
 const filters=document.getElementById('advanced-filters');
 if(filters){filters.open=true;filters.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'});}
});
window.addEventListener('scroll',updateStickyVisibility,{passive:true});
window.addEventListener('resize',updateStickyVisibility);

window.PUMPKIN_FAMILY_BRIDGE = {
 snapshot:()=>JSON.parse(JSON.stringify(app)),
 getPreviewId:()=>$('preview-dialog').open?previewID:null,
 refreshOriginals:()=>{renderAll();if($('preview-dialog').open)renderPreview();},
 getSearchVisual:(id)=>{const visual=currentSearchVisual(id);return visual?JSON.parse(JSON.stringify(visual)):null;},
 setSearchOverrides:(rows)=>{
  const known=new Set(allData().map(x=>x.id));const next=new Map();
  for(const row of Array.isArray(rows)?rows:[]){
   if(!row||!known.has(row.templateId)||typeof row.description!=='string'||!Array.isArray(row.tags)||row.tags.some(x=>typeof x!=='string'))continue;
   next.set(row.templateId,{description:row.description.trim(),tags:row.tags.map(x=>x.trim()).filter(Boolean),source:'Family correction',confidence:'family edited'});
  }
  SEARCH_OVERRIDES=next;SEARCH_CACHE.clear();renderAll();if($('preview-dialog').open)renderPreview();
 },
 applyRemote:(incoming)=>{app=normalizeApp(incoming);persist(APP_KEY,app);renderAll();},
 setCloudImports:(items)=>{cloudExtras=Array.isArray(items)?items.filter(x=>x&&x.source==='family'&&typeof x.id==='string'&&typeof x.name==='string'&&typeof x.thumbnail==='string'):[];SEARCH_CACHE.clear();renderFilters();renderAll();},
 getLocalMatchCount:()=>findVisible().length
};
renderFilters();renderAll();if(!persistent)$('storage-note').hidden=false;$('storage-status').textContent='Favorites and final picks are saved in this browser when local-file storage is available. Keep a JSON backup before moving this file or changing browsers.';
