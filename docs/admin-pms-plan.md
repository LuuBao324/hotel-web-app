# Serein Saigon admin and hotel operations plan

**15 December 2026 · Implementation plan**

Serein manages one hotel's work from reservation through departure and reconciliation. This plan covers reception, staff, guests, room operations, services, finance, reporting and the public site. Build one verifiable workflow at a time. [QloApps reference and backlog](qloapps-booking-engine-pms-reference.md#9-admin-capability-backlog) · [Guest experience plan](guest-experience-plan.md)

## Current baseline

`main` has staff sign-in, the sidebar, a daily overview, reservation search, phone and walk-in bookings, a physical-room directory, manual assignment and moves, check-in/out, no-show, dated rates and inventory, payment records and admin-issued password recovery. Guest checkout reserves room-type inventory before a physical room is assigned. Admins can read the employee directory and invite employees through the workspace. The management command remains available for initial provisioning. Current roles are `ADMIN` and `RECEPTIONIST`. The employee editor, permission groups, auto-assignment, customer directory and expanded modules below are planned. [Delivery roadmap](roadmap.md) · [Current API contract](api-contract.md)

## Workspace and list patterns

| Sidebar group | Screens                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| Front desk    | Today, Reservations, New reservation, Room calendar, Unassigned arrivals                  |
| Guests        | Customers, Customer groups, Guest messages                                                |
| Rooms         | Physical rooms, Housekeeping, Maintenance                                                 |
| Sales         | Room catalogue, Rates & inventory, Services, Discounts                                    |
| Finance       | Collections, Refunds, Documents, Reconciliation                                           |
| Reports       | Operations, Revenue, Channels, Exports                                                    |
| Settings      | Employees, Permission groups, Statuses, Languages, Website, Taxes, Import jobs, Audit log |

Show available screens for the employee's group. Counts on Today open the matching filtered queue. Use tables for Reservations, Customers, Employees, room inventory, Services, Discounts and money records. Put the name or reference first, display a few essential columns and give each screen one primary action. Use server-side filtering, sorting and pagination, with active filters in the URL. Move long forms to an editor and secondary details to a row panel, including on mobile. Keep compact child-room rows and one open room operations panel in group reservations.

## Employees and access

1. The Super Admin opens **Employees → New employee**, enters the employee's name and email, and selects a permission group. Validate unique normalized email and create the record in **Pending activation**.
2. Generate an **eight-character random activation code**. Show it once to the Super Admin for private handoff. The employee enters it and verifies the invited email when onboarding remotely. Store a hash, apply expiry and attempt limits, and invalidate the previous code on reissue.
3. The code opens a setup step where the employee chooses a permanent password under the staff password policy. The employee then signs in using normal staff authentication. This preserves the requested eight-character handoff without using it as a reusable workspace password.
4. **Change password** requires the signed-in employee's current password. Deactivation is implemented for active accounts with administrator password confirmation. It revokes refresh sessions and records the administrator and timestamp. Reactivation and permission group changes remain planned.

Use the employee email as the login identifier. If changing it is enabled, verify the current password and the new mailbox before switching the identifier. Keep historical events linked to the stable employee ID.

### Employee self-service password reset

1. At staff sign-in, the employee chooses **Forgot password?** and enters their work email. Show a generic acknowledgement for every address. Send a one-time code to the verified work email of an eligible active staff account.
2. The employee enters the code and sets a new password. Bind the code to the account and the staff-reset purpose, store only its hash, limit requests and attempts, expire it, and consume it atomically with the password update. A replacement code invalidates the previous one.
3. After reset, revoke existing staff sessions and return the employee to normal sign-in. This self-service path applies to all eligible groups, including Super Admin. During rollout, allow existing employees to verify their mailbox while signed in before enabling self-service for their account. Infrastructure recovery covers accounts whose work mailbox is unavailable. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

