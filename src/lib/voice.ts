import type {Entry} from './macClient';

export type PointerCommand={kind:'move'|'center'|'click'|'double'|'right'|'scroll'|'grid'|'hideGrid'|'zoom'|'type'|'point',cell?:number,dx?:number,dy?:number,lines?:number,text?:string,x?:number,y?:number};
export type Spoken = {op:'end'|'quiet'|'startScreen'|'stopScreen'|'help'|'chat'|'time'|'mute'|'unmute'}|{op:'pointer',action:PointerCommand}|{op:'open',ids:string[]};

const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
function number(v:string):number|undefined {
 v=v.trim().replace(/-/g,' ');
 if(/^\d{1,4}$/.test(v))return Number(v);
 const parts=v.split(/\s+/);
 if(parts.length===1&&small.includes(v))return small.indexOf(v);
 if(v==='one hundred'||v==='a hundred')return 100;
 if(parts.length<=2&&tens.indexOf(parts[0])>=2){
   const unit=parts[1]?small.indexOf(parts[1]):0;
   if(unit>=0&&unit<10)return 10*tens.indexOf(parts[0])+unit;
 }
 return undefined;
}
export function spoken(raw:string,catalog:Entry[]):Spoken{
 const s=raw.toLowerCase().trim().replace(/[.,?!]+$/,'').replace(/^(?:hey )?sky ?dive[, ]+/,'').replace(/^(?:(?:can|could|would) you )?(?:please )?/,'').replace(/ please$/,'');
 const pointer=(action:PointerCommand):Spoken=>({op:'pointer',action});
 if(/^(stop listening|stop voice|stop everything|end (?:the )?(?:voice |live )?session|end voice|goodbye|stop skydive)$/.test(s))return {op:'end'};
 if(/^(stop|cancel|quiet|stop talking|never mind|nevermind|hold on)$/.test(s))return {op:'quiet'};
 if(/^(?:mute|mute replies|mute voice)$/.test(s))return {op:'mute'};
 if(/^(?:unmute|unmute replies|speak replies)$/.test(s))return {op:'unmute'};
 if(/^(?:share (?:my )?screen|start (?:live screen|screen sharing)|watch my screen)$/.test(s))return {op:'startScreen'};
 if(/^(?:stop sharing|stop screen sharing|hide (?:the )?screen)$/.test(s))return {op:'stopScreen'};
 if(/^(?:help|voice commands|what can i say|show commands)$/.test(s))return {op:'help'};
 if(/^(?:what time is it|what is the time|time|what day is it|date)$/.test(s))return {op:'time'};
 if(/^(?:(?:show|open|display) (?:the )?)?(?:mouse )?grid$/.test(s))return pointer({kind:'grid'});
 if(/^(?:hide|close|clear|remove) (?:the )?(?:mouse )?grid$/.test(s))return pointer({kind:'hideGrid'});
 if(/^(?:move (?:the )?(?:cursor |mouse |pointer )?to (?:the )?)?cent(?:er|re)(?: (?:the )?(?:cursor|mouse|pointer|screen))?$/.test(s))return pointer({kind:'center'});
 const match=s.match(/^(double click|right click|click|left click|move to|go to|zoom(?: in)?(?: on)?|grid)(?: (?:on |at )?(?:number |cell )?(.+))?$/);
 if(match){
    const k=match[1];
    const kind=k.startsWith('double')?'double':k==='right click'?'right':k.includes('click')?'click':k.startsWith('zoom')?'zoom':'move';
    if((!match[2]||['here','there','now','it','the mouse'].includes(match[2]))&&k.includes('click'))return pointer({kind});
    const cell=number(match[2]??'');
    if(cell&&cell<=48)return pointer({kind,cell});
 }
 const motion=s.match(/^(move|nudge|scroll|go|mouse|cursor)(?: the)?(?: mouse| cursor| pointer)? (left|right|up|down)(?: (.+?)(?: pixels?| lines?| points?)?)?$/);
 if(motion){
   const [,cmd,dir,amount]=motion;
   const scale=amount==='a little'||amount==='slightly'?10:amount==='a lot'?250:amount?number(amount):cmd==='nudge'?10:cmd==='scroll'?5:85;
   if(!scale||scale>2000)return {op:'chat'};
   if(cmd==='scroll')return /up|down/.test(dir)?pointer({kind:'scroll',lines:(dir==='up'?1:-1)*Math.min(25,scale)}):{op:'chat'};
   return pointer({kind:'move',dx:dir==='left'?-scale:dir==='right'?scale:0,dy:dir==='up'?-scale:dir==='down'?scale:0});
 }
 if(s.startsWith('type ')&&s.length>5) return pointer({kind:'type',text:s.slice(5)});
 const app=s.match(/^(?:open|launch|start|switch to|bring up) (.+)$/);
 if(app){
   const aliases:Record<string,string>={'text edit':'textedit','chat g p t':'chatgpt','chat gp t':'chatgpt','google chrome':'chrome','power point':'powerpoint','my files':'finder','calender':'calendar','the calculator':'calculator','knowts':'notes'};
   const ids=app[1].split(/\s+(?:and then|and|then)\s+/).map(piece=>{
     const key=piece.replace(/^(?:open |launch )?(?:the |my )?/,'').replace(/ (?:app|folder)$/,'');
     return catalog.find(e=>e.group!=='Notes'&&(e.id===(aliases[key]??key)||e.label.toLowerCase()===key))?.id;
   });
   if(ids.every(Boolean)&&ids.length<=4)return {op:'open',ids:[...new Set(ids as string[])]};
 }
 return {op:'chat'};
}
