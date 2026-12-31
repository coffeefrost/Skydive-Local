import {BookOpen, ChevronRight, Command, Gauge, Layers, MessageCircle, MonitorPlay, PanelsTopLeft, ShieldCheck, SlidersHorizontal, Sparkles, Workflow} from 'lucide-react';
import type {AppView} from '../lib/types';
import type {Connection} from '../lib/macClient';

const items = [
  ['assistant','Assistant',MessageCircle],
  ['mac','Mac actions',PanelsTopLeft],
  ['settings','Connection',SlidersHorizontal],
  ['workspace','Simulator',MonitorPlay],
  ['connect','AI plans',Sparkles],
  ['workflows','Workflows',Workflow],
  ['safety','Safety rules',ShieldCheck],
  ['benchmarks','Benchmarks',Gauge],
] as const;

export function TopBar({activeView,onSelectView,connection}:{activeView:AppView,onSelectView:(view:AppView)=>void,connection:Connection|null}){
 const links = items.map(([key,label,Icon])=>
  <button key={key} aria-current={activeView===key?'page':undefined} title={label} aria-label={label} onClick={()=>onSelectView(key)}>
    <Icon size={18} strokeWidth={1.75}/><span>{label}</span>
  </button>);
 return <aside className="sky-nav">
   <button className="sky-logo" onClick={()=>onSelectView('assistant')} aria-label="Skydive Local home">
     <img src="/icon.svg" alt="" width="34" height="34"/><span>Skydive <em>Local</em></span>
   </button>
   <nav aria-label="Main">{links.slice(0,3)}<div className="nav-caption">Practice desktop</div>{links.slice(3)}</nav>
   <button className="nav-account" onClick={()=>onSelectView('settings')} title="Connection settings">
     <i className={connection?.connected?'is-online':''}/><div><strong>{connection?.connected?'ChatGPT':'Local mode'}</strong><span>{connection?.connected?'Connected via Codex':connection?'On this Mac':'Checking connection'}</span></div>
     <ChevronRight size={15}/>
   </button>
 </aside>
}
