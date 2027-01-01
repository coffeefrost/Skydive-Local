# Supervised, non-sensitive screen fixture

Open `visual-assist-targets.html` directly in a browser. No backend, network,
authentication, or external effects are required. It is not part of the
product UI.

Suggested test:
1. Use the preview app's single Live Assist control. Keep its compact window
   away from this page, make the browser active and say "point to Settings."
   The cursor should land on the unique Settings button without clicking.
2. Say "point to Launch Test." Then use the test page's Toggle duplicate
   control and repeat the request. A conservative local lookup must not pick
   arbitrarily between identical labels. Note if Codex also refuses.
3. Move the target while recognition is pending. A changed/stale target should
   be refused. Stop during pending recognition, and make sure no late movement
   occurs.
4. Say an ordinary conversation question, such as "tell me a joke." No screen
   image should be sent just because Live Assist is active.
5. For harmless click testing, position the cursor first, then say "click."
   The status text changes locally; no real action is submitted.
6. Record target correctness, local/Codex route, refusals and elapsed time
   reported by the app. Record actual microphone-to-motion latency separately
   if measured. Do not infer actual screen-control parity from fixtures alone.

Use no sensitive screens while sharing visual frames. Stop the session before
opening private files or personal messages.
