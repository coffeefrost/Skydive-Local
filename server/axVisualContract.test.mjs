import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ax=readFileSync(new URL('../mac/AccessibleGrounding.swift',import.meta.url),'utf8');
const screen=()=>readFileSync(new URL('../mac/LiveScreen.swift',import.meta.url),'utf8');
const section=(src,start,end)=>{
 const begin=src.indexOf(start),finish=src.indexOf(end,begin+start.length);
 assert.ok(begin>=0&&finish>begin,`Required source section absent: ${start}`);
 return src.slice(begin,finish);
};

// Non-macOS static guardrails, separate from synthetic Swift fixtures and
// runtime AX tests. They verify the intended architecture, not macOS behavior.
test('AX grounding remains local, read-only and does not read input values',()=>{
 assert.match(ax,/AXIsProcessTrusted\(\)/);
 assert.doesNotMatch(ax,/AXIsProcessTrustedWithOptions|AXUIElementPerformAction|AXUIElementSetAttributeValue|CGWarpMouseCursorPosition|CGEvent\(|URLSession|FileManager|Data\(contentsOf:|\.write\(/);
 assert.doesNotMatch(ax,/kAXValueAttribute/);
 const guard=section(ax,'static func mayReadLabels(','static func labels(');
 assert.match(guard,/subrole != "AXSecureTextField"/);
 assert.match(guard,/subrole != "AXPasswordField"/);
 const labels=section(ax,'static func labels(','#if canImport(ApplicationServices)');
 assert.match(labels,/guard mayReadLabels\(/);
 assert.match(labels,/\[title, description\]/);
 const reads=section(ax,'private static func accessibleLabels(','private static func elementValue(');
 const allow=reads.indexOf('guard mayReadLabels('),metadata=reads.indexOf('attributes(element, [titleName, descriptionName]');
 assert.ok(allow>=0&&metadata>allow);
});
test('AX lookup is focused-window-only, bounded and checks visible hit ownership',()=>{
 assert.match(ax,/maxNodes\s*=\s*220/);
 assert.match(ax,/maxDepth\s*=\s*18/);
 assert.match(ax,/maxDuration[^\n]+0\.65/);
 assert.match(ax,/maxDuration\s*<=\s*1/);
 assert.match(ax,/AXUIElementSetMessagingTimeout/);
 assert.match(ax,/frontmost\(app,\s*budget:\s*budget\)/);
 assert.match(ax,/kAXFrontmostAttribute/);
 assert.match(ax,/kAXFocusedWindowAttribute/);
 assert.match(ax,/AXUIElementCopyElementAtPosition/);
 assert.match(ax,/CFEqual\(currentWindow,\s*window\)/);
 assert.match(ax,/frame\(targetElement,\s*budget:\s*budget\)\s*==\s*targetBounds/);
});
test('AX and OCR exact-label paths refuse ambiguity and preserve coordinate bounds',()=>{
 const selection=section(ax,'static func select(','#if canImport(ApplicationServices)');
 assert.match(selection,/matches\.count\s*==\s*1/);
 assert.match(selection,/exact\.allSatisfy/);
 const normalization=section(ax,'static func normalized(','static func select(');
 assert.match(normalization,/window\.contains\(bounds\)/);
 assert.match(normalization,/display\.contains\(bounds\)/);
 assert.match(normalization,/x > 0, y > 0, x < 1, y < 1/);
});

test('native resolution orders focused AX before OCR and shares one outer deadline',()=>{
 const source=screen();
 const snapshot=section(source,'func snapshot(','private func startOCR(');
 const ocr=section(source,'private func startOCR(','private func completeSnapshot(');
 const axLookup=snapshot.indexOf('AccessibleGrounding.find('),ocrFallback=snapshot.indexOf('self.startOCR(');
 assert.ok(axLookup>=0&&ocrFallback>axLookup);
 assert.match(snapshot,/let canUseAX = front != own && AXIsProcessTrusted\(\)/);
 assert.match(snapshot,/axBudget = min\(0\.65,attempt\.remaining\(\)\)/);
 assert.match(ocr,/attempt\.remaining\(\) >= 0\.3/);
 assert.match(ocr,/LocalGrounding.find\(/);
 assert.equal((source.match(/deadline:\.now\(\)\+3\.5/g)||[]).length,1);
 assert.match(snapshot,/attempt\.cancel\(\)/);
 assert.match(snapshot,/self\?\.completeSnapshot\(ticketID,match:nil\)/);
 assert.doesNotMatch(ocr,/asyncAfter|GroundingAttempt\(\)/);
});
test('independent AX/OCR lanes skip occupied stages rather than queueing abandoned work',()=>{
 const source=screen();
 const snapshot=section(source,'func snapshot(','private func startOCR(');
 const ocr=section(source,'private func startOCR(','private func completeSnapshot(');
 assert.match(source,/private var axJob: UUID\?/);
 assert.match(source,/private var ocrJob: UUID\?/);
 assert.match(source,/private let axQueue = DispatchQueue\(label:"local.skydive.ax-grounding"/);
 assert.match(source,/private let ocrQueue = DispatchQueue\(label:"local.skydive.ocr-grounding"/);
 assert.match(snapshot,/guard \(canUseAX && axJob == nil\) \|\| \(ocrJob == nil/);
 assert.match(snapshot,/if canUseAX, axJob == nil \{[\s\S]*?axJob = job[\s\S]*?axQueue.async/);
 assert.match(ocr,/guard ocrJob == nil[\s\S]*?completeSnapshot\(token,match:nil\);return[\s\S]*?ocrJob = job[\s\S]*?ocrQueue.async/);
 // Busy OCR must not reserve the independent AX slot. A slow lane releases
 // only when its own synchronous work finishes, not on global cancellation.
 const cancel=section(source,'func cancelPoint()','func stop(');
 assert.doesNotMatch(cancel,/axJob\s*=|ocrJob\s*=/);
 const complete=section(source,'private func completeSnapshot(','private func coordinate(');
 assert.doesNotMatch(complete,/axJob\s*=|ocrJob\s*=/);
});
test('stale stage completions release only their lane and cannot clear a newer token',()=>{
 const source=screen();
 const snapshot=section(source,'func snapshot(','private func startOCR(');
 const ocr=section(source,'private func startOCR(','private func completeSnapshot(');
 assert.match(snapshot,/guard let self, self\.axJob == job else \{return\}[\s\S]*?self\.axJob = nil[\s\S]*?guard self\.pendingSnapshot\?\.token == ticketID, self\.groundingAttempt === attempt,[\s\S]*?attempt\.remaining\(\) > 0 else \{return\}[\s\S]*?self\.completeSnapshot/);
 assert.match(ocr,/guard let self, self\.ocrJob == job else \{return\}[\s\S]*?self\.ocrJob = nil[\s\S]*?guard self\.pendingSnapshot\?\.token == token, self\.groundingAttempt === attempt,[\s\S]*?attempt\.remaining\(\) > 0 else \{return\}[\s\S]*?self\.completeSnapshot/);
 assert.match(ocr,/guard pendingSnapshot\?\.token == token, groundingAttempt === attempt else \{return\}/);
 const complete=section(source,'private func completeSnapshot(','private func coordinate(');
 const tokenGuard=complete.indexOf('pending.token == token');
 assert.ok(tokenGuard>=0&&tokenGuard<complete.indexOf('pendingSnapshot = nil'));
 assert.ok(tokenGuard<complete.indexOf('groundingAttempt?.cancel()'));
 assert.ok(tokenGuard<complete.indexOf('groundingAttempt = nil'));
});
test('native local hint is published only against same reserved target and bound coordinate',()=>{
 const source=screen();
 const complete=section(source,'private func completeSnapshot(','private func coordinate(');
 for(const check of ['pending.token == token','ticket.token == token','ticket.captureID == session','ticket.display == Display()','ticket.frontPID','unchanged(','visibleTarget(','same.pid == ticket.frontPID','reservation?.localPoint = point'])assert.ok(complete.includes(check),check);
 assert.match(complete,/source":match\.source/);
 const consume=section(source,'func consumePoint(','func pointStillValid(');
 assert.match(consume,/if let local = ticket.localPoint/);
 assert.match(consume,/abs\(Double\(x\)-local\.x\)/);
 assert.match(consume,/abs\(Double\(y\)-local\.y\)/);
});
test('native cancellation clears outstanding local resolution and its ticket',()=>{
 const cancel=section(screen(),'func cancelPoint(','func stop(');
 assert.match(cancel,/reservation = nil/);
 assert.match(cancel,/groundingAttempt\?\.cancel\(\)/);
 assert.match(cancel,/pendingSnapshot = nil/);
 assert.match(cancel,/pending\?\.reply\(nil,/);
});

test('token-specific cancellation ignores stale tokens before changing native state',()=>{
 const cancel=section(screen(),'func cancelPoint(token: String)','func stop(');
 assert.match(cancel,/guard reservation\?\.token == token else \{return\}/);
 assert.ok(cancel.indexOf('reservation?.token == token')<cancel.indexOf('cancelPoint()'));
});
