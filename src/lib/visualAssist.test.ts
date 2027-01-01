import test from 'node:test';
import assert from 'node:assert/strict';
import {ask,pointIntent} from './macClient';
import {spoken} from './voice';
import {wantsVisualContext} from './visualContext';

test('natural point requests do not become local click or typing commands',()=>{
 for(const phrase of [
  'Point to Search',
  'Hey Skydive, point at the Home tab please',
  'Could you please move the cursor to Search?',
  'Put my mouse on the blue button.',
  'Hover over the File menu.',
  'Show me where the Play button is.'
 ]){
  assert.equal(pointIntent(phrase),true,phrase);
  assert.equal(spoken(phrase,[]).op,'chat',phrase);
 }
 for(const phrase of [
  'What is on the screen?',
  'Move right fifty',
  'Click the Search box',
  'Point to Search then click',
  'Point at Search and type something',
  'Don’t point at Search',
  'do not move the mouse to Search',
  'point to \n click',
  'point to '
 ]) assert.equal(pointIntent(phrase),false,phrase);
 assert.equal(spoken('move right fifty',[]).op,'pointer');
 assert.equal(spoken('stop listening',[]).op,'end');
});

test('point client sends one explicit screen request, with no prior chat history',async t=>{
 const original=globalThis.fetch;
 t.after(()=>{globalThis.fetch=original});
 let calls=0;
 const control=new AbortController();
 const image='data:image/jpeg;base64,/9j/fixture'; // synthetic protocol fixture; does not contact server
 const answer={answer:'Identified Search.',actions:[],confidence:'high',guide:{kind:'point',x:.4,y:.2,label:'Search',text:''}};
 globalThis.fetch=async(input,init)=>{
  calls++;
  assert.equal(input,'/api/ask');
  assert.equal(init?.method,'POST');
  assert.equal(init?.signal,control.signal);
  assert.deepEqual(JSON.parse(String(init?.body)),{
    mode:'point',prompt:'point to Search',history:[],image,screenConsent:true
  });
  return new Response(JSON.stringify(answer),{status:200,headers:{'Content-Type':'application/json'}});
 };
 assert.deepEqual(await ask('point to Search',control.signal,[],image,'point',true),answer);
 assert.equal(calls,1);
});

test('ordinary questions do not opt into screen capture or transmission',()=>{
 for(const phrase of [
  'point to Safari','what’s on my screen','click the search box',
  'where is the button','what is this'
 ]) assert.equal(wantsVisualContext(phrase),true,phrase);
 for(const phrase of [
  'what time is it','tell me a joke','how do I cook pasta','write an email',
  'what is computer vision','help me','what are the next steps'
 ]) assert.equal(wantsVisualContext(phrase),false,phrase);
});
