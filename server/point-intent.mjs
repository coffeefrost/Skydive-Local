// The same bounded intent classifier is bundled into the UI and used by the
// local server. It selects a *pointer-only* model request; it never executes.
export function pointIntent(raw) {
  if (typeof raw !== 'string' || raw.length < 3 || raw.length > 512 ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(raw)) return false;
  const request = raw.trim().replace(/^(?:hey\s+)?sky\s*dive(?:\s*[,!:])?\s+/i,'')
    .replace(/^(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i,'')
    .replace(/[.!?]+$/,'').replace(/\s+please$/i,'').trim();
  // Do not repurpose a click, type, scroll, negated or general chat request.
  // A visible destination is required. The model must still resolve ambiguity.
  const forms = [
    /^point\s+(?:at|to)\s+(.+)$/i,
    /^move\s+(?:(?:the|my)\s+)?(?:cursor|mouse|pointer)\s+(?:to|over|onto)\s+(.+)$/i,
    /^put\s+(?:(?:the|my)\s+)?(?:cursor|mouse|pointer)\s+(?:on|over|onto)\s+(.+)$/i,
    /^hover\s+(?:over|on)\s+(.+)$/i,
    /^show\s+me\s+where\s+(.+)\s+(?:is|are)$/i,
  ];
  const match = forms.map(form=>request.match(form)).find(Boolean);
  // Compound instructions could be misinterpreted as consent to another act.
  return !!match && /[\p{L}\p{N}]/u.test(match[1]) &&
    !/[;\u2022]|\b(?:and then|then)\b|\band\s+(?:click|type|scroll|open|delete|submit|send|enter|press)\b/i.test(match[1]);
}
