import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

let slots=[],cursor=0,dirty=true,effects=[],tree,role='site_research_scientist',confirmAnswer=true;
const requests=[],optionsRequests=[],downloads=[],posts=[],confirmations=[],created=[],revoked=[];
const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
const oldDocument=globalThis.document,oldElement=globalThis.HTMLElement;
const listeners=new Map();let focusables=[];
class FakeElement {isConnected=true;focus(){document.activeElement=this;}querySelectorAll(){return focusables;}}
class FakeCanvas extends FakeElement {
  scrollLeft=100;scrollTop=80;clientWidth=300;clientHeight=200;scrollWidth=600;scrollHeight=400;captured=new Set();released=[];
  getBoundingClientRect(){return{left:0,top:0};}setPointerCapture(id){this.captured.add(id);}hasPointerCapture(id){return this.captured.has(id);}releasePointerCapture(id){this.captured.delete(id);this.released.push(id);}
}
globalThis.HTMLElement=FakeElement;
const initialFocus=new FakeElement();
globalThis.document={activeElement:initialFocus,body:{style:{overflow:'auto'}},addEventListener:(name,listener)=>listeners.set(name,listener),removeEventListener:(name,listener)=>{if(listeners.get(name)===listener)listeners.delete(name);}};
URL.createObjectURL=()=>{const url=`blob:uf-${created.length}`;created.push(url);return url;};
URL.revokeObjectURL=url=>revoked.push(url);
globalThis.window={confirm:message=>{confirmations.push(message);return confirmAnswer;}};
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((value,index)=>Object.is(value,b[index]));
globalThis.ufHarness={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{const next=typeof value==='function'?value(slots[i]):value;if(!Object.is(next,slots[i])){slots[i]=next;dirty=true;}}];},
  useRef(initial){const i=cursor++;return slots[i]??(slots[i]={current:initial});},
  useEffect(callback,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=callback();});}},
  useAuth:()=>({user:{user_id:'scientist',site_id:2,role}}),
  api:{get:path=>new Promise((resolve,reject)=>(path==='/uf-manager/options'?optionsRequests:requests).push({path,resolve,reject})),download:path=>new Promise((resolve,reject)=>downloads.push({path,resolve,reject})),post:(path,body)=>new Promise((resolve,reject)=>posts.push({path,body,resolve,reject}))},
};
const compiled=await build({entryPoints:['apps/admin/src/pages/UfManagerPage.tsx'],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',plugins:[{name:'uf-harness',setup(builder){
  builder.onResolve({filter:/^(react|react\/jsx-runtime|react-router-dom)$|\/lib\/(api|auth-context)$|\.module\.css$/},args=>({path:args.path,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='react'?'export const {useState,useRef,useEffect}=globalThis.ufHarness;':args.path==='react/jsx-runtime'?'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;export const Fragment="fragment";':args.path==='react-router-dom'?'export const Navigate="navigate";':args.path.endsWith('/api')?'export const api=globalThis.ufHarness.api;':args.path.endsWith('/auth-context')?'export const useAuth=globalThis.ufHarness.useAuth;':'export default new Proxy({}, {get:(_,key)=>String(key)});'}));
}}]});
const mod={exports:{}};new Function('module','exports',compiled.outputFiles[0].text)(mod,mod.exports);
function resolve(node){if(Array.isArray(node))return node.map(resolve);if(!node||typeof node!=='object')return node;if(typeof node.type==='function')return resolve(node.type(node.props));const element=new FakeElement();if(node.props.ref)node.props.ref.current=element;if(node.type==='button'&&!node.props.disabled||node.props.tabIndex===0)focusables.push(element);return{...node,props:{...node.props,children:resolve(node.props.children)}};}
async function settle(){for(let pass=0;pass<30;pass++){if(dirty){dirty=false;cursor=0;focusables=[];tree=resolve(mod.exports.default());effects.splice(0).forEach(fn=>fn());}await new Promise(done=>setImmediate(done));if(!dirty&&!effects.length)return;}assert.fail('UF manager did not settle');}
const nodes=(node=tree)=>Array.isArray(node)?node.flatMap(item=>nodes(item??null)):node&&typeof node==='object'?[node,...nodes(node.props?.children??null)]:[];
const text=(node=tree)=>Array.isArray(node)?node.map(item=>text(item??null)).join(''):node&&typeof node==='object'?text(node.props?.children??null):node==null||typeof node==='boolean'?'':String(node);
const button=label=>{const found=nodes().find(node=>node.type==='button'&&text(node)===label);assert(found,label);return found;};
const checks=()=>nodes().filter(node=>node.type==='input'&&node.props.type==='checkbox');
const field=label=>{const found=nodes().find(node=>node.props?.['aria-label']===label);assert(found,label);return found;};
async function change(label,value){field(label).props.onChange({target:{value}});await settle();}
const parameters=()=>new URL(requests.at(-1).path,'https://example.invalid').searchParams;
const image=(id)=>({attachment_id:id,display_name:`Scan ${id}`,report_sequence:1,image_sequence:1,ultrasound_date:'2026-11-15'});
const row={form_response_id:'response-one',form_code:'PEF',household_id:'2-39-0001-01',head_name:'Head One',individual_id:'2-39-0001-01-02',woman_name:'Woman One',site_id:2,site_name:'Ballabhgarh',locality_code:'39',address:'Study address',marked_attachment_id:null,marked_at:null,images:[image('one'),image('two')]};
const result=(rows=[row],total=rows.length,total_pages=1)=>({rows,total,total_pages,page:1});
async function reply(data){requests.at(-1).resolve(data);await settle();}
async function click(label){button(label).props.onClick();await settle();}
function snapshot(name='uf-manager') {
  const directory=process.env.UF_MANAGER_PREVIEW_DIR;
  if(!directory)return;
  mkdirSync(directory,{recursive:true});
  const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const scan=`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="240"><rect width="300" height="240" fill="#17212b"/><text x="16" y="24" fill="white" font-size="13">TEST ULTRASOUND PREVIEW</text><path d="M150 40L30 205Q150 245 270 205Z" fill="#64748b"/><ellipse cx="150" cy="148" rx="48" ry="38" fill="#cbd5e1"/><ellipse cx="150" cy="148" rx="34" ry="28" fill="#475569"/><path d="M75 196Q145 115 223 192" fill="none" stroke="#94a3b8" stroke-width="9"/><text x="16" y="230" fill="white" font-size="11">Illustrative fixture only - no patient data</text></svg>')}`;
  function html(node){
    if(Array.isArray(node))return node.map(html).join('');
    if(!node||typeof node!=='object')return node==null||typeof node==='boolean'?'':escape(node);
    const attrs=Object.entries(node.props).filter(([key,value])=>!['children','ref'].includes(key)&&!key.startsWith('on')&&value!=null&&value!==false).map(([key,value])=>` ${key==='className'?'class':key}="${escape(key==='src'||key==='href'&&String(value).startsWith('blob:')?scan:key==='style'?Object.entries(value).map(([property,setting])=>`${property}:${setting}`).join(';'):value)}"`).join('');
    const opening=`<${node.type}${attrs}>`;
    return ['img','input'].includes(node.type)?opening:`${opening}${html(node.props.children)}</${node.type}>`;
  }
  const css=readFileSync('apps/admin/src/pages/UfManagerPage.module.css','utf8');
  writeFileSync(path.join(directory,`${name}.html`),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UF manager preview</title><style>*{box-sizing:border-box}html,body{margin:0;height:100%;font:14px Arial;background:#f8fafc;color:#17324d}#preview{height:100dvh}${css}</style></head><body><div id="preview">${html(tree)}</div></body></html>`);
}
try {
  role='central_admin';await settle();assert.equal(tree.type,'navigate');assert.equal(requests.length,0,'Non-scientist never requests images or rows');
  role='site_research_scientist';dirty=true;await settle();assert.match(text(),/Loading ultrasound forms/);assert.equal(requests.at(-1).path,'/uf-manager?tab=pending&page=1&page_size=20');
  assert.equal(optionsRequests.length,1);optionsRequests[0].reject(new Error('Village list unavailable'));await settle();assert.match(text(),/Village list unavailable/);assert.equal(field('Village').props.disabled,true);await click('Retry villages');optionsRequests[1].resolve({localities:[{locality_code:'39',locality_name:'Fatehpur Billoch 1'},{locality_code:'60',locality_name:'Naryala'}]});await settle();assert.equal(field('Village').props.disabled,false);assert.match(text(field('Village')),/39 - Fatehpur Billoch 1/);
  await reply(result());assert.match(text(),/Head One/);assert.match(text(),/2-39-0001-01-02/);assert.equal(checks().length,2);assert(checks().every(node=>node.props.disabled));
  downloads[0].resolve(new Blob(['image']));downloads[1].reject(new Error('Image unavailable'));await settle();assert.equal(nodes().filter(node=>node.type==='img').length,1);assert.match(text(),/Image unavailable/);assert.equal(checks()[0].props.disabled,false);
  const downloadCount=downloads.length;
  nodes().find(node=>node.props?.['aria-label']==='Enlarge Scan one for Woman One').props.onClick();await settle();assert(nodes().some(node=>node.props.role==='dialog'&&node.props['aria-modal']==='true'));assert.equal(document.body.style.overflow,'hidden');assert.equal(downloads.length,downloadCount,'Enlarge reuses private blob without another request');assert.match(text(),/Fit to screen/);
  const frame=()=>nodes().find(node=>node.props.className==='viewerImageFrame');
  assert.deepEqual(frame().props.style,{width:'100%',height:'100%'});await click('Zoom out');assert.deepEqual(frame().props.style,{width:'75%',height:'75%'},'Portrait and landscape images shrink both fitted dimensions on zoom out');
  await click('Fit to screen');await click('Zoom in');assert.match(text(),/125%/);assert.deepEqual(frame().props.style,{width:'125%',height:'125%'});await click('Zoom out');assert.match(text(),/100%/);await click('Fit to screen');assert.deepEqual(frame().props.style,{width:'100%',height:'100%'});
  assert.match(readFileSync('apps/admin/src/pages/UfManagerPage.module.css','utf8'),/\.viewerImageFrame img\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*contain/,'Image always fits the scaled two-dimensional frame, including tall portraits');
  const canvasNode=()=>nodes().find(node=>node.props?.['aria-label']==='Ultrasound image; scroll or use the hand tool to inspect when zoomed');
  const canvas=new FakeCanvas();let prevented=0;
  const pointer=(values={})=>({pointerId:7,isPrimary:true,button:0,clientX:100,clientY:100,currentTarget:canvas,preventDefault(){prevented++;},...values});
  canvasNode().props.onPointerDown(pointer());await settle();assert.equal(canvas.captured.size,0,'Fit image preserves native scrolling');assert.equal(button('Hand tool').props.disabled,true);assert.equal(canvasNode().props.style.touchAction,'auto');
  await click('Zoom in');assert.equal(button('Hand tool').props['aria-pressed'],true);assert.equal(canvasNode().props.style.touchAction,'none');assert.match(canvasNode().props.className,/grab/);assert.equal(nodes().find(node=>node.type==='img'&&node.props.alt==='Scan one for Woman One'&&node.props.draggable===false)?.props.draggable,false);
  canvasNode().props.onPointerDown(pointer({button:2}));canvasNode().props.onPointerDown(pointer({isPrimary:false,pointerId:8}));assert.equal(canvas.captured.size,0,'Secondary buttons and nonprimary pointers ignored');
  canvas.scrollWidth=300;canvas.scrollHeight=200;canvasNode().props.onPointerDown(pointer());assert.equal(canvas.captured.size,0,'No-overflow canvas is not captured');canvas.scrollWidth=600;canvas.scrollHeight=400;
  canvasNode().props.onPointerDown(pointer({clientX:305}));assert.equal(canvas.captured.size,0,'Native scrollbar area is not captured');
  canvasNode().props.onPointerDown(pointer());await settle();assert(canvas.captured.has(7));assert.match(canvasNode().props.className,/grabbing/);canvasNode().props.onPointerMove(pointer({pointerId:8,clientX:20}));assert.equal(canvas.scrollLeft,100,'Different pointer cannot pan');canvasNode().props.onPointerMove(pointer({clientX:80,clientY:70}));assert.equal(canvas.scrollLeft,120);assert.equal(canvas.scrollTop,110);assert(prevented>0);
  canvasNode().props.onPointerUp(pointer({pointerId:8}));assert(canvas.captured.has(7));canvasNode().props.onPointerUp(pointer());await settle();assert(!canvas.captured.has(7));assert(!canvasNode().props.className.includes('grabbing'));const stoppedLeft=canvas.scrollLeft;canvasNode().props.onPointerMove(pointer({clientX:1}));assert.equal(canvas.scrollLeft,stoppedLeft);
  for(const handler of ['onPointerCancel','onLostPointerCapture']){canvasNode().props.onPointerDown(pointer());await settle();if(handler==='onLostPointerCapture')canvas.captured.delete(7);canvasNode().props[handler](pointer());await settle();const left=canvas.scrollLeft;canvasNode().props.onPointerMove(pointer({clientX:1}));assert.equal(canvas.scrollLeft,left,`${handler} clears drag`);assert.equal(canvas.captured.size,0);}
  canvasNode().props.onPointerDown(pointer());await settle();await click('Hand tool');assert.equal(canvas.captured.size,0);assert.equal(button('Hand tool').props['aria-pressed'],false);assert.equal(canvasNode().props.style.touchAction,'auto');canvasNode().props.onPointerDown(pointer());assert.equal(canvas.captured.size,0);await click('Hand tool');
  canvasNode().props.onPointerDown(pointer());await settle();await click('Zoom in');assert.equal(canvas.captured.size,0,'Zoom change releases drag');assert(!canvasNode().props.className.includes('grabbing'));canvasNode().props.onPointerDown(pointer());await settle();await click('Fit to screen');assert.equal(canvas.captured.size,0,'Fit releases drag');
  for(let i=0;i<15;i++)await click('Zoom in');assert.equal(button('Zoom in').props.disabled,true);assert.match(text(),/400%/);for(let i=0;i<14;i++)await click('Zoom out');assert.equal(button('Zoom out').props.disabled,true);assert.match(text(),/50%/);
  for(let i=0;i<3;i++)await click('Zoom in');canvasNode().props.onPointerDown(pointer());await settle();assert(canvas.captured.has(7));
  await click('Close image');assert(!nodes().some(node=>node.props.role==='dialog'));assert.equal(document.body.style.overflow,'auto');assert.equal(document.activeElement,initialFocus);
  assert.equal(canvas.captured.size,0,'Close releases active pointer');nodes().find(node=>node.props?.['aria-label']==='Enlarge Scan one for Woman One').props.onClick();await settle();assert(!canvasNode().props.className.includes('grabbing'),'Reopening never inherits a drag');const reopenedLeft=canvas.scrollLeft;canvasNode().props.onPointerMove(pointer({clientX:1}));assert.equal(canvas.scrollLeft,reopenedLeft,'No phantom movement on reopened image');listeners.get('keydown')({key:'Escape',preventDefault(){}});await settle();assert(!nodes().some(node=>node.props.role==='dialog'));assert.equal(listeners.has('keydown'),false);
  confirmAnswer=false;checks()[0].props.onChange({target:{checked:true}});await settle();assert.equal(posts.length,0);assert.match(confirmations.at(-1),/Dating ultrasound image of Woman One/);
  confirmAnswer=true;checks()[0].props.onChange({target:{checked:true}});checks()[0].props.onChange({target:{checked:true}});await settle();assert.equal(posts.length,1,'Only one save can run');assert.equal(posts[0].path,'/uf-manager/response-one/mark');assert.deepEqual(posts[0].body,{attachment_id:'one'});assert(checks().every(node=>node.props.disabled));
  posts[0].reject(new Error('Could not save'));await settle();assert.match(text(),/Could not save/);assert.equal(checks().length,2,'Failed marking keeps row');assert.equal(checks()[0].props.checked,false);
  checks()[0].props.onChange({target:{checked:true}});await settle();const firstUrl=created[0];posts[1].resolve({});await settle();assert.match(text(),/moved to UF marked/);assert(revoked.includes(firstUrl));await reply(result([]));assert.match(text(),/No ultrasound forms awaiting review/);
  await click('UF marked');assert.match(requests.at(-1).path,/tab=marked/);await reply(result([{...row,marked_attachment_id:'two',marked_at:'2026-11-15'}]));downloads.at(-2).resolve(new Blob(['image']));downloads.at(-1).resolve(new Blob(['image']));await settle();assert(checks().every(node=>node.props.disabled));assert.equal(checks()[1].props.checked,true);assert.equal(checks()[0].props.checked,false);
  nodes().find(node=>node.props?.['aria-label']==='Enlarge Scan two for Woman One').props.onClick();await settle();
  const markedUrls=created.slice(-2);await click('UF manager');assert(!nodes().some(node=>node.props.role==='dialog'),'Tab reload closes image viewer');assert(markedUrls.every(url=>revoked.includes(url)));const oldRequest=requests.at(-1);await click('UF marked');const newRequest=requests.at(-1);oldRequest.resolve(result([{...row,woman_name:'Stale woman'}]));await settle();assert(!text().includes('Stale woman'));newRequest.resolve(result());await settle();const pendingDownloads=downloads.slice(-2);
  await click('UF manager');const urlCount=created.length;pendingDownloads.forEach(request=>request.resolve(new Blob(['stale'])));await settle();assert.equal(created.length,urlCount,'Stale private image requests do not create URLs');
  requests.at(-1).reject(new Error('Access unavailable'));await settle();assert.match(text(),/Access unavailable/);await click('Retry');await reply(result([row],21,2));await click('Next');assert.match(requests.at(-1).path,/page=2/);await reply(result([{...row,form_code:'PFF'}],21,2));assert.match(text(),/PFF/);assert.match(text(),/Page 2 of 2/);
  const beforeFilters=requests.length;await change('Search ultrasound forms',' Head & Woman/one ');await change('Village','39');await change('Source form','PFF');await change('Submission period','range');assert.equal(requests.length,beforeFilters,'Draft changes do not request until Apply');assert.match(text(),/Filter changes are not applied/);
  await change('From date','2026-11-16');await change('To date','2026-11-15');await click('Apply filters');assert.equal(requests.length,beforeFilters);assert.match(text(),/Current results still use the previous filters/);
  await change('From date','2026-02-30');await click('Apply filters');assert.equal(requests.length,beforeFilters,'Invalid calendar dates never request');
  await change('From date','2026-11-01');await change('To date','2026-11-15');await click('Apply filters');assert.equal(parameters().get('page'),'1');assert.equal(parameters().get('q'),'Head & Woman/one');assert.equal(parameters().get('locality_code'),'39');assert.equal(parameters().get('form_code'),'PFF');assert.equal(parameters().get('date_from'),'2026-11-01');assert.equal(parameters().get('date_to'),'2026-11-15');assert.equal(parameters().has('date'),false);await reply(result());
  await click('UF marked');assert.equal(parameters().get('tab'),'marked');assert.equal(parameters().get('q'),'Head & Woman/one');assert.equal(parameters().get('date_from'),'2026-11-01');await reply(result());await click('UF manager');await reply(result());downloads.slice(-2).forEach(request=>request.resolve(new Blob(['image'])));await settle();checks()[0].props.onChange({target:{checked:true}});await settle();posts.at(-1).resolve({});await settle();assert.equal(parameters().get('form_code'),'PFF','Successful marking preserves filters');assert.equal(parameters().get('date_to'),'2026-11-15');await reply(result([]));
  await change('Submission period','date');const beforeDate=requests.length;await click('Apply filters');assert.equal(requests.length,beforeDate);await change('Submission date','2026-11-10');await click('Apply filters');assert.equal(parameters().get('date'),'2026-11-10');assert.equal(parameters().has('date_from'),false);const staleFilters=requests.at(-1);
  const oldNow=Date.now;try{Date.now=()=>Date.parse('2026-11-15T20:00:00Z');await change('Submission period','today');await click('Apply filters');assert.equal(parameters().get('date'),'2026-11-16','Today follows IST across UTC day boundary');}finally{Date.now=oldNow;}
  staleFilters.resolve(result([{...row,woman_name:'Old date result'}]));await settle();assert(!text().includes('Old date result'));await reply(result());
  await click('Clear filters');assert.equal(parameters().get('page'),'1');assert.equal([...parameters()].length,3,'Clear removes all search/date/village/form parameters');assert.equal(field('Search ultrasound forms').props.value,'');assert.equal(field('Submission period').props.value,'all');await reply(result());
  await click('Refresh');await reply(result([{...row,images:[image('preview-one'),image('preview-two'),image('preview-three')]}]));downloads.slice(-3).forEach(request=>request.resolve(new Blob(['preview'])));await settle();assert.equal(nodes().filter(node=>node.type==='img').length,3);assert.match(text(),/Page 1 of 1/);snapshot();
  nodes().find(node=>node.props?.['aria-label']==='Enlarge Scan preview-one for Woman One').props.onClick();await settle();snapshot('uf-manager-viewer');await click('Close image');
  assert.match(readFileSync('apps/admin/src/App.tsx','utf8'),/<Route path="\/uf-manager" element=\{<UfManagerPage\s*\/>\}\s*\/>/,'App exposes UF manager route');
  const layoutBundle=await build({entryPoints:['apps/admin/src/components/Layout.tsx'],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',plugins:[{name:'uf-navigation',setup(builder){
    builder.onResolve({filter:/^(react\/jsx-runtime|react-router-dom)$|\/lib\/auth-context$|\.module\.css$/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='react/jsx-runtime'?'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;export const Fragment="fragment";':args.path==='react-router-dom'?'export const Link="link",Outlet="outlet",useLocation=()=>({pathname:"/uf-manager"});':args.path.endsWith('/auth-context')?'export const useAuth=globalThis.ufHarness.useAuth;':'export default new Proxy({}, {get:(_,key)=>String(key)});'}));
  }}]});
  const layout={exports:{}};new Function('module','exports',layoutBundle.outputFiles[0].text)(layout,layout.exports);
  const links=()=>nodes(resolve(layout.exports.default())).filter(node=>node.type==='link').map(node=>node.props.to);
  role='site_research_scientist';assert(links().includes('/uf-manager'));assert(links().includes('/supervisor-village-assignment'),'Scientist can open supervisor village assignment');
  for(const otherRole of ['central_admin','site_data_manager','field_supervisor','site_investigator']){role=otherRole;assert(!links().includes('/uf-manager'),`${otherRole} must not see UF manager`);}
  role='field_supervisor';assert.deepEqual(links(),['/dashboard']);
  console.log('UF manager: scientist guard, private images, filters, fullscreen zoom and captured pointer hand-panning with lifecycle cleanup, confirmation, duplicate-save protection, failure preservation, marked readonly tab, stale responses, blob disposal and pagination passed.');
} finally {slots.forEach(slot=>slot?.cleanup?.());URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;if(oldElement===undefined)delete globalThis.HTMLElement;else globalThis.HTMLElement=oldElement;delete globalThis.ufHarness;}
