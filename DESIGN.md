# CCIS Mentor chat

The user supplied TUFFUI AIChat and CodingAgent as the visual and structural authority. This is an Operate surface, built directly in code using those screens and their actual dependencies. Dark mode is the default, with a saved light/dark theme switch available from each screen's own header. Match TUFFUI's neutral charcoal surfaces, silver primary controls, small blue accents, and compact header. The composition is the supplied history sidebar, a single conversation scroll, and the pinned composer; the agent uses the supplied split conversation/work panel. Avoid adding marketing sections or fabricated demo replies.

Do not wrap the screens in a second navigation bar, a full-width status strip, or a persistent page footer. Workspace navigation lives in the sidebar and compact screen actions. Connection status and approach controls sit under the composer. File controls belong inside the work panel. Honor both dark and light tokens throughout error, Markdown, editor, and empty states.

Preserve keyboard behavior and reduced-motion support. Add focus trapping to the mobile history drawer. Empty, connecting, streaming, stopped, unavailable, and retry states must be explicit. Long code scrolls horizontally inside its block, without overflowing the page. Context usage is shown only when returned by the backend; estimates are identified.

Use **AI Mentor** for the assistant's display name, without quantization or model identifiers in the screen. The official CodeHub double-C mark is the sidebar identity, assistant avatar, and favicon, copied from the existing platform assets. The Thinking switch lives inside the composer action row; do not restore a separate Brief approach control.

The first-visit Turnstile screen uses the same neutral surfaces, theme and CodeHub
mark. Keep it quiet and focused: a short explanation, the Managed Cloudflare widget,
clear loading/retry states and privacy link. Verification covers both routes and
reuses an eight-hour HttpOnly cookie. Never replace real verification with a timed
animation or expose server secrets in the browser.
