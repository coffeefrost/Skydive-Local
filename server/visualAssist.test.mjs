import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from './main.mjs';
import {validatePrompt} from './assistant.mjs';

// Synthetic white 2×2 fixture; never captures or transmits a real screen.
const image='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z';
const pointRequest={mode:'point',prompt:'point to the Search box',history:[],image,screenConsent:true};
const none={answer:'No clear target.',actions:[],confidence:'none'};

async function harness(t,reply) {
 const server=createServer({getLogin:async()=>({connected:true}),reply,act:async()=>{throw Error('Unexpected native action');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>server.emit('shutdown'));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const send=(body,options={})=>fetch(origin+'/api/ask',{
   method:'POST',headers:{'X-Skydive':'mac','Content-Type':'application/json',Origin:origin,...options.headers},
   body:JSON.stringify(body),signal:options.signal
 });
 return {send};
}
function defer() { let resolve; const promise=new Promise(r=>{resolve=r});return {promise,resolve}; }

test('visual assist loopback refuses forged origin and missing consent before model inference',async t=>{
 let inference=0;
 const {send}=await harness(t,async body=>{inference++;assert.equal(body.image,image);assert.deepEqual(body.history,[]);return none;});
 for(const headers of [{Origin:'https://attacker.invalid'},{Origin:'null'},{'X-Skydive':'wrong'},{'Sec-Fetch-Site':'cross-site'}]){
  assert.equal((await send(pointRequest,{headers})).status,403);
 }
 for(const body of [
  {...pointRequest,screenConsent:false},
  {...pointRequest,screenConsent:undefined},
  {...pointRequest,image:undefined},
  {...pointRequest,history:[{role:'user',text:'unrelated previous turn'}]}
 ]) assert.equal((await send(body)).status,400);
 assert.equal(inference,0);
 const res=await send(pointRequest);assert.equal(res.status,200);
 assert.deepEqual(await res.json(),none);
 assert.equal(res.headers.get('Cache-Control'),'no-store');
 assert.equal(inference,1);
});

test('visual assist permits one inference; stop aborts pending request and another request can recover', {timeout:8000}, async t=>{
 const started=defer(), stopped=defer();
 let calls=0;
 const {send}=await harness(t,async(body,signal)=>{
   validatePrompt(body);calls++;
   if(calls!==1)return none;
   return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>{stopped.resolve();reject(new Error('Stopped.'));},{once:true});
      started.resolve();
   });
 });
 const controller=new AbortController();
 const first=send(pointRequest,{signal:controller.signal});
 await started.promise;
 assert.equal((await send(pointRequest)).status,409);
 assert.equal(calls,1);
 controller.abort();
 await assert.rejects(first,{name:'AbortError'});
 await stopped.promise;
 // Abort closes the original HTTP socket. Give the server one scheduling turn
 // to release its current request before testing the next one.
 await new Promise(resolve=>setTimeout(resolve,50));
 const next=await send(pointRequest);assert.equal(next.status,200);
 assert.deepEqual(await next.json(),none);
 assert.equal(calls,2);
});
