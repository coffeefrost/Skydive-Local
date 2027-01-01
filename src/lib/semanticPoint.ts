import {pointIntent} from '../../server/point-intent.mjs';
import type {Answer} from './macClient';

type NativePoint={x:number,y:number,label?:string,source?:'ax'|'ocr'};
export type VisualSnapshot={image?:string,token?:string,app?:string,localPoint?:NativePoint};
export type PointSource='ax'|'ocr'|'local'|'codex';
export type PointResult={answer:Answer,source:'local'|'chat',pointed:boolean,pointSource?:PointSource,elapsedMs:number};
type Options={
  prompt:string,signal:AbortSignal,current:()=>boolean,connected:boolean,
  snapshot:()=>Promise<VisualSnapshot>,
  ask:(prompt:string,signal:AbortSignal,image:string)=>Promise<Answer>,
  move:(token:string,x:number,y:number)=>Promise<unknown>,
  cancel?:(token:string)=>Promise<unknown>,
  now?:()=>number,
};
const validXY=(p:{x?:number,y?:number}|undefined):p is {x:number,y:number}=>!!p&&
  typeof p.x==='number'&&typeof p.y==='number'&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
const safeLabel=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim().slice(0,80):'the requested target';

// Pure orchestration, with the native bridge and model injected by the UI.
// Only a finalized native spoken point can mint its own one-use token. The
// bridge independently verifies target freshness / geometry / session at move.
// Our cancellation check surrounds every asynchronous boundary as well.
export async function performSemanticPoint(options:Options):Promise<PointResult> {
  const {prompt,signal,current,connected,snapshot,ask,move}=options;
  const now=options.now??(()=>performance.now());
  const started=now();
  const elapsed=()=>Math.max(0,Math.round(now()-started));
  const check=()=>{if(signal.aborted||!current())throw new Error('Stopped.')};
  const fail=(answer:string,source:'local'|'chat'='local'):PointResult=>({answer:{answer,actions:[]},source,pointed:false,elapsedMs:elapsed()});
  check();
  if(!pointIntent(prompt))throw new Error('Only an explicit point request can move the cursor.');
  const fresh=await snapshot();
  const token=typeof fresh?.token==='string'&&fresh.token?fresh.token:undefined;
  let consumed=false;
  try{
    check();
    if(!token)throw new Error('Could not bind that spoken point to the current screen. Repeat “point to…”');
    const p=fresh.localPoint;
    if(p!==undefined&&!validXY(p))throw new Error('Local target was invalid. Repeat your point request.');
    if(validXY(p)){
      const label=safeLabel(p.label);
      const pointSource:PointSource=p.source==='ax'||p.source==='ocr'?p.source:'local';
      await move(token,p.x,p.y);consumed=true;
      check();
      const method=pointSource==='ax'?'Mac accessibility':pointSource==='ocr'?'local screen text recognition':'local screen recognition';
      return {answer:{answer:'Pointed to '+label+' using '+method+'.',actions:[],guide:{kind:'point',x:p.x,y:p.y,label,text:''}},source:'local',pointed:true,pointSource,elapsedMs:elapsed()};
    }
    if(!connected)return fail('No unambiguous local target found. ChatGPT is disconnected; try a visible label or check Connection.');
    if(typeof fresh.image!=='string'||!fresh.image.startsWith('data:image/jpeg;base64,'))throw new Error('Waiting for a fresh screen image. Repeat your request when ready.');
    check();
    // Only this explicit point sends its one fresh frame; never send prior history.
    const answer=await ask(prompt,signal,fresh.image);
    check();
    const g=answer?.guide;
    if(answer?.confidence!=='high'||!Array.isArray(answer.actions)||answer.actions.length!==0||g?.kind!=='point'||g.text!==''||typeof g.label!=='string'||!g.label.trim()||!validXY(g))
      return fail(typeof answer?.answer==='string'&&answer.answer.trim()?`Cursor not moved. ${answer.answer}`:'No unambiguous target found. Try a more specific visible label.','chat');
    await move(token,g.x,g.y);consumed=true;
    check();
    return {answer:{...answer,actions:[],guide:{...g,label:safeLabel(g.label),text:''}},source:'chat',pointed:true,pointSource:'codex',elapsedMs:elapsed()};
  }finally{
    // A token-specific cancellation cannot revoke a newer spoken request that
    // may already be armed on the native side but not yet delivered to JS.
    if(token&&!consumed&&options.cancel)try{await options.cancel(token)}catch{}
  }
}
