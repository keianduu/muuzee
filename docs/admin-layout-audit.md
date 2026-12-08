# Admin layout audit — Order 345 representative pattern

## Scope and sources

This audit compares the current Production Admin implementation with Notion `09 Admin Style Guide`, `docs/admin-style-guide.md`, Order 325.x Admin UX decisions, Order 344.1 list performance constraints, and Order 344.5 image-management behavior. Public prototype rules remain out of scope.

Routes reviewed at 1440px were Dashboard, Exhibitions, Venue, Artist, Works, Imports, Acquisition Summary, and Sources. Dashboard, Venue list, and Venue Drawer were also captured at 1024px and 390px before the representative migration.

## Existing foundation

- Order 345 Phase 1A is already in `main`: Tailwind v4 utilities, `components.json`, the Base UI shadcn preset, `Button` / `Input` / `Badge` / `Card` primitives, `cn`, and disabled Tailwind Preflight.
- The old `order345-shadcn-admin-wrappers` work is already an ancestor of `main`; it must not be merged again.
- Screens still primarily use established Admin classes. No Muuzee layout wrapper existed before this phase.

## Findings

| Area | Classification | Observed cause | Representative correction |
| --- | --- | --- | --- |
| Page outer spacing | shared token / shell | `44px` desktop gutter overwrote `--admin-space-page`, so a horizontal measurement could become a vertical rhythm value | Separate `--admin-page-gutter` from the 32px page scale; use scale tokens for top/bottom padding |
| Page header → content | layout ownership | `page-head` owned bottom margin while list controls and summaries also owned top/bottom margins | `AdminPage` owns 24px page rhythm; `AdminPageHeader` has no outer margin |
| List tabs → results | component ownership | Publication/work tabs used `14px 0 20px`; summary used `14px 0 8px` | `admin-list-stack` owns 20px; `admin-list-results` owns 8px; child outer margins are neutralized in that context |
| Card padding | shared component | Admin override used 18px while the canonical scale and most inner surfaces use 16px | Use the 16px card token for representative surfaces |
| Drawer shell | duplicated markup | Master and Exhibition drawers independently repeated header/body/close composition | Share `AdminDrawerHeader` and `AdminDrawerBody` while preserving existing behavior and selectors |
| Drawer section rhythm | layout ownership | Publication card had 16px bottom margin and the panel sibling rule added another 20px | Child margin becomes zero; the parent owns one 16px publication-card boundary |
| Edit tabs → content | shared component | Existing 18px margin was outside the approved 20px contract | Parent tab surface owns one 20px gap |
| Exhibition relation column | specification drift | List still showed Artist relation count from the earlier Order 325.6 contract | Show image candidates only; current schema has no durable Exhibition Works-candidate relation |

No page-wide overflow was observed in the 1440px baseline. Tables and narrow navigation retain intentional contained horizontal scrolling.

## Representative implementation

The pattern is established on Dashboard, Exhibitions, Venue / Artist / Works index pages, and the shared entity Drawer shell. `/admin`, `/admin/venues`, and Venue detail/secondary Drawer are the primary visual-acceptance surfaces.

This phase does not replace business components, API calls, data access, list ordering, pagination, URL state, image registration, Rights state, or publication logic. It also does not migrate every control to a shadcn primitive.

## Full Admin rollout plan

1. Migrate Imports, Acquisition Summary, and Sources page shells to `AdminPage` / `AdminPageHeader` without changing their operator flows.
2. Move repeated section-title/action rows into a small shared section-header wrapper only after at least two consumers prove the same contract.
3. Audit form groups and utility Drawers for label/control/support spacing; preserve field-specific semantics.
4. Migrate cards, feedback, buttons, and tabs behind Muuzee wrappers only where existing duplication is measurable. Keep Tailwind Preflight disabled.
5. Add new representative routes to the lightweight source-contract test when their page shell is migrated.

## Regression protection

The focused layout contract test verifies shared wrapper adoption, separate gutter/vertical tokens, single-owner Drawer spacing, shared Drawer composition, and Exhibition relation semantics. Full unit, type, lint, build, DB documentation, font, responsive browser, overflow, console, keyboard, Back/Forward, Escape, and focus-return checks remain required before integration.
