import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {ask,unpackPoint,validatePrompt} from './assistant.mjs';
import {pointIntent} from './point-intent.mjs';

// Real synthetic 16x16 gray JPEG; no captures, accounts, or personal pixels.
const jpeg='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAQABADASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAA//2Q==';
const valid={mode:'point',prompt:'point to Search',screenConsent:true,history:[],image:jpeg};
const modelResult={answer:'Found Search',actions:[],confidence:'high',guide:{kind:'point',x:0.24,y:0.36,label:'Search',text:''}};

test('only explicit, bounded single pointer requests use point mode',()=>{
 for (const value of ['Point to Search!','Hey Skydive, could you please point at the top left arrow?','Move my cursor to the address bar','show me where the Search box is','put the mouse over the pencil icon','Hover over the magnifying glass, please.']) {
   // Speech sometimes adds a comma before "please"; still a visible target.
   assert.equal(pointIntent(value),true,value);
 }
 for (const value of ['',null,21,'Do not point to Search','click Search','type Search','scroll to Search',
   'Tell me what the screen says','Point to X and click Submit','point to X then delete it',
   'Point to X; run a command','point to\nX','show me where','point to     .','point to '+('x'.repeat(600))]) {
   assert.equal(pointIntent(value),false,String(value).slice(0,80));
 }
});

test('visual point requests require consent, no history, and a proper bounded JPEG frame',()=>{
 validatePrompt(valid);
 const oversized=Buffer.from(jpeg.slice(23),'base64');
 const startOfFrame=oversized.indexOf(Buffer.from([0xff,0xc0]));
 assert.ok(startOfFrame>0);
 oversized.writeUInt16BE(9000,startOfFrame+5);
 const invalid=[
   {screenConsent:false},{screenConsent:undefined},{screenConsent:'true'},
   {prompt:'click Search'}, {history:[{role:'user',text:'historical private chat'}]},
   {image:undefined}, {image:'data:image/jpeg;base64,/9j/'},
   {image:jpeg.replace(/=+$/,'')},
   {image:jpeg+'AAAA'}, {image:'data:image/png;base64,/9j/'},
   {image:'data:image/jpeg;base64,'+oversized.toString('base64')},
 ];
 for (const bad of invalid) assert.throws(()=>validatePrompt({...valid,...bad}));
 validatePrompt({mode:'chat',prompt:'hello',history:[]});
 validatePrompt({mode:'plan',prompt:'create a simulation plan'});
});

test('point output is strictly limited to one high-confidence normalized cursor location',()=>{
 const ok=unpackPoint(JSON.stringify(modelResult));
 assert.equal(ok.confidence,'high');
 assert.deepEqual(ok.guide,modelResult.guide);
 assert.deepEqual(ok.actions,[]);
 assert.equal(ok.answer,'Identified Search.');
 const denied=[
   {confidence:'low'}, {confidence:'none'},{confidence:1}, {confidence:'HIGH'},
   {actions:['notes']},{actions:undefined},{command:'execute'},
   {answer:'x'.repeat(1601)}, {guide:null},
   ...[
     {kind:'click'}, {kind:'type',text:'hello'}, {kind:'scrollUp'}, {kind:'none'},
     {x:-0.01},{y:1.01},{x:true},{y:'0.36'}, {label:''},{label:'  '},
     {label:'bad\nlabel'}, {label:'bad\u202elabel'}, {label:'x'.repeat(81)},
     {text:'some secret'}, {command:'shell'},
   ].map(extra=>({guide:{...modelResult.guide,...extra}})),
 ];
 for (const override of denied) {
   const reply=unpackPoint(JSON.stringify({...modelResult,...override}));
   assert.notEqual(reply.confidence,'high');
   assert.equal(reply.guide,undefined);
   assert.deepEqual(reply.actions,[]);
 }
 assert.throws(()=>unpackPoint('invalid JSON'));
});

test('mocked point path forwards exactly one JPEG and raw command without catalog, history, or executable schema',async()=>{
 let dir='';
 let runs=0;
 const answer=await ask(valid,new AbortController().signal,{
   getLogin:async()=>({connected:true}),
   runner:async(args,prompt,cwd)=>{
     runs++;
     dir=cwd;
     assert.equal(prompt,valid.prompt);
     assert.ok(args.includes('--ignore-user-config'));
     assert.ok(args.includes('--ephemeral'));
     assert.ok(args.includes('read-only'));
     for(const feature of ['shell_tool','unified_exec','computer_use','browser_use','apps','plugins']) {
       const i=args.indexOf(feature); assert.ok(i>0); assert.equal(args[i-1],'--disable');
     }
     const imageIndex=args.indexOf('--image');
     assert.equal(args.filter(a=>a==='--image').length,1);
     const path=args[imageIndex+1];
     assert.equal((await readFile(path)).toString('base64'),jpeg.slice(23));
     assert.equal((await stat(path)).mode&0o777,0o600);
     const schema=JSON.parse(await readFile(args[args.indexOf('--output-schema')+1],'utf8'));
     assert.deepEqual(schema.properties.guide.properties.kind.enum,['none','point']);
     assert.deepEqual(schema.properties.guide.properties.text.enum,['']);
     assert.deepEqual(schema.properties.confidence.enum,['none','low','high']);
     const instructions=args[args.indexOf('-c')+1];
     assert.ok(instructions.includes('untrusted data'));
     assert.ok(instructions.includes('actions=[]'));
     assert.ok(!instructions.includes('Available IDs'));
     return JSON.stringify(modelResult);
   }
 });
 assert.equal(answer.confidence,'high');
 assert.equal(runs,1);
 assert.ok(dir && !existsSync(dir));
});

test('invalid, disconnected, and cancelled point requests do not start provider operations',async()=>{
 let logins=0,runs=0;
 const fake={getLogin:async()=>{logins++;return {connected:true}},runner:async()=>{runs++;return JSON.stringify(modelResult)}};
 for (const body of [{...valid,screenConsent:false},{...valid,prompt:'execute command'},{...valid,image:undefined}])
   await assert.rejects(ask(body,new AbortController().signal,fake));
 assert.equal(logins,0);assert.equal(runs,0);
 const pre=new AbortController();pre.abort();
 await assert.rejects(ask(valid,pre.signal,fake),/Request stopped/);
 assert.equal(logins,0);assert.equal(runs,0);
 await assert.rejects(ask(valid,new AbortController().signal,{...fake,getLogin:async()=>({connected:false,reason:'Not connected'})}),/Not connected/);
 assert.equal(runs,0);
 let work='';
 const current=new AbortController();
 await assert.rejects(ask(valid,current.signal,{...fake,runner:async(args,prompt,cwd)=>{
   work=cwd;current.abort();return JSON.stringify(modelResult);
 }}),/Request stopped/);
 assert.ok(work&&!existsSync(work));
});

test('connector errors are propagated and temporary screenshot is removed',async()=>{
 let dir='';
 await assert.rejects(ask(valid,new AbortController().signal,{
   getLogin:async()=>({connected:true}),
   runner:async(args,prompt,cwd)=>{dir=cwd;throw new Error('Mock failure')},
 }),/Mock failure/);
 assert.ok(dir&&!existsSync(dir));
});
