import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=name=>readFileSync(new URL('../mac/'+name,import.meta.url),'utf8');
const main=source('main.swift'),screen=source('LiveScreen.swift'),pointer=source('Pointer.swift');
const section=(text,start,end)=>{
 const i=text.indexOf(start),j=text.indexOf(end,i+start.length);
 assert.ok(i>=0&&j>i,`Required native section absent: ${start}`);
 return text.slice(i,j);
};

// Static integration guardrails only: these checks cannot execute macOS APIs,
// prove coordinate accuracy, or verify the permission/capture runtime.
test('native point entry remains one-shot and uses a validated live visual reservation',()=>{
 const point=section(main,'case "livePoint":','case "livePointCancel":');
 assert.match(point,/live\.running/);
 assert.match(point,/voice\.running/);
 assert.match(point,/live\.consumePoint\(/);
 assert.match(point,/pointer\.visualPoint\(/);
 assert.match(point,/pointStillValid\(/);
 const request=section(main,'case "liveSnapshot"','case "livePoint":');
 assert.match(request,/pointArm\s*=\s*nil/);
 assert.match(request,/live\.snapshot\(/);
 assert.doesNotMatch(point,/pointer\.handle\(/);
 const consume=section(screen,'func consumePoint(','func pointStillValid(');
 const tokenGuard=consume.indexOf('body["token"] as? String == ticket.token');
 const clear=consume.indexOf('reservation = nil');
 assert.ok(tokenGuard>=0&&tokenGuard<clear&&clear<consume.indexOf('guard Set(body.keys)'), 'matching reservation consumed before payload checks; stale token cannot evict');
 assert.match(consume.slice(0,clear),/body\["session"\] as\? String == voiceID, voiceID == ticket\.voiceID/);
 assert.doesNotMatch(point,/clearPoint\(\)/,'a stale livePoint rejection cannot globally revoke a newer request');
 const cancelEntry=section(main,'case "livePointCancel":','case "dictate"');
 assert.match(cancelEntry,/if let token = body\["token"\] as\? String \{live\.cancelPoint\(token:token\)\}/);
 assert.match(cancelEntry,/else if body\["token"\] == nil \{clearPoint\(\)\}/);
 for(const check of ['ticket.captureID == session','ticket.display == Display()','AXIsProcessTrusted()','CGPreflightScreenCaptureAccess()','ticket.frontPID','unchanged(','visibleTarget('])
  assert.ok(consume.includes(check),check);
});
test('point-only native movement has no click or keyboard events and bare pointer point is rejected',()=>{
 const movement=section(pointer,'func visualPoint(','private func attr(');
 assert.match(movement,/validate\(\)/);
 assert.match(movement,/buttonsHeld\(\)/);
 assert.match(movement,/move\(next\)/);
 assert.doesNotMatch(movement,/leftMouseDown|rightMouseDown|keyboardEvent|\.click|\.keyDown/);
 const old=section(pointer,'func handle(','var point=');
 assert.match(old,/kind\s*==\s*"point"\s*\{reply\(nil,/);
});
test('native cancellation clears visual point authorization',()=>{
 const clear=section(main,'private func clearPoint()','private func spokenPoint');
 assert.match(clear,/pointArm\s*=\s*nil/);
 assert.match(clear,/live\.cancelPoint\(\)/);
 assert.match(clear,/pointer\.cancelVisual\(\)/);
 const stop=section(screen,'func stop(','private func visibleSurfaces(');
 assert.match(stop,/cancelPoint\(\)/);
 const cancel=section(screen,'func cancelPoint(','func stop(');
 assert.match(cancel,/reservation\s*=\s*nil/);
 assert.match(stop,/session\s*=\s*UUID\(\)/);
 const voice=section(main,'private func voiceEvent(','private let dictation');
 assert.match(voice,/detail\["event"\]\s*==\s*"phrase"/);
 assert.match(voice,/clearPoint\(\)/);
});
