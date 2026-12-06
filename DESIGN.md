# Aside Remote — Mobile Conversation UI

Aside uses a restrained, monochrome conversation interface whose values follow the Claude web app (claude.ai, design system color v2, measured December 2026). UI copy is English. Existing conversation content keeps its original language.

## Reference and layout

- Current reference: claude.ai Chat and Code (measured 2026-12-06 from computed styles at 1440 and 390 widths). Neutral surfaces, a three-step text opacity ladder, user-only bubbles, plain responses with a Latin serif face, and a 14px composer with an inset 1px ring. No Claude logo, name, or spark mark is used; the clay brand color is not used.
- Earlier reference (until 2026-12): ChatGPT for iOS 1.2026.272.
- Mobile: a full-height conversation with a 60px header, independently scrolling messages, and an anchored composer. The conversation drawer opens modally below 821px.
- Desktop: a 288px conversation sidebar and the same conversation surface. Text is bounded to 736px and the composer to 768px.
- Browser and settings open in accessible dialogs, presented as bottom sheets on phones. Browser captures preserve their source colors and aspect ratio. Conversation deletion requires explicit confirmation and remains blocked during a run.
- Browser tab lists update automatically after a two-second delay between completed requests. Selected previews use a one-second delay, visible thumbnails ten seconds, and connection settings five seconds. Requests never overlap within a refresh loop, time out after sixty seconds, and retry automatically. Returning to the app or reconnecting the network triggers an immediate update. No refresh or pause controls are shown; hidden screens stop polling. Closed and sleeping tabs follow the latest tab list rather than stale selection data.
- The visible viewport controls shell height so the composer stays above a mobile keyboard. Safe-area insets cover the header, composer, and drawers.
- Home-screen apps render the canvas beneath the iOS status bar. Theme changes update the page background, color scheme, and browser theme color together so the status bar follows the selected appearance.

## Tokens and typography

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | `#ffffff` | `#191919` |
| Surface (code, notices) / sidebar | `#f9f9f9` / `#fafafa` | `#1f1f1f` |
| Composer | `#ffffff` + inset ring 12% | `#303030` + inset ring 8% |
| User bubble | ink 5% | white 6% |
| Text / muted / faint | `#1a1a1a` / ink 60% / ink 47% | `#ededed` / white 57% / white 40% |
| Border / line / hover / fill | ink 8% / 12% / 5% / 5% | white 7% / 12% / 7.5% / 15% |
| Link / focus ring | `#1757ac` / `#257de0` | `#6aabf1` |
| Primary (send, New) | `#191919` on `#fff` | `#efefef` on `#191919` |
| Radius | 4 inline code · 6 small buttons · 8 rows, buttons, code blocks · 12 bubbles, cards · 14 composer · 16 sheets | same |

Wanted Sans is the UI typeface and loads through the same-origin proxy. Responses use Source Serif 4 for Latin text and fall back to Wanted Sans for Hangul (the Google CSS has no Hangul range), which matches how claude.ai responses render on a Mac. Code uses bundled D2Coding at 1.6 line height. Responses use 15px / 1.65 (Claude uses 1.4; mixed Hangul needs more), user messages 15px / 1.55, the header title 15px weight 500. Inputs scale with the text-size setting.

`web/src/tokens.stylex.ts` defines `tokens` (colors), `radius` and `elevation`; component styles use them instead of literal values. `tests/unit/contrast.test.mjs` keeps text, muted and faint text at AA contrast on every surface of every preset.

`global.css` owns the light/dark color values, reset, and Markdown descendant rules. `web/src/tokens.stylex.ts` exposes these colors and typography to component styles. StyleX extracts component styles at build time.

Settings → Appearance exposes a Dark mode switch and text sizes from 100% to 200%. Text uses relative units so this preference scales conversation content, controls, and code. Light is the default; an explicit choice persists in browser storage and applies before React mounts. The theme covers conversations, drawers, dialogs, code highlighting, and toasts. Images, browser captures, and rendered diagrams retain their source colors; diagrams use a light backing for contrast.

## Controls and states

