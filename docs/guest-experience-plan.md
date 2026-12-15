# Serein Saigon guest experience plan

**15 December 2026 · Proposed implementation**

Give guests three clear ways to use Serein: explore the hotel, book a stay and manage their account. The public site uses its own editorial layout and shows interactive content when it helps a guest make a decision. The staff roadmap remains linked to the same booking, pricing and customer records. [Product specification](hotel-business-specification.md) · [PMS reference and backlog](qloapps-booking-engine-pms-reference.md#9-admin-capability-backlog)

## Current baseline

- `main` has Home, a six-type room carousel, Rooms & Suites, room detail and At the Hotel. The primary navigation still contains My reservations, and Find your stay goes to the Home search anchor. The current account route combines checkout entry, Google sign-in and a reservation list.
- Anonymous checkout, adult/child occupancy, multi-room checkout, booking access through an emailed link or email code, and payment at the hotel or VNPAY Sandbox are available in the local code. These paths have different authentication and payment requirements.
- Dedicated email sign-in and profile views exist as separate workspace changes outside `main`. Review and reuse them after comparing their routes, session contracts and migrations with `main`. Guest account and guest booking recovery already have different purposes and must continue to authorize access independently.
- Keep the Vue 3, TypeScript, Vue Router and existing styling stack. Use Vue components for layout and interactions, Pinia for shared guest session, local state for UI controls and the existing API client and booking attempt storage for server data and retry state.

## Navigation and screen map

On desktop, the logo links to Home. The middle of the header contains **Rooms & Suites**, **At the Hotel** and **Explore Saigon**. The right side holds one **Account** icon and one **Find your stay** action. On mobile, the account icon stays reachable beside the menu button. The menu exposes the same public destinations. Section links may remain useful inside a page or in the footer.

| Surface                 | Route                                                            | Content and primary action                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                    | `/`                                                              | Hero and quick availability search, room carousel, photo-led amenities and a short local guide preview. Open a room or start a stay search.                                              |
| Rooms & Suites          | `/rooms`                                                         | Full room catalogue with date-aware filters when a stay is selected, capacity, bed setup, amenities and indicative price. Open room details or start room selection.                     |
| Room detail             | `/rooms/:id`                                                     | Image gallery, observable room features, occupancy, availability, price for the stay and booking terms. Check dates or select a room.                                                    |
| At the Hotel            | `/hotel-guide`                                                   | Amenities with relevant photos, guest services and arrival information. Published service prices and availability come from the catalogue once implemented.                              |
| Explore Saigon          | Proposed `/explore`                                              | Curated neighbourhood guide with categories and useful practical details. Places need approved content and optional links to directions.                                                 |
| Find your stay          | Proposed `/stay`                                                 | Open a dedicated search from any public page, pre-fill a selected stay and hand off to the existing room selection and checkout. The Home form can keep its direct search entry.         |
| Sign in                 | Proposed `/account/sign-in`                                      | Google sign-in and one-time email code where configured. Return to the original allowed local page with the selected stay intact.                                                        |
| Account                 | Proposed `/account`                                              | Signed-in landing with next stay, Reservations and Profile links. Show Find a booking and Sign in when no session exists.                                                                |
| Reservations            | `/account/reservations` and `/account/reservations/:id` proposed | Upcoming and in-house first, followed by completed and cancelled stays. Select a reservation to see room lines, party, payment, applicable terms and actions.                            |
| Profile                 | Proposed `/account/profile`                                      | Edit guest name and phone, show verified email and available sign-in methods, and save selected preferences when supported.                                                              |
| Existing booking access | `/my-reservations`, `/booking-access`, `/manage-booking`         | Keep compatibility for existing links and authorized access. Legacy account-list paths may redirect into Account. Email verification and payment return keep their current capabilities. |

The Account trigger uses an accessible person icon and a text name for assistive technology. Signed-out actions are **Sign in** and **Find a booking**. Signed-in actions are **Reservations**, **Profile** and **Sign out**. The menu closes on Escape, restores focus and never displays a guest's email in a shared public header. The account pages carry full labels and display session loading and failure states.

## Guest journeys

### Discover and book

1. Start with dates, adults, children aged 0–11 and room count from Home, Find your stay or a room page.
2. Review results and edit the same search without losing eligible room selections. Show a clear distinction between an indicative nightly amount and a dated stay total.
3. Pick rooms into one cart for up to four rooms. Show each room's party, capacity, facilities and nightly breakdown. Keep the active party and dates visible when navigating back from a detail.
4. Continue without an account or sign in from checkout. Preserve the safe draft and return to the same step after Google or email verification. Requote before confirming after an interruption.
5. Review contact, one accepted price, payment choice and cancellation terms. Read the authoritative booking or payment state after submission. The confirmed page links to the specific reservation when authorized and offers email access for anonymous guests.

### Sign in and maintain a profile

- Google and email codes create a guest session only after the corresponding identity is verified. An emailed reservation lookup code remains a booking-access capability. It does not sign the visitor into an account.
- Edit name and phone in Profile. Treat the verified email as read-only in the first increment. An email-change feature later needs verification of the new address and explicit rules for existing reservations.
- Store contact defaults for future bookings. A profile edit never rewrites accepted reservation contact, price or terms. Optional preferences and marketing consent are separate fields and independent of checkout.

### Forgot password and preferred language

- Guests who sign in with Google or one-time email codes use **Trouble signing in?** to reach the supported sign-in or recovery method. Email-code booking lookup remains a separate booking-access flow.
- If a guest opts into a password credential, place **Forgot password?** on the password sign-in form. Accept an email, respond generically, send a reset link only to the verified mailbox, and consume the expiring token once. Revoke existing account sessions on reset and return the guest to sign-in. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
- Add a language selector in the public header and persist the choice in Account when signed in. Start with English and Vietnamese. Add Spanish and French once the equivalent screens, content, terms and transactional emails are ready. Switching language preserves the cart, dates and active route. [Admin language settings](admin-pms-plan.md#editable-statuses-and-languages)

### Manage a reservation

- Signed-in guests open **Account → Reservations**. Upcoming confirmed stays appear first. In-house and awaiting-payment stays have distinct labels and actions. Expired or cancelled attempts appear in history with their actual status.
- An emailed link opens the existing read-only booking view, or the guest can choose **Account → Find a booking** and verify their email to see eligible reservations. Preserve booking ownership checks on the server and keep cancellation available only through authorized policy checks.
- Reservation details show the booking reference, date range, room lines, occupancy, contact summary, payment state, due amount, payment receipts when available and the accepted cancellation policy. Keep second-order actions in context, such as contacting the hotel or continuing an open attempt. Guest date changes stay with staff under the current policy.

## Dynamic design with the existing Vue stack

| Pattern                                 | Where it helps                                  | Design and verification                                                                                                                                                                                                                   |
| --------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manual photo carousel and photo gallery | Home and room detail                            | Use real or approved property imagery, horizontal swipe, visible previous/next controls and keyboard access. Load critical imagery first and reserve image dimensions to avoid shifting content. Keep autoplay off.                       |
| Selected-stay summary                   | Catalogue, detail and checkout                  | Use a consistent dates/party/room summary with one Edit action. On mobile, an expandable total preserves room for content. Ensure the chat launcher and sticky controls do not overlap.                                                   |
| Dated results and transitions           | Search and room selection                       | Update availability from validated input, preserve usable selections and move focus to the next action when appropriate. Use local loading, no-results and retry states. Announce results without stealing focus.                         |
| Contextual publishing                   | Amenities, local guide and future offers        | Give content a distinct route and a clear reason to interact. One featured gallery, curated guide cards and contextual offers are enough for the first release. Staff publishing and live discount eligibility depend on the PMS modules. |
| Restrained motion                       | Popovers, step changes and interaction feedback | Prefer short opacity or transform transitions. Respect reduced-motion preferences. Use focus and clear status text to make each interaction understandable with motion disabled.                                                          |

Vue and React can both implement these patterns. CSS controls the visual treatment. The component framework coordinates UI state and rendering. The existing Vue stack supports the required layouts, transitions, galleries, routing and responsive controls with the project's current tools.

## Implementation checklist

Each checked item is a separately reviewable increment on `main`, using the existing API and components where possible. Screen or API changes update the screen contract, OpenAPI and roadmap.

| Slice                                        | Requires                                            | Acceptance                                                                                                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ ] G1. Public header and account entry      | Existing public routes                              | Three public destinations and Account remain usable by keyboard and touch. Opening the sign-in and booking-recovery entry keeps the guest on the expected local route.                                                  |
| [ ] G2. Standalone stay search               | Existing stay inputs and booking routes             | Find your stay works from every page. Dates, rooms, adults and children carry to selection. Back/Forward restores valid selection state.                                                                                |
| [ ] G3. Sign-in and shared session           | Review of the uncommitted identity and profile work | Google and enabled email sign-in share one guest session, signed-out and failure states are visible, old checkout resumes, and sign-out removes private account content. Unauthorized return destinations are rejected. |
| [ ] G4. Profile                              | G3                                                  | Name and phone save and prefill new checkout. A past reservation retains its accepted contact. Validation errors preserve edits.                                                                                        |
| [ ] G5. Account reservations and detail      | G3 and existing guest booking access                | Upcoming, in-house, pending and past/cancelled fixtures appear in the right groups. Every detail request requires ownership or existing verified access. Links from email or payment still work.                        |
| [ ] G6. Compare rooms and refine the gallery | G2                                                  | Guest can compare room capacity and amenities, use the gallery from touch and keyboard, and return with dates intact. Available results display a server-derived stay quote.                                            |
| [ ] G7. Hotel guide and Explore Saigon       | Published or approved content                       | Public navigation opens separate destination pages. Images and practical details have accessible labels and loading behavior. Content remains useful on mobile.                                                         |
| [ ] G8. Confirmation and responsive polish   | G2 and G5                                           | Complete anonymous and signed-in multi-room stays, check reopening a pending online payment, and test reduced motion and layout at 390px and 1440px.                                                                    |

Checkpoint after G1–G3: keyboard navigation, route history and sign-in return. Checkpoint after G4–G5: private access, old links and reservation state fixtures. Checkpoint after G6–G8: full guest booking, account and mobile journeys. Build and focused frontend tests run per slice. Authentication and booking changes also get isolated PostgreSQL checks and the API/documentation gate.

- [ ] **G9. Guest recovery.** Verify the supported recovery path for each sign-in method. If password sign-in is enabled, test generic acknowledgement, one-time reset and session revocation.
- [ ] **G10. Public language switching.** Verify browsing, cart, checkout and reservation detail in each released language. Preserve the accepted policy locale.

### Dependencies on the admin plan

| Guest feature                            | Admin delivery that supports it                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| Trustworthy room comparison and search   | Published room types, photos, amenities, capacity and dated prices.                       |
| Bookable extras and visible promotions   | Service catalogue, rate/discount eligibility and one accepted quote with taxes and fees.  |
| Reservation history and guest assistance | Customer directory, support history, staff bookings and protected payment/refund records. |
| Editable home, guide and offers          | Permission-gated content editor with preview, publication and approved imagery.           |

The [Admin and hotel operations plan](admin-pms-plan.md) defines the staff, customer, inventory, finance and CMS increments. The [QloApps backlog](qloapps-booking-engine-pms-reference.md#9-admin-capability-backlog) retains the reference evidence.

## First delivery

Start with G1 and route compatibility, then deliver the guest account and reservation slices before layering further storefront motion or account personalization. Use the next verified increment to measure where guests get stuck, including departure before room selection, checkout recovery and access to a booked stay.
