import {pointIntent} from '../../server/point-intent.mjs';
export {pointIntent};
export type Entry = {id:string,label:string,description:string,group:'Apps'|'Folders'|'Notes'};
export type Connection = {connected:boolean,reason?:string,catalog:Entry[]};
export type Guide = {kind:'point'|'click'|'scrollUp'|'scrollDown'|'type',label:string,x:number,y:number,text:string};
export type Answer = {guide?:Guide,answer:string,actions:string[],confidence?:'high'|'low'|'none'};
export type Provider = 'chat'|'local';
export type History = {role:'user'|'assistant',text:string}[];
async function fetchLocal<T>(path:string, body?:unknown, signal?:AbortSignal):Promise<T> {
  let res:Response;
  try {
    res = await fetch('/api/'+path,{
      method:body ? 'POST':'GET',cache:'no-store',signal,
      headers:{'X-Skydive':'mac',...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    });
  } catch {
    throw new Error(signal?.aborted?'Request stopped.':'Open Skydive Local on your Mac and try again.');
  }
  const data=await res.json().catch(()=>null);
  if (!res.ok || !data) throw new Error(data?.error || 'The Mac service is unavailable. Reopen Skydive Local.');
  return data as T;
}
export const status=()=>fetchLocal<Connection>('status');
export const run=(id:string,text?:string)=>fetchLocal<{message:string}>('action',{id,text,approved:true});
export async function ask(prompt:string,signal:AbortSignal,history:History=[],image?:string,mode:'chat'|'plan'|'point'='chat',screenConsent=false):Promise<Answer> {
  if (mode==='point') {
    if (!screenConsent || history.length!==0 || !image || !pointIntent(prompt))
      throw new Error('Visual pointing requires Live Assist, one current screen frame and an explicit pointer request without chat history.');
    if (signal.aborted) throw new Error('Request stopped.');
    return fetchLocal<Answer>('ask',{mode,prompt,history:[],image,screenConsent:true},signal);
  }
  return fetchLocal<Answer>('ask',{mode,prompt,history,image},signal);
}

export function localReply(prompt:string, catalog:Entry[]):Answer {
  const s=prompt.trim().replace(/[.!?]+$/,'').toLowerCase();
  const apps=catalog.filter(a=>a.group!=='Notes');
  const note=prompt.match(/^(?:save|write|make|create|take)?\s*(?:a )?(?:new )?note\b[\s:,-]+([\s\S]+)$/i);
  if (note && catalog.some(a=>a.id==='save-note')) return {answer:note[1],actions:['save-note']};
  if (/^(?:what(?:'s| is) (?:the )?)?(?:current |today's )?(?:date|time|day|time is it|date today)$/.test(s))
    return {answer:new Date().toLocaleString(undefined,{dateStyle:'full',timeStyle:'short'}),actions:[]};
  const parts=s.replace(/^(?:please )?(?:open|start|launch|show|go to|bring up) (?:my |the )?/,'').split(/\s*(?:,|\band\b|\bthen\b|\+)\s*/).filter(Boolean);
  const ids=parts.map(p=>apps.find(a=>[a.id,a.label.toLowerCase()].includes(p.replace(/^(?:open |launch |show )?(?:the |my )?/,'').replace(/ (?:folder|app)$/,'')))?.id);
  if(ids.length && ids.every(Boolean)) return {answer:'Ready to open on this Mac. Select each item you want to launch.',actions:[...new Set(ids as string[])]};
  if (/^(?:list|show|available|my|what) (?:my )?(?:apps|folders|actions|applications)/.test(s)) return {answer:'Choose an app or folder to open on this Mac.',actions:apps.map(a=>a.id)};
  return {answer:'Local mode understands Mac shortcuts. Try “open Notes and Calendar”, “list apps”, “time” or “save note: Buy coffee”. For other questions, select ChatGPT in the message box.',actions:[]};
}
