import {pointIntent} from '../../server/point-intent.mjs';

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
