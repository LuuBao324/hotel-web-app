# UI/UX Review

Updated: 10 December 2026. Direction: [Serein interface contract](../DESIGN.md).
The pass uses baseline-ui guidance while retaining the existing Vue components,
hotel identity and transactional behavior. No new design dependency is needed.

## Shared layout and payment report

Chrome rendered all 30 routes at 390px and 1366px with fixture APIs, including the signed-in redirect from staff login. Each tested layout fit the viewport. Interaction checks covered the mobile workspace menu, Escape/focus return, navigation between reports, retry feedback and a downloaded payment CSV. These layout checks did not verify the live checkout, identity, chat or payment-provider flows. Shared action styling, route loading feedback and status notices apply across both areas. The workspace uses grouped navigation from 960px up and a labelled disclosure at narrower widths.

## Findings and requested corrections

| Surface                    | Source finding                                                                                           | Correction in this increment                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| All forms                  | Full-width/min-height text-input rules also target native choices; checkbox fixes are scattered          | Separate text and choice controls; consistent compact choices with larger labels                                                              |
| Public home                | Strong editorial direction already exists; small menu target and crowded narrow search need attention    | Retain photography/layout; improve shared menu target, focus and responsive controls                                                          |
| Room detail                | Sticky booking panel needs to fit between header and viewport; long values need safe wrapping            | Keep editorial/booking columns; bounded sticky offset and narrow-screen stacking                                                              |
| Checkout                   | Large marketing heading precedes an already-decided booking; summary loses context on long desktop forms | Task-focused heading and sticky desktop summary; single-column mobile review with summary-first DOM order                                     |
| Private booking management | Repeated large copy competes with verification and booking actions                                       | Compact task heading, readable access steps and consistent action targets; authentication model unchanged                                     |
| Staff sign-in              | Form competes with an oversized second display heading                                                   | Direct sign-in title and calmer form spacing; preserve session uncertainty/recovery                                                           |
| Staff overview             | Marketing-sized heading and disconnected staff links                                                     | Compact task heading plus shared full workspace navigation                                                                                    |
| Staff reservations         | Generic action presentation, dense filters, competing list/detail proportions                            | Named actions retained; clearer review step, bounded master/detail columns, result count, mobile detail/back-to-results view and focus return |
| Staff room types           | Oversized header and inconsistent editor action wrapping                                                 | Shared compact workspace heading and responsive editor/footer rules                                                                           |
| Staff calendar             | Stop-sell checkbox inherits text-input sizing; editor precedes table on mobile                           | Native choice sizing, clear range/apply labels and table-first mobile reading order                                                           |
| Staff physical rooms       | Another local checkbox sizing patch and long field/button rows                                           | Shared choice controls and responsive catalogue/editor primitives                                                                             |
| Staff conversations        | Empty selection is only a small paragraph; transcript/inbox can squeeze narrow columns                   | Clear selection placeholder, wrapping headers, contained inbox and 16px composer                                                              |
| Guest chat widget          | Fixed position lacks safe-area treatment; panel must fit small viewports                                 | Safe-area offsets, bounded panel, clearer close target and focus restoration on hide/Escape; no modal claim or focus trap                     |

## Evidence

Code changes are implemented. Automated verification passed: frontend type checking/production build, all 73 existing client checks, `npm run docs:check -- --self-test` and root formatting. These checks exercise typed API/session/retry behavior and compile Vue/CSS; they do not render or exercise the changed DOM. No new dependencies, API behavior or database changes were introduced. Direct visual acceptance
is blocked: both browser CUA and the desktop helper fail kernel initialization
with OS error 3. No before/after screenshots or visual pass are claimed. After
tooling is restored, inspect 1440px, 1024px, 768px and 390px widths, keyboard focus,
200% zoom, loading/error/empty states, each booking action review and unknown-result
retry. Use disposable local data for write flows; do not alter real guest stays.

## Guest-facing follow-up

The user reported the previous staff UI acceptable locally. The guest pass adds a circular chat launcher, two-sided messages/timestamps, unread replies, retained drafts/history on minimize and a separate end confirmation that keeps the transcript. Acknowledged messages render immediately; uncertain messages retain identity for retry. Home now distinguishes an empty catalogue from no dated availability; room links and search feedback/breadcrumbs have clearer accessible context. [Guest chat](guest-chat.md) records local API/PostgreSQL round-trip evidence and session regression tests. Direct visual and DOM interaction acceptance remains blocked by the browser helper error.

## Realtime browser follow-up — 11 December 2026

Browser tooling recovered. The local app was started with email processors disabled. A real guest widget/staff inbox exchange retained four fictional messages, showed an unread reply while minimized, preserved the transcript on reopening and propagated closure to both views. Staff signed out after verification. A screenshot was visually inspected at desktop and a narrow window; the attempted viewport override did not establish an exact 390px viewport (observed guest viewport 596×678), so that specific mobile acceptance is not claimed. Prior OS error 3 references above describe the earlier blocked pass. Full operational-page/zoom/mobile keyboard acceptance remains open.

## December 13 booking and front desk refresh

Room results follow the search form, before the hotel story. Room cards group capacity and price with the room action. Checkout breadcrumbs retain the selected dates when returning to the room. At the time, the desktop staff workspace used side navigation at 1200px and above, and smaller screens used horizontal navigation. See the current shared layout above. Payment status, staff permissions and guest verification continue to use their existing controls.

Local Compose browser verification on December 13 covered the six-room catalogue, Standard Room detail, guest checkout gate and My reservations gate. At 390px and 1440px each rendered without horizontal overflow. Signed-in Google and VNPAY browser acceptance awaits provider configuration.
