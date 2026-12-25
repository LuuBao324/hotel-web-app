# Serein Interface Contract

## Direction

Keep the existing ivory/olive hotel identity and approved imagery. Public discovery
uses editorial photography and serif headings. Task screens use the same identity
with compact headings, readable forms and clear action hierarchy. Staff must be
able to find a reservation, understand its current state and perform one reviewed
action without navigating through marketing copy.

## Stack and existing primitives

Vue 3 Composition API/TypeScript, Vue Router, Pinia and Tailwind tooling with the
shared stylesheet `frontend/src/assets/styles/main.css`. Reuse native buttons,
links, inputs, fieldsets, details and the current focused Vue components. Do not
introduce React primitives, animation libraries or another design system for a
polish increment. Review guidance: [baseline-ui](https://github.com/ibelick/ui-skills/blob/main/skills/baseline-ui/SKILL.md), adapted to this established Vue stack.

## Tokens and behavior

- Paper `#fbfaf7`, ink `#243b31`, muted text `#686e64`, line `#dedfd6`, olive `#293e32`.
- Georgia serif for display headings, system sans-serif for forms/navigation, monospace for references.
- Dark olive identifies primary actions; restrained red identifies destructive consequences. State labels always include text.
- Native checkbox/radio controls have a fixed 18px footprint, independent of full-width text inputs. Clickable labels provide the larger touch target.
- Text inputs/selects have a consistent 48–52px minimum height; textareas remain resizable. Use 16px text in form controls to avoid mobile focus zoom.
- Links/buttons retain visible keyboard focus. Interactive controls have a 44px minimum target where possible. Disabled means unavailable, not necessarily loading.
- Group the staff workspace by Front desk, Operations, Reports and Administration. A compact disclosure shows the current destination at narrow widths. Keep role-restricted destinations out of the menu and enforce access at the API.
- Desktop reservation list/detail and catalogue/editor layouts use bounded columns. Narrow screens retain DOM reading order; opening a record focuses its heading, closing returns to its trigger or list heading.
- Errors stay near the affected action; pending/unknown writes preserve their existing key and payload. Visual changes must not weaken explicit acceptance, authorization or retry safety.
- Public checkout and private management prioritize the user's task. Retain security explanations that affect access, cancellation or uncertain results.
- Avoid unsolicited animation. The user-requested composing bubble uses three staggered bouncing dots, with no visible participant label. Keep its status text screen-reader-only and disable animation for reduced-motion preferences. Preserve safe-area spacing for fixed chat controls.
- Guest chat is a circular launcher with a non-modal, two-sided message panel. Minimize retains the conversation/draft, incoming replies have an unread count, confirmed messages remain visible immediately, and explicit closure retains loaded history. Avoid automatic scrolling when a guest is reading older messages.

## Staff reports

Use the compact hierarchy and restrained borders from the [Linear design study](https://getdesign.md/linear.app/design-md) with the Serein palette. Pair a primary date-range action with a secondary export. Keep icons alongside labels, and use tabular numerals for comparison. Keep results visible while loading another range, announce progress and label the displayed dates. Contain narrow table scrolling within a labelled and focusable region.

## Acceptance boundary

Review each routed screen and the cross-page chat widget at desktop and
mobile widths. Source review, type checks, client tests and builds establish
different evidence from browser visual acceptance. Record each separately in
`docs/ui-ux-review.md` and `docs/roadmap.md`; never infer visual success from a build.
