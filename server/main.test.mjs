import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from './main.mjs';
import {unpack,validatePrompt} from './assistant.mjs';
import {macCatalog} from './mac.mjs';
test('the connector only accepts bounded chat or text-only simulator requests',()=>{
 const valid={mode:'chat',prompt:'help'};
 validatePrompt(valid);
 for(const bad of [{prompt:''},{prompt:'a'.repeat(32001)},{history:[{role:'system',text:'extra'}]},{mode:'shell'},{image:'file:///tmp/foo'},{mode:'plan',image:'data:image/jpeg;base64,/9j/'}])
   assert.throws(()=>validatePrompt({...valid,...bad}));
});
test('model responses cannot create arbitrary, repeated or write actions',()=>{
 const catalog=[{id:'notes',group:'Apps'},{id:'save-note',group:'Notes'}];
 const data={answer:'Use Notes',actions:['notes','save-note','notes','shell','/tmp']};
 const guide={x:.6,y:.3,kind:'point',label:'Notes',text:''};
 for(const extra of [{x:-1},{y:1.5},{kind:'key'},{kind:'type',text:'click\r\n'}]){
   assert.deepEqual(unpack(JSON.stringify({...data,guide:{...guide,...extra}}),catalog),{answer:data.answer,actions:['notes']});
 }
 assert.deepEqual(unpack(JSON.stringify({...data,guide}),catalog).guide,guide);
});
test('loopback HTTP rejects cross-site requests and requires explicit Mac action approval',async t=>{
 let acts=0,requests=0;
 const server=createServer({getLogin:async()=>({connected:true}),reply:async()=>{requests++;return {answer:'ok'}},act:async()=>{acts++;return {message:'ok'}}});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>server.emit('shutdown'));
 const base='http://127.0.0.1:'+server.address().port;
 const headers={'X-Skydive':'mac','Content-Type':'application/json',Origin:base};
 const request=(path,body,overrides={})=>fetch(base+path,{headers:{...headers,...overrides},method:'POST',body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/api/status')).status,403);
 assert.equal((await fetch(base+'/api/status',{headers})).status,200);
 assert.equal((await fetch(base+'/server/main.mjs')).status,404);
 const prompt={mode:'chat',prompt:'example'};
 for(const h of [{Origin:'https://example.org'},{Origin:'null'},{Origin:''},{'X-Skydive':''},{'Content-Type':'text/plain'}]){
   assert.equal((await request('/api/ask',prompt,h)).status,403);
 }
 assert.equal(requests,0);
 const result=await request('/api/ask',prompt);
 assert.equal(result.status,200);
 assert.equal(result.headers.get('Cache-Control'),'no-store');
 assert.equal(requests,1);
 assert.equal((await request('/api/action',{id:'finder'})).status,400);
 assert.equal((await request('/api/action',{id:'other',approved:true})).status,400);
 assert.equal(acts,0);
 if(macCatalog().length){
   assert.equal((await request('/api/action',{id:macCatalog()[0].id,approved:true})).status,200);
   assert.equal(acts,1);
 }
});
