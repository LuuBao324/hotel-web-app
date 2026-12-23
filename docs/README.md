# Project Documentation

Updated: 10 December 2026. All project documents are English; explanations to the maintainer may be Vietnamese.

## Three primary documents

| Document                                                 | What it answers                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [System architecture](system-design.md)                  | Current technologies/boundaries, context/container/module diagrams, folders, deployment, cache/proxy decisions and scale gates |
| [Technology reference](tech-stack.md)                    | Installed versions, responsibilities, rationale, runtime configuration and actual test/build tools                             |
| [Product specification](hotel-business-specification.md) | User stories, permission matrix, journeys, lifecycle, commercial rules, acceptance criteria and future scope                   |

[Hosted topology (standalone HTML)](system-architecture.html)

## Delivery and integration contracts

- [Roadmap](roadmap.md): checkbox/status board, current focus, evidence, missing work and blockers.
- [API guide and screen matrix](api-contract.md): every implemented routed screen, cross-page widget, local-only action and backend operation.
- [OpenAPI 3.1 document](openapi.json): machine-readable request/response, authentication, permissions, feature gates and screen/use-case links. No Swagger UI route is installed by this document.
- [Database design and ERD](database-design.md): actual tables/keys, immutable agreements, locks and capacity invariants.

## Focused implementation guides

- [Learn Node.js with the service worklist](nodejs-learning-guide.md)

- [Interface contract](../DESIGN.md) and [UI/UX review](ui-ux-review.md)
- [Floating guest chat and retained conversations](guest-chat.md)
- [Realtime chat transport, events and reconnect contract](chat-realtime.md)
- [Payments, immutable fund records and VNPAY Sandbox](payments.md)

- [Deployment](deployment.md)
- [Guest verification and management](guest-booking-access.md)
- [Cancellation walkthrough](booking-cancellation-walkthrough.md)
- [Stay operations](booking-stay-operations.md)
- [Date amendments and agreement history](booking-date-changes.md)
- [Physical-room management](physical-room-management.md)
- [Historical hotel reference review](hotel-reference-review.md)

Current primary documents and code take precedence over historical increment descriptions. Planned features do not imply deployed endpoints. Green code completion does not imply observed production delivery or browser acceptance; those checks have their own roadmap rows. Run `npm run docs:check` from the root before committing contract changes.
