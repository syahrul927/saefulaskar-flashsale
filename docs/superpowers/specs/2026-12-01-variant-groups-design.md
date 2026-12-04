# Product Variant Groups — Design

Date: 2026-12-01
Status: ready for partner approval (builder-check resolved 2026-12-01)
Surfaces: admin product roster + Jubelio picker, storefront product grid, migration

## Intent & why

Today every Jubelio SKU variant enters a session as its own unrelated roster
row and its own storefront card. A product with combinations ("Nylon, 2 Pin
Male", "PVC, 2 Pin Female", …) therefore reads as four unrelated products, and
the admin cannot present or hide them as one product without hunting rows.

The admin wants: **one product row that expands into its variants, with a
visibility toggle per variant that is independent of stock.** The customer
wants: **one product card, pick a variant, then add to cart.**

Chosen variant presentation (partner decision): **flat list of combinations,
labelled exactly as Jubelio names each variant.** No attribute parsing
(Material/Connector axes rejected — the masters payload does not carry
attribute names, and by-sku per variant is not viable).

## Goals

1. **Group roster rows by Jubelio `item_group_id`.** Product header row is
   collapsible; variants are child rows. Products with one variant keep the
   current single-row look (no empty header).
2. **Visibility per variant.** Eye toggle on each variant row, available in
   SCHEDULED, ACTIVE and PAUSED. Hide is independent of stock — a hidden
   in-stock variant stays hidden, a visible zero-stock variant stays visible
   as sold out. Since visibility is now always a manual choice, the old
   zero-stock add guard is removed everywhere: stock 0 may be added (single
   SKU or group) and renders sold out. Unknown stock (`null`) stays addable.
3. **Group-first picker.** Search results are grouped by product; one row per
   product with variant count. `+ Tambah` adds **all variants of the group**
   (including zero-stock variants). Expanding the row previews the variants.
   Adding a group **never rewrites config of variants already on the roster**:
   SCHEDULED sends only variants without a row; a live session sends all (the
   existing rows take the `unhide_only` path).
4. **Storefront product card per group.** One card, a chip/selector list of
   visible combinations, price/quota/min-order follow the selected variant.
   Adding to cart uses that variant's `sessionProductId`.
5. **Group-level product fields.** Category and `type` belong to the product,
   not the variant: one category for all variants, so the storefront category
   pill cannot split a group. Quota, flash price, min order, claimed and
   hidden stay per variant.
6. **No data loss, no behavioural regression** in cart, checkout, orders,
   order history and storefront quota logic.

## Non-goals

- Attribute axes / per-axis selectors (Material + Tipe Pin). Rejected.
- Auto-parsing or auto-labelling variant names.
- Group-level stock or quota aggregation; stacking quota across variants.
- Deleting rows of a live session; removal stays hide.
- Cross-session or global product grouping.
- Changing order snapshots, invoice, payment or confirmation flows.

## Anti-goals (what would make this fail)

- Any variant silently dropped from the admin catalog or storefront because of
  grouping.
- Visibility driven by stock. The toggle must work with stock 0, unknown stock,
  or no v2 row.
- Two roster rows for the same variant, or a group key that collides with a
  legacy item.
- A cart line keyed by group instead of variant (price/stock/quota would lie).

## Current state (verified)

- `GET /inventory/items/masters` returns one item per product group; each item
  has a top-level `item_group_id` and `item_name`, and a JSON-encoded
  `variants[]` whose entries carry `item_id`, `item_code`, `item_name`,
  `sell_price`, `is_bundle`.
- `toPickerRows` (`src/lib/jubelio.ts:175`) already emits **one row per
  variant** but discards `item_group_id`; variant `item_name` is stored as
  `itemGroupName`.
- `session_product` (`src/server/db/schema.ts:120`) is keyed unique on
  `(session_id, item_id)`; no group column. Fields: `session_quota`,
  `flash_price`, `min_order`, `claimed`, `hidden`, `category`, `type`,
  `jubelio_stock`, `image_url`.
- Admin roster (`product-picker.tsx`) is a flat table + mobile cards; category
  and type are edited per row.
- Storefront (`src/app/(storefront)/page.tsx`) renders one `ProductCard` per
  row; cart and checkout key lines by `sessionProductId`
  (`src/server/checkout.ts:113`).

## Data model

Migration (drizzle generate only; human applies):

Add to `session_product`, all nullable, no backfill required:

| column | type | meaning |
|---|---|---|
| `item_group_id` | `integer` | Jubelio masters `item_group_id` |
| `product_name` | `text` | item-level `item_name` (group title) |

Add index `session_product_session_group_idx` on `(session_id,
item_group_id)`.

Semantics:

- `item_group_name` **keeps its current meaning**: the per-variant
  `item_name` (the flat combination label shown on chips and child rows).
- `item_group_id`/`product_name` are written on import/re-add when the picker
  sends them. Legacy rows have `NULL` and group alone.
- **Group key**: `item_group_id` when present, else a namespaced fallback
  `item:<item_id>`. Use a typed key (e.g. `group:123` vs `item:456`) so a
  group id can never collide with a legacy item id. One variant per group
  renders without a header/collapse control.
- Category and type are group-level in behaviour, still stored per row:
  - Import sets a new variant's `category` to the batch's category (`""`) and
    derives `type` from **the whole group's size in this session**: distinct
    `item_id`s already stored for the same `item_group_id` plus the incoming
    batch (skipped variants excluded). `> 1` → `"variable"`, else `"single"`.
    When the group grows past one variant, existing rows still typed
    `"single"` are upgraded to `"variable"`; `"bundle"` and an admin's
    explicit `"variable"` are never overwritten.
  - Admin group edits fan out to all rows of the group (existing per-row PUT,
    one call per variant, client-side `Promise.all` — no new endpoint).
  - Display and storefront grouping read the first row's category/type. If
    legacy rows disagree, the group shows the first row's value; the next
    group edit normalizes all rows.
- Quota/price/min/claimed/hidden remain strictly per variant.

## Admin roster

- Desktop table and mobile cards group rows by group key.
- **Group header row** (one per product):
  - chevron (expand/collapse, `aria-expanded`), first variant's thumbnail,
    `product_name` fallback first variant label, summary
    `N varian · M tampil · total kuota Q`.
  - Group-level category and type selects (write all variants on Save).
  - No quota/price/min controls on the header.
  - No group-level hide control; visibility is per variant (partner choice).
- **Variant child rows** (indented):
  - label = `item_group_name` (e.g. "Nylon, 2 Pin Male"), SKU, live stock,
    quota, claimed/quota, min order, flash price, eye toggle.
  - Zero-stock variants render stock `0`, not hidden or disabled.
  - Eye toggle shows in all editable statuses. The SCHEDULED trash button is
    removed; hiding is the only removal surface. (The DELETE endpoint stays
    for the picker's pre-launch un-add.)
- Save bar unchanged: one dirty set across variants + group fields; concurrent
  partial PUTs; per-row failure tint; dirty drafts keyed by `itemId`.
- Panel count reads `${groups} produk · ${variants} varian`; the picker's
  counters follow the Picker section.
- Expand/collapse state is local UI state, default expanded when the group has
  unsaved drafts or a failed row, otherwise collapsed.
- Roster header summary totals sum the group's variants.

## Picker

- `GET /api/jubelio/products` response stays a flat array, but each row gains:
  `itemGroupId: number | null`, `productName: string`, and keeps
  `itemGroupName` as the variant label. Client groups by the same key rule.
- Search matches the group name, any variant label, or any SKU; a group with a
  matching variant is shown, with non-matching variants still listed when
  expanded (no filtering inside the group).
- One picker row per group: thumbnail from the first variant image, product
  name, `N varian`, and a state button:
  - `+ Tambah` when no variant has a row.
  - `Tambah sisanya` when some variants have rows (or were skipped for
    missing stock) — the button adds only the missing ones.
  - `✓ Ditambah` when every variant has a row and none is hidden.
- Add payload is **variant-scoped by session status**:
  - SCHEDULED: POST only variants with no existing row. Posting an existing
    item here would hit the reset-style upsert, so the client must filter it
    out; configured rows are never touched.
  - ACTIVE/PAUSED: POST all variants. Variants with rows take the existing
    `unhide_only` path and keep their config; new ones import normally.
- Zero-stock variants are always included in a group add (quota floors to 0 →
  sold out); no add guard for them. Variants with **no v2 number** are still
  skipped server-side and reported in `skipped`; the group then shows
  `Tambah sisanya`.
- Expand row shows each variant: label, SKU, price, stock.
- SCHEDULED `✓ Ditambah` un-adds by calling DELETE for each variant of the
  group client-side; live sessions never delete (hide in roster instead).
- Counters use groups for rows and variants for selection:
  footer `X/Y produk`, selection `N varian dipilih`. Catalog junk fallback
  rows (`itemId 0`, no variants) are rendered individually, ungrouped and
  un-addable, never merged into one pseudo-group.

## Storefront

- Server groups visible rows by group key, preserving variant row order for
  chips (order: `item_group_name` ascending — stable, no new position column).
- One `ProductCard` per group:
  - Image, price, quota bar, claimed count, MOQ badge, "sisa N" and the add
    button follow the **selected variant**.
  - Variant selector: labelled chips when the group has ≤ 5 visible variants,
    a select/dropdown above that. Selected chip uses the app's existing
    selected-control treatment.
  - Hidden variants are absent from the selector entirely.
  - Sold-out visible variants (quota/stock exhausted) render disabled and
    struck-through, still listed.
  - Default selection: first buyable variant, else the first visible variant —
    **always selected**; there is no "nothing selected" state. Price, quota,
    CTA and image render the selected variant from first paint, with its chip
    marked selected.
  - When no visible variant is buyable, the selected variant's button reads
    `KUOTA HABIS`.
  - Single-variant groups render exactly as today, no chips.
- Cart and checkout unchanged: a cart line is the selected variant's
  `sessionProductId`; quantity caps (`cart-rules.ts`) apply per variant.

## API changes

- `POST /api/sessions/[id]/products`: body items gain optional
  `itemGroupId: number`, `productName: string`. Validation: positive int /
  non-empty string. Persist on insert and on SCHEDULED upsert; live
  `unhide_only` leaves business config untouched but may fill missing group
  fields (safe metadata). The **client** owns the preserve-config rule by
  sending SCHEDULED group adds without already-rostered variants; the server's
  existing reset-on-upsert contract is unchanged.
- The server derives a group's type from its stored rows plus the batch (see
  Data model) — it does not trust a client-sent group size.
- `PUT /api/sessions/[id]/products/[itemId]`: unchanged. Group category/type
  edits are N per-row PUTs from the client.
- `GET /api/sessions/[id]/products` and the roster page include
  `itemGroupId` and `productName` in the row payload.
- `GET /api/jubelio/products`: rows gain group fields; shape remains an array.
- No new endpoints.

## Migration / compatibility

- Nullable columns → existing sessions keep working; every legacy row becomes
  its own single-variant group until re-imported.
- Re-adding a legacy row through the picker backfills its group fields.
- `yarn db:generate` only; the human applies migrations.

## Rulings from partner (2026-12-01)

1. **Group add preserves existing config.** SCHEDULED group add sends only
   variants without a row; configured variants are untouched. Live group add
   sends all and existing rows only unhide.
2. **Zero-stock guard removed everywhere.** Stock 0 is addable (single or
   group), visible as sold out. The old Task-8 rule and `canAddRow` test are
   superseded.
3. **Default variant always selected.** Storefront cards render the first
   buyable variant (else first visible) from first paint; no "mulai Rp" state.

## Builder calls (made here, not agreed with partner — check while reading)

1. Chip threshold 5; dropdown above.
2. Variant order alphabetical by label; group order by product name.
3. `productCount` KPI counts **groups** (hidden-only groups included, matching
   today's hidden-row counting); tile unit changes `SKU` → `Produk`.
4. Collapsed group summary = `N varian · M tampil · total kuota Q`; no stock
   sum (summing variants invents a number).
5. Group category/type saved via per-variant PUT fan-out, no new endpoint.
6. Picker un-add on SCHEDULED = client DELETE loop; no collection DELETE.
7. Type defaults to `variable` for groups >1 variant and `single` for one;
   existing `"single"` rows upgrade when the group grows, `"bundle"` and
   explicit `"variable"` stay.
8. Type derivation counts stored group rows + batch, never a client number.
9. Grouping helpers are pure functions in a new module (e.g.
   `src/server/product-groups.ts`) for unit tests; storefront and roster both
   use them.
10. Partial groups show `Tambah sisanya`; unknown-stock variants are explained
    by the existing `skipped` toast rather than a new roster state.

## Testing

Unit (new/updated):

- `toPickerRows` carries `itemGroupId`/`productName`; fallback item keeps null
  group id; malformed variants unchanged.
- Group key helper: group id wins, legacy namespaced fallback, no collision.
- Grouping helper: preserves all rows, order, hidden flags; single-variant
  groups produce no header; category/type read from first row.
- Storefront selection helper: default first buyable, sold-out visibility,
  hidden exclusion, no "unselected" state.
- Picker group search: matches group, variant and SKU; group add state
  (`+ Tambah` / `Tambah sisanya` / `✓ Ditambah`); SCHEDULED payload excludes
  already-rostered variants; live payload includes them; fallback `itemId 0`
  rows stay ungrouped.
- Import: group fields persisted on insert/upsert; live re-add writes metadata
  but not config; zero-stock variant imported with quota 0 (single **and**
  group — the old `canAddRow` zero guard and its test are removed); unknown
  stock skipped; group type derives from stored rows + batch and upgrades
  existing `"single"` rows without touching `"bundle"`/`"variable"`.
- `getSessionKpis.productCount` counts distinct group keys, including
  all-hidden groups.
- Existing cart/checkout/quota tests stay green (no shape change).

Manual:

- Import a 4-combination product; roster shows one header + 4 child rows.
- Add a group where one variant is already configured: its price/quota/min/
  category survive; only the missing variants appear.
- Hide one variant pre-launch and live; storefront chips lose it; checkout
  rejects a stale cart line.
- Zero-stock variant addable alone and in a group; visible and sold out;
  toggling hide works.
- Storefront: select a variant, price/quota/image change, add to cart, cart
  line carries that SKU; two variants of one group are two cart lines.
- v2 outage: stock `—`, picker group add skips unknown, zero stays importable.

## Open items for partner

None — builder-check round resolved 2026-12-01 (see Rulings).