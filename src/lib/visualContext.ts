import {pointIntent} from '../../server/point-intent.mjs';
import {spoken} from './voice';

type NamedClick={command:'click'|'double click'|'right click',target:string,safe:boolean};
function parseNamedClick(raw:string):NamedClick|undefined {
  if(raw.length>512||/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(raw))return;
  if(spoken(raw,[]).op==='pointer')return;
  const text=raw.trim().replace(/^(?:hey\s+)?sky\s*dive(?:\s*[,!:])?\s+/i,'')
    .replace(/^(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i,'')
    .replace(/[.!?]+$/,'').replace(/\s+please$/i,'').trim();
  const match=text.match(/^(?:(double|right|left)\s+)?click\s+(?:on\s+)?(.+)$/i);
  if(!match)return;
  const target=match[2].trim();
  // Bare current-position commands and the legacy numeric grid remain in the
  // existing deterministic local parser; never reclassify them as vision.
  if(!target||/^(?:here|there|now|it|the mouse|the cursor|the pointer|(?:number |cell )?\d{1,4})$/i.test(target))return;
  const command=match[1]?.toLowerCase()==='double'?'double click':match[1]?.toLowerCase()==='right'?'right click':'click';
  const compound=/[;\u2022]|\b(?:and then|then)\b|\band\s+(?:click|type|scroll|open|delete|submit|send|enter|press)\b/i;
  const sensitive=/\b(?:delete|erase|remove|empty trash|purchase|buy|checkout|pay|transfer|send|submit|publish|sign in|log in|password|allow|approve|confirm|install|disable|unsubscribe|grant|permission|security|authorize|reset|agree|accept|cancel subscription|close account|save)\b/i;
  const phrase='point to '+target;
  return {command,target,safe:target.length<=120&&!compound.test(target)&&!sensitive.test(target)&&pointIntent(phrase)};
}

// Convert a single named click to a *spoken suggestion*, never to a native
// operation. The user must issue a new point request and a separate explicit
// current-position click. Consequential or compound requests are review-only.
export function namedClickPointPhrase(raw:string):string|undefined {
  const intent=parseNamedClick(raw);
  return intent?.safe?'point to '+intent.target:undefined;
}
export function namedClickGuidance(raw:string):string|undefined {
  const intent=parseNamedClick(raw);
  if(!intent)return;
  if(!intent.safe)return 'That action needs review. Check the target and choose the action yourself on the screen.';
  return 'Say “point to '+intent.target+'”, then say “'+intent.command+'” if the cursor is correct.';
}

// Live Assist is an opt-in local preview, not permission to send a desktop
// alongside unrelated conversation. Use one frame only for an explicit visual
// request or a clear reference to what is in front of the user.
export function wantsVisualContext(raw:string):boolean {
  if(pointIntent(raw))return true;
  const text=raw.trim().toLowerCase().replace(/[’‘]/g,"'")
    .replace(/^(?:hey\s+)?sky\s*dive(?:\s*[,!:])?\s+/,'')
    .replace(/^(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/,'')
    .replace(/[.!?]+$/,'').replace(/\s+please$/,'');
  if(!text)return false;
  if(/\b(?:on|in|at|from|look at|read)\s+(?:(?:my|the|this|current)\s+)?(?:screen|display|desktop|visible window)\b/.test(text)
     || /\b(?:my|this|current)\s+(?:screen|display|desktop)\b/.test(text)
     || /\b(?:visible|on-screen|onscreen)\s+(?:screen|window|content|text|button|icon|control|page|item)\b/.test(text))return true;
  const control=/\b(?:button|icon|tab|menu|toolbar|checkbox|dialog|pop.?up|cursor|pointer|text field|search box|address bar|dropdown|drop-down|slider|selected item)\b/;
  if(control.test(text)&&/^(?:where(?:'s| is| are)|which|find\s+(?:the|my|this|that)|locate\s+(?:the|my|this|that)|click|press|select|tap|hover|show me|point|read\s+(?:the|my|this|that)|look at\s+(?:the|my|this|that)|scroll)\b/.test(text))return true;
  if(/^(?:(?:double|right|left)\s+)?click\s+(?:on\s+)?(?:the|this|that)\s+\S/.test(text))return true;
  if(/^(?:what(?:'s| is| are)|what do you see|what am i looking at|where(?:'s| is| are)|which one(?: is it)?|read|explain|describe|look at|identify|translate|help me with)\s*(?:(?:this|that)(?:\s+(?:one|thing|here|there|text|page|window|screen|button|icon|message|error|image|popup))?|here|there)?$/.test(text)
    && /\b(?:this|that|here|there)\b|^(?:what do you see|what am i looking at|which one(?: is it)?)$/.test(text))return true;
  return false;
}
