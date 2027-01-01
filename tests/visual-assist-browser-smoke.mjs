// Optional browser integration smoke test. Run after npm run build:
//   npx playwright install chromium
//   node tests/visual-assist-browser-smoke.mjs
// Requires Playwright available in Node resolution. Set SKYDIVE_TEST_CHROMIUM
// to use an existing Chromium executable. No actual OS inputs or screen capture.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import {createServer} from '../server/main.mjs';

const image='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z';
const requested=[];
let releaseSlow;
const high={answer:'Identified Search.',actions:[],confidence:'high',guide:{kind:'point',x:.4,y:.2,label:'Search',text:''}};
const server=createServer({
 getLogin:async()=>({connected:true}),
 act:async()=>{throw Error('OS action must not occur in visual smoke test');},
 reply:async (body,signal)=>{
  requested.push(body);
  if(body.mode!=='point')return {answer:'Ordinary answer.',actions:[]};
  if(body.prompt.includes('nonexistent'))return {answer:'No clear target.',actions:[],confidence:'none'};
  if(body.prompt.includes('click-shaped'))return {...high,guide:{...high.guide,kind:'click'}};
  if(body.prompt.includes('slow'))return new Promise(resolve=>{releaseSlow=()=>resolve(high);});
  return high;
 }
});
server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.SKYDIVE_TEST_CHROMIUM?{executablePath:process.env.SKYDIVE_TEST_CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1100,height:720}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({image})=>{
  window.__calls=[];
  window.__say=text=>{window.__lastPhrase=text;window.dispatchEvent(new CustomEvent('sky-voice',{detail:{event:'phrase',session:window.__session,text}}));};
  // Fake WKWebView bridge. Every native effect is an in-memory receipt only.
  window.webkit={messageHandlers:{skydive:{postMessage:async body=>{
   window.__calls.push({...body});
   switch(body.op){
    case 'voiceStart':window.__session=body.session;return {ready:true,access:true};
    case 'voiceStop':window.__session='';return {ok:true};
    case 'liveStart':return {ok:true};
    case 'liveFrame':return body.sequence===1?{sequence:1}:{sequence:1,image};
    case 'liveSnapshot':{
      const source=window.__lastPhrase?.includes('local ax label')?'ax':window.__lastPhrase?.includes('local ocr label')?'ocr':null;
      return source?{image,token:'local-'+source+'-token',app:'Synthetic',localPoint:{x:.3,y:.7,label:'local '+source+' label',source}}:{image,token:'test-one-use-token',app:'Synthetic'};
    }
    case 'liveTarget':return {app:'Synthetic',token:'review-only-token'};
    case 'livePoint':return {message:'Mock moved. No click.'};
    case 'accessibility':return {ready:true};
    default:return {ok:true};
   }
  }}}};
 },{image});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 const liveButton=page.getByRole('button',{name:'Live Assist',exact:true});
 await liveButton.waitFor();
 await page.waitForFunction(()=>document.body.innerText.includes('Connected via Codex'),null,{timeout:5000});
 assert.equal(await liveButton.count(),1);
 await liveButton.click();
 await page.waitForFunction(()=>window.__session&&window.__calls.some(c=>c.op==='liveFrame'));
 await page.getByText('Listening',{exact:true}).waitFor();
 // No provider calls are made by simply opting into the local preview.
 await page.waitForTimeout(1000);
 assert.equal(requested.length,0);
 const startup=await page.evaluate(()=>window.__calls.map(c=>c.op));
 assert.ok(startup.indexOf('liveStart')<startup.indexOf('voiceStart'));
 const say=text=>page.evaluate(text=>window.__say(text),text);
 await say('tell me a joke');
 await page.getByText('Ordinary answer.',{exact:true}).waitFor();
 assert.equal(requested.length,1);
 assert.equal(requested[0].image,undefined,'ordinary question sent a screenshot');
 await say('click the Search box');
 await page.getByText(/Say “point to the Search box”/).waitFor();
 assert.equal(requested.length,1,'named click must not call Codex');
 assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.op==='livePoint').length),0);
 for (const [index,source,method] of [[1,'ax','Mac accessibility'],[2,'ocr','local screen text recognition']]){
   await say('point to local '+source+' label');
   await page.waitForFunction(index=>window.__calls.filter(c=>c.op==='livePoint').length===index,index);
   await page.getByText('Pointed to local '+source+' label using '+method+'.',{exact:true}).waitFor();
   assert.equal(requested.length,1,'exact local '+source+' target should not call Codex');
   assert.equal(await page.evaluate(index=>window.__calls.filter(c=>c.op==='livePoint')[index-1].token,index),'local-'+source+'-token');
 }
 await say('point to Search');
 await page.waitForFunction(()=>window.__calls.filter(c=>c.op==='livePoint').length===3);
 const point=await page.evaluate(()=>window.__calls.filter(c=>c.op==='livePoint'));
 assert.equal(point.length,3);
 assert.deepEqual({token:point[2].token,kind:point[2].kind,x:point[2].x,y:point[2].y},{token:'test-one-use-token',kind:'point',x:.4,y:.2});
 const pointBody=requested.find(r=>r.mode==='point');
 assert.equal(pointBody.image,image);assert.equal(pointBody.screenConsent,true);assert.deepEqual(pointBody.history,[]);
 await page.waitForFunction(()=>!document.querySelector('button[aria-label="Stop response"]'));
 await say('point to nonexistent target');
 await page.getByText(/Cursor not moved.*No clear target/).waitFor();
 await say('point to click-shaped target');
 for(let i=0;i<70&&!requested.some(r=>r.prompt==='point to click-shaped target');i++)await page.waitForTimeout(50);
 assert.ok(requested.some(r=>r.prompt==='point to click-shaped target'));
 await page.waitForFunction(()=>!document.querySelector('button[aria-label="Stop response"]'));
 await page.waitForTimeout(200);
 assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.op==='livePoint').length),3);
 await say('point to slow target');
 for(let i=0;i<70&&!releaseSlow;i++)await page.waitForTimeout(50);
 assert.ok(releaseSlow,'mock inference did not start');
 await page.getByRole('button',{name:'Stop',exact:true}).click();
 releaseSlow();
 await page.waitForTimeout(300);
 assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.op==='livePoint').length),3);
 const ops=await page.evaluate(()=>window.__calls.map(c=>c.op));
 assert.ok(ops.includes('liveStop')&&ops.includes('voiceStop')&&ops.includes('livePointCancel'));
 assert.ok(!ops.includes('voicePointer'),'mock point path invoked legacy pointer commands');
 assert.deepEqual(errors,[]);
 console.log('PASS: mocked one-button start, zero unsolicited uploads, no ordinary-query frame, named click guidance without input, AX/OCR without Codex, one visual fallback point, unsafe/unclear refusal, stop cancellation. No real screen or OS input.');
}finally{
 if(browser)await browser.close();
 releaseSlow?.();
 server.emit('shutdown');
}