The email-reset increment is implemented locally and uses `STAFF_RECOVERY_EMAIL_ENABLED`. Local Compose uses the file mailbox under `.local/staff-recovery-mailbox` inside the backend container. Standalone local runs can enable the flag against local PostgreSQL, then read `backend/.local/staff-recovery-mailbox/`. Production requires the RESEND notification channel and a configured sender. Email delivery is scheduled in the web process for this increment. If delivery fails or the process stops, the employee can request a fresh code. Existing access tokens can remain valid until their five-minute expiry after refresh sessions are revoked. A future employee-email editor must clear recovery verification on address changes.

| Permission group | Allowed examples                                                                                              | Denied examples                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Super Admin      | Employees, groups, property configuration and audit. Operational modules as needed.                           | Disabling the last active Super Admin through the normal UI.           |
| Front Desk       | Find/create customers, create desk reservations, assign rooms, check in/out and record permitted collections. | Employee management, tax rules, price publication and refund approval. |
| Revenue Manager  | Publish rates, inventory policies and offers. Read revenue reports.                                           | Employee access and approval of money movement.                        |
| Housekeeping     | Work queue, readiness updates and maintenance requests.                                                       | Guest contact details, pricing, finance and account tools.             |
| Finance          | Ledger, reconciliation, refund approval, documents and permitted finance export.                              | Employee management and reception actions.                             |
| Content Editor   | Draft, preview and publish approved content and translations.                                                 | Private customer records, rates, payments and employee access.         |

Enforce permissions by action on the API, using abilities such as create reservation, assign room, record collection, approve refund, publish content and export customers. Record the actor and changes for employee setup, group edits, recovery and sensitive writes. Map existing roles to compatible groups before enabling the editor. Verify denied API calls and access after group changes for an already signed-in employee.

## Customer-linked reservations and room allocation

**Desk flow.** Open New reservation, choose dates, party and room types, then find an existing customer or create one with name, email and phone in a compact form. Surface likely duplicates. Preserve separate records for the customer, the booking's accepted contact and any verified guest account. Review price, fees, terms, booking source and room-assignment mode before confirming. Use the same authoritative quote, inventory transaction and idempotency rules as guest checkout.

| Assignment mode                              | Business rule                                                                                                                                                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest checkout                               | Confirm room-type capacity first, then enqueue automatic physical-room assignment. Pay-at-hotel triggers it after confirmation, and online payment triggers it after validated confirmation.                                |
| Desk booking with Auto-assign                | Use the same post-confirmation allocator. Show the resulting assignment or the reason a unit remains unassigned.                                                                                                            |
| Desk booking with Choose rooms               | Offer eligible numbered rooms for the full stay. Validate the choice again on save. If selected units are explicitly required for confirmation, any conflict in that choice blocks the atomic booking-and-assignment write. |
| Existing stay or failed automatic allocation | Show unassigned bookings in the arrival queue and room calendar. Permit authorized staff to assign, move or unassign according to stay state, with an audit reason for exceptions.                                          |

Select active units of the reserved type in a stable order, respecting dated maintenance and overlap rules. Apply housekeeping readiness at check-in. Preserve accepted rates. Test concurrent manual and automatic placement, callback replay, all rooms in a mixed stay, a missing eligible unit and a failed mandatory manual choice.

## Editable statuses and languages

**Statuses.** Let an authorized admin create colours, labels, translations, order and notification templates from the UI. Support custom operational statuses for housekeeping and service tasks. A label used for reservations, payments or refunds must map to a stable business state. Its transitions go through the existing action and permission, with predictable inventory and financial effects. Archive labels that are already referenced and keep them readable in history.

**Languages.** Start with **English and Vietnamese**. Add Spanish and French after translated content and email templates are ready. Guests choose a language in the public header and can save it in Account. Employees set an independent workspace language. Localize forms, messages, status labels, dates and CMS content with an English fallback. Keep VND and the property timezone shared across locales. Save the version and locale of accepted policies so the original agreement can still be shown later.

## Complete hotel-service scope

