import {macCatalog} from '../server/mac.mjs';
import {execFileSync} from 'node:child_process';
const iconFiles = macCatalog().filter(a=>a.group==='Apps').map(({id,label})=>{
 const base=id==='finder'?'/System/Library/CoreServices': ['safari','chatgpt','chrome','word','pages','powerpoint'].includes(id)?'/Applications':'/System/Applications';
 return id+'='+base+'/'+label+'.app';
});
execFileSync('./build/icons',[...iconFiles]);
