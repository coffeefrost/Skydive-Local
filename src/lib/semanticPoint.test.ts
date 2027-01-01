import test from 'node:test';
import assert from 'node:assert/strict';
import {performSemanticPoint,type VisualSnapshot} from './semanticPoint';
import {namedClickPointPhrase,namedClickGuidance} from './visualContext';
import type {Answer} from './macClient';

// Exercise the same async controller used by Assistant, with fake model and
// native bridge. No real pixels, microphone, Accessibility, or network.
const frame='data:image/jpeg;base64,/9j/synthetic-only';
const guide={kind:'point' as const,x:.5,y:.25,label:'Search',text:''};
const high:Answer={answer:'Found Search.',actions:[],confidence:'high',guide};
const none:Answer={answer:'No clear target.',actions:[],confidence:'none'};
function harness(snapshot:VisualSnapshot,answer:Answer=high,connected=true){
 const calls:unknown[][]=[];
 const controller=new AbortController();
 let current=true;
 let time=0;
 const options={
  prompt:'point to Search',signal:controller.signal,current:()=>current,connected,
  snapshot:async()=>{calls.push(['snapshot']);return snapshot;},
  ask:async(prompt:string,signal:AbortSignal,image:string)=>{calls.push(['ask',prompt,signal,image]);return answer;},
  move:async(token:string,x:number,y:number)=>{calls.push(['move',token,x,y]);},
  now:()=>{time+=25;return time;}
 };
 return {calls,controller,options,invalidate:()=>{current=false}};
}

test('native AX and OCR matches use one validated token and never call Codex, even offline',async()=>{
 for(const source of ['ax','ocr'] as const){
  const h=harness({token:source+'-token',localPoint:{x:.3,y:.6,label:'Search',source}},high,false);
  const result=await performSemanticPoint(h.options);
  assert.equal(result.source,'local');assert.equal(result.pointSource,source);assert.equal(result.pointed,true);
  assert.ok(result.elapsedMs>=0);
  assert.deepEqual(h.calls,[['snapshot'],['move',source+'-token',.3,.6]]);
  assert.deepEqual(result.answer.actions,[]);
  assert.ok(!('image' in result),'must not return screen image');
 }
});

test('no unambiguous local match sends exactly one fresh frame to Codex only when connected', async()=>{
 const h=harness({image:frame,token:'native-one-use'});
 const result=await performSemanticPoint(h.options);
 assert.equal(result.pointSource,'codex');assert.equal(result.pointed,true);assert.equal(result.source,'chat');
 assert.deepEqual(h.calls,[['snapshot'],['ask','point to Search',h.controller.signal,frame],['move','native-one-use',.5,.25]]);
 assert.ok(!('image' in result));
 const offline=harness({image:frame,token:'offline-token'},high,false);
 assert.equal((await performSemanticPoint(offline.options)).pointed,false);
 assert.deepEqual(offline.calls,[['snapshot']]);
});

test('non-point input or missing native authorization never reaches a model or cursor',async()=>{
 const h=harness({image:frame});
 await assert.rejects(()=>performSemanticPoint({...h.options,prompt:'click Search'}),/explicit point/);
 assert.deepEqual(h.calls,[]);
 await assert.rejects(()=>performSemanticPoint(h.options),/bind.*spoken point/);
 assert.deepEqual(h.calls,[['snapshot']]);
 const noImage=harness({token:'native-token'});
 await assert.rejects(()=>performSemanticPoint(noImage.options),/fresh screen image/);
 assert.deepEqual(noImage.calls,[['snapshot']]);
});

test('invalid local coordinates fail closed without inference or cursor movement',async()=>{
 for (const localPoint of [{x:NaN,y:.1},{x:1.01,y:.2},{x:.1,y:-.1},{x:.1,y:Infinity}]){
  const h=harness({image:frame,token:'t',localPoint});
  await assert.rejects(()=>performSemanticPoint(h.options),/Local target was invalid/);
  assert.deepEqual(h.calls,[['snapshot']]);
 }
});

test('ambiguous or unsafe visual response remains nonexecuting',async()=>{
 for (const answer of [
  none,
  {...high,confidence:'low' as const},
  {...high,guide:{...guide,kind:'click' as const}},
  {...high,guide:{...guide,kind:'type' as const,text:'private'}},
  {...high,guide:{...guide,text:'not empty'}},
  {...high,guide:{...guide,x:Infinity}},
  {...high,guide:{...guide,y:-.1}},
  {...high,actions:['finder']}
 ]){
  const h=harness({image:frame,token:'t'},answer);
  const result=await performSemanticPoint(h.options);
  assert.equal(result.pointed,false,JSON.stringify(answer));
  assert.deepEqual(result.answer.actions,[]);
  assert.equal(h.calls.filter(c=>c[0]==='move').length,0);
 }
});