| Module                         | Workflow and acceptance                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customers and CRM              | Search and create customers, show linked stays and permitted notes, manage contact preferences, groups and consent. Staff can select a returning guest and preserve past booking snapshots.                                                                                                                                                                                                                         |
| Front desk calendar            | See assigned reservations, unsold dates, maintenance blocks and unassigned arrivals by room. Open the relevant reservation or task from the calendar.                                                                                                                                                                                                                                                               |
| Housekeeping and maintenance   | Checkout creates cleaning work. Assigned staff mark rooms dirty, cleaning, ready or inspected. Managers schedule repair blocks and resolve conflicts before inventory changes.                                                                                                                                                                                                                                      |
| Catalogue and rates            | Publish room types, photos, amenities and capacity. Version rates, seasonal overrides, stay restrictions and inventory edits. Preview affected dates before applying a batch.                                                                                                                                                                                                                                       |
| Hotel services                 | The catalogue can publish breakfast, transfers and late check-out with a VND price per guest or per stay. Front-desk requests capture a date, quantity and price estimate and support scheduling, fulfillment and cancellation. Guest checkout, lead time, assigned teams and availability remain planned. Guest and desk additions show the same accepted charge. Enforce limits for any capacity-managed service. |
| Discounts, taxes and fees      | Publish effective-dated pricing rules with eligibility, usage limits and breakdown preview. Apply an exact VND server quote and retain the accepted items. Validate property tax configuration before production.                                                                                                                                                                                                   |
| Finance and documents          | Manage charges, money received, balances, refund review and reconciliation separately. Generate allowed receipts, vouchers and invoices after defining document and billing rules. Reconcile a paid cancellation end to end.                                                                                                                                                                                        |
| Reports and statistics         | Define bookings, occupancy, average daily rate, revenue per available room, channel mix, cancellations and outstanding balance. Separate operations counts from revenue and money collected. Validate totals against known fixture stays.                                                                                                                                                                           |
| Import and export              | Start with a physical-room CSV template, validation preview, explicit duplicate handling, apply and batch result. Export filtered inventory, reservations and reports. Restrict and audit private exports.                                                                                                                                                                                                          |
| CMS and public channels        | Draft, preview, translate, publish and revise property highlights, photos, policies, services, offers and SEO. Keep published pages in the existing Vue storefront. Add provider status and external channels as separately verified integrations.                                                                                                                                                                  |
| Guest support and delivery     | Connect conversations to authorized reservation context. Show notification and provider exception statuses with the next action. Retain retry history.                                                                                                                                                                                                                                                              |
| Shift handover and daily close | Surface unresolved arrivals, room incidents, payments without reconciliation and services awaiting fulfillment. Group exceptions by business date and owner, and preserve handover and close history.                                                                                                                                                                                                               |

## Delivery sequence

- [x] **A1. Employee directory.** The ADMIN-only table, role and status filters, and pagination are implemented and verified locally.
- [ ] **A2. Employee activation and self-service recovery.** Invitations and mailbox activation are implemented. The existing work-email reset can be used after activation. Both staff roles can change their own password. Production email acceptance remains open.
- [ ] **A3. Permission groups.** Verify UI visibility and direct API authorization for each sensitive action.
- [ ] **A4. Customer-linked desk reservations.** Find or create a customer and confirm a stay using the shared booking flow.
- [ ] **A5. Room calendar and assignment.** The physical room timeline, unassigned arrivals queue and manual assignment are implemented. Automatic allocation remains planned.
- [ ] **A6. Status and language settings.** Edit labels, publish locale content and preserve valid transitions and historical documents.
- [ ] **A7. Hotel readiness.** Complete departure → clean → readiness and dated maintenance.
- [ ] **A8. Catalogue, services and rate plans.** Carry one published service and a dated rate plan through public and desk checkout.
- [ ] **A9. Taxes, fees and discounts.** Verify an accepted price breakdown across guest checkout, staff detail and audit.
- [ ] **A10. Finance and documents.** Follow a refund from eligibility to settlement and verify the ledger and guest display.
- [ ] **A11. Reporting and data tools.** Deliver metrics, filtered exports and room CSV onboarding with independently checked totals.
- [ ] **A12. Localized CMS and integrations.** Publish a translated page and add each external integration with its own acceptance run.

Commit each completed feature on `main`. Review access after A3, exercise a full hotel stay after A5, and reconcile a booking with extras and a refund after A10. Update the API contract and roadmap when behavior changes, and verify each increment with relevant PostgreSQL checks and browser acceptance.