- Outline icons use Lucide with consistent rounded strokes, usually 1.8px. The menu uses two horizontal lines; the new-chat control uses a square and pencil. The black send control has a white upward arrow. During a response, an empty composer shows Stop; entering a follow-up exposes a queue arrow alongside Stop.
- Follow-ups appear as right-aligned user bubbles inside the conversation, with a queue icon, Queued label, and ellipsis menu. The menu shows Edit message, Steer instead, and Cancel message; an idle response uses Send now instead of Steer instead. Editing holds delivery until Save or Cancel. There is one editor at a time, and the composer has no separate steering control or queue cards.
- Existing conversations expose an ellipsis button in the toolbar. Its session sheet shows the title, session ID, and canonical conversation link, with actions to share the session or copy its link or ID. Sharing uses the device share sheet when available and copies the title, ID, and link otherwise. Canceling device sharing leaves the session sheet available. Links retain the server's existing authentication requirements; sharing does not publish a conversation or include an access token. Unsaved new conversations have no session menu.
- No ornamental sparkles, robot marks, promotional cards, or artificial metrics appear in the interface.
- Buttons expose accessible names. Keyboard focus shows a 2px focus-color outline; pointer focus does not. Scrollable conversation, code, and table regions support keyboard navigation. Dialogs trap focus and support Escape. Motion animates the sheet, drawer, backdrop, toast, attachment, and button transitions. Phone sheets close by dragging their handle downward; content scrolling does not start a drag. Exiting dialogs keep their native focus trap until the transition ends and restore focus to a connected trigger. Reduced-motion settings disable smooth scrolling and dragging and shorten opacity transitions.
- General text and URLs wrap at any character. Tables and fenced code scroll within their own region and do not widen the app.
- Auto-scroll follows incoming content while the reader is near the bottom. Scrolling upward preserves the reading position and shows a jump-to-latest control. Sending a new message returns to the latest turn.
- Attachments show upload state, can be removed, and remain recoverable when a response fails to start. Resized PNG/WebP images preserve transparency; GIF files keep their animation.
- Settings → Notifications requests native notification permission only from an explicit Enable notifications click. iOS browser tabs show Home Screen installation instructions instead. An installed app uses a stable manifest ID and a root service worker. Permission and an existing subscription restore without another prompt; turning notifications off unsubscribes this device.
- Completion and failure notifications use encrypted Web Push with persistent VAPID signing keys. Each device reports foreground visibility and focus through a short, renewable lease; the server excludes focused devices, while expired leases cannot suppress alerts indefinitely. Every received push shows a visible notification, including a declarative fallback for newer Safari. Notification clicks open the matching conversation. Stopped runs do not notify, expired subscriptions are removed, and notification failures do not block the response. Lock-screen alerts show the completed assistant answer, preserving the conversation language and removing citation wrapper tags. Long previews are truncated to fit the full UTF-8 payload. Failed or empty answers use fixed English fallback copy. CLI diagnostics are never used as the answer preview.
- Toasts report copy, authentication, upload, deletion, and connection errors. Remote errors map to fixed, actionable messages; CLI output, update notices, account details, and unknown exception text remain outside the UI. Up to three cards form a stack, with each message limited to three visible lines. Success notices expire after three seconds and errors after six seconds; either can be dismissed sooner. Errors never erase the user's draft. Settings confirms browser connectivity with a fresh tab query rather than process liveness.
- Answer citations appear as numbered source links using source metadata from the original tool result. Citation tags remain literal inside code examples; unresolved references preserve their body without inventing a URL. Copies include readable Markdown links instead of internal XML tags.

## Conversation lifecycle

Explicitly opening a conversation persists its ID. Initial load restores the saved conversation, including when a browser/settings panel is open; without a saved selection it opens the latest conversation. Explicit New chat persists the empty conversation choice until a message creates a session or the user selects an existing conversation.

The drawer orders conversations by the last user or assistant message timestamp, newest first, with the session ID as a stable tie-breaker. Opening a conversation, changing daemon metadata, or touching its log file does not promote it. Incoming messages update the order immediately; older list responses cannot undo newer message activity. Date groups and pagination use this same activity time, including equal-time page boundaries. Aside 2.0 conversations use their latest run's start or finish time, whichever is later, because reading or renaming a conversation changes its update time. Aside 1.x conversations with a `messages.jsonl` log fall back to the log's modification time when no message has a timestamp. A conversation with no run yet uses its update time.

Conversation lists also synchronize automatically every five seconds while the app is visible, and immediately when it becomes visible again or the network reconnects. Automatic retry failures do not generate repeated toasts. The sidebar has no refresh control.

Each send has a request ID. Late responses cannot reselect a conversation after navigation. The bridge keeps a bounded request-status registry so reconnecting clients can recover a delivery without sending the prompt twice. Reconnection reloads canonical messages before subscribing to the stream. Polling also recovers completion when a stream event is missed.

The bridge persists follow-up queues per conversation and delivers them in insertion order after the current response ends. Queues synchronize across clients through events and automatic polling. Stop pauses automatic delivery without removing queued messages; Resume continues it. Editing renews a delivery hold while the editor is open. Failed or interrupted delivery stays visible for recovery, and accepted message IDs prevent duplicate delivery. Steering uses Aside's native running-session input rather than stopping and restarting the response.

The bridge reads Aside CLI raw `text_delta` events through its hidden `--log-dump` option and sends cumulative `msg.delta` snapshots before execution finishes. These are real response fragments, with no simulated typing of saved messages. Each snapshot identifies its session, run, assistant stream, revision, and numeric timestamp or response ID. A finalized canonical message replaces the matching live answer; late snapshots cannot duplicate it. Reconnection receives the latest snapshot, and stopping a run also rejects later frames from that run. The temporary dump has owner-only permissions and is removed when execution ends.

## Verification

Use the production build as well as the development server. Verify 320px, 375px, 390px, 430px, desktop, and short landscape viewports. Exercise new conversations, continuation, restored selections, search, drawer navigation, browser preview, long draft input, long unbroken responses, tables/code, disclosure state, copy feedback, attachment removal, and confirmation cancellation.