test('stop or a newer request cancels at every async boundary before movement',async()=>{
 // Already cancelled: no snapshot or provider activity.
 const pre=harness({image:frame,token:'x'});
 pre.controller.abort();
 await assert.rejects(()=>performSemanticPoint(pre.options),/Stopped/);
 assert.deepEqual(pre.calls,[]);
 // Stop while native AX/OCR is pending (including valid local match).
 const local=harness({token:'local',localPoint:{x:.2,y:.4,label:'Search',source:'ax'}});
 const localSnap=local.options.snapshot;
 local.options.snapshot=async()=>{const s=await localSnap();local.controller.abort();return s;};
 await assert.rejects(()=>performSemanticPoint(local.options),/Stopped/);
 assert.deepEqual(local.calls,[['snapshot']]);
 // New phrase/screen epoch changes while Codex reply is pending.
 const remote=harness({image:frame,token:'remote'});
 const remoteAsk=remote.options.ask;
 remote.options.ask=async(...args)=>{const reply=await remoteAsk(...args);remote.invalidate();return reply;};
 await assert.rejects(()=>performSemanticPoint(remote.options),/Stopped/);
 assert.deepEqual(remote.calls.map(c=>c[0]),['snapshot','ask']);
 // Stop during native movement: never report a late successful completion.
 const moving=harness({token:'native',localPoint:{x:.2,y:.4,label:'Search',source:'ocr'}});
 const doMove=moving.options.move;
 moving.options.move=async(...args)=>{await doMove(...args);moving.controller.abort();};
 await assert.rejects(()=>performSemanticPoint(moving.options),/Stopped/);
 assert.deepEqual(moving.calls.map(c=>c[0]),['snapshot','move']);
});

test('expired/replayed native reservation rejects without retry or provider fallback',async()=>{
 const h=harness({token:'one-use',localPoint:{x:.1,y:.2,label:'Search',source:'ax'}});
 const seen=new Set<string>();
 const move=h.options.move;
 h.options.move=async(token,x,y)=>{await move(token,x,y);if(seen.has(token))throw Error('Expired or replayed token');seen.add(token);};
 assert.equal((await performSemanticPoint(h.options)).pointed,true);
 await assert.rejects(()=>performSemanticPoint(h.options),/Expired or replayed/);
 assert.deepEqual(h.calls.map(c=>c[0]),['snapshot','move','snapshot','move']);
});

test('named click is spoken guidance, never an automatic point or click',()=>{
 for(const phrase of ['click the Search box','could you please click on Search?','right click the blue button','double click the icon']){
  const suggestion=namedClickPointPhrase(phrase);
  assert.ok(suggestion?.startsWith('point to '),phrase);
  const guidance=namedClickGuidance(phrase);
  assert.ok(guidance?.includes('if the cursor is correct'),phrase);
 }
 for(const phrase of ['click','click here','click 5','point to Search','click Search then type','click delete','click the password field','click buy','click approve']){
  assert.equal(namedClickPointPhrase(phrase),undefined,phrase);
 }
 assert.match(namedClickGuidance('click delete')??'',/needs review/);
});

test('unused token is cancelled specifically, once, without revoking any newer request',async()=>{
 for(const scenario of ['offline','ambiguity','invalid','provider failure','move failure','stopped after snapshot','stopped during provider'] as const){
  const h=harness(scenario==='invalid'?{token:'old-token',localPoint:{x:NaN,y:.3}}:{image:frame,token:'old-token'},
   scenario==='ambiguity'?none:high,scenario!=='offline');
  const nativeTokens=new Set(['old-token','new-token']);
  const cancel=async(token:string)=>{h.calls.push(['cancel',token]);nativeTokens.delete(token)};
  if(scenario==='provider failure')h.options.ask=async()=>{throw Error('provider failed')};
  if(scenario==='move failure')h.options.move=async()=>{throw Error('native refused')};
  if(scenario==='stopped after snapshot')h.options.snapshot=async()=>{h.controller.abort();return {image:frame,token:'old-token'}};
  if(scenario==='stopped during provider')h.options.ask=async()=>{h.invalidate();return high};
  if(scenario==='offline'||scenario==='ambiguity')assert.equal((await performSemanticPoint({...h.options,cancel})).pointed,false);
  else await assert.rejects(()=>performSemanticPoint({...h.options,cancel}));
  assert.deepEqual(h.calls.filter(c=>c[0]==='cancel'),[['cancel','old-token']],scenario);
  assert.deepEqual([...nativeTokens],['new-token'],scenario);
 }
});

test('successful movement must not cancel a spent token, even if frontend stops before reply',async()=>{
 for(const stop of [false,true]){
  const h=harness({token:'spent',localPoint:{x:.2,y:.4,label:'Search',source:'ax'}});
  const original=h.options.move;
  h.options.move=async(...args)=>{await original(...args);if(stop)h.controller.abort()};
  const cancel=async(token:string)=>{h.calls.push(['cancel',token])};
  if(stop)await assert.rejects(()=>performSemanticPoint({...h.options,cancel}),/Stopped/);
  else assert.equal((await performSemanticPoint({...h.options,cancel})).pointed,true);
  assert.deepEqual(h.calls.map(c=>c[0]),['snapshot','move']);
 }
});
