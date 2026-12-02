# Product Variant Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group Jubelio variants into one admin roster row and one storefront card, with per-variant visibility and a customer variant picker.

**Architecture:** Store Jubelio's `item_group_id` and item-level `product_name` on each `session_product` row. A pure grouping module (`groupKey`, `groupByProduct`) is shared by roster, picker, storefront and KPI. Import metadata rides the existing POST array. Cart and checkout stay keyed on `sessionProductId`; no order-flow change.

**Tech Stack:** Next.js 15 App Router, React 19, Drizzle ORM/Postgres, Vitest, shadcn components, sonner.

**Spec:** `docs/superpowers/specs/2026-12-01-variant-groups-design.md` — read it before planning any task; it carries the rulings and builder calls.

## Global Constraints

- Run **only** `yarn db:generate` for migrations. Never `db:push`/`db:migrate`; ask the human to apply.
- Use **yarn** (`yarn vitest run`, `yarn run check`), never npm/pnpm/bun.
- Code, comments and commits in English; user-facing copy in Bahasa.
- `yarn check` hits yarn 1's builtin — use `COREPACK_ENABLE_STRICT=0 yarn run check`.
- Reuse shadcn components under `src/app/_components/ui/`; no new UI primitives.
- Interactive UI: `isLoading` on every API button; sonner toast on success and failure; skeletons while loading; dashboard pages keep `flex-1 space-y-6 p-4 md:p-6`.
- Do not read image files. Verify UI in the running app.
- Commit after each task; do not push without asking the human.

## Review Focus

1. **SCHEDULED group add where some variants are already configured** — quota, flash price, min order and category must survive; only missing variants are posted. Test in Task 4 (`groupAddPayload`).
2. **A group whose variants are all hidden** — absent from storefront, still one roster group and still counted by the KPI. Tests in Task 3 (`summarizeGroup`) and Task 7 (`getSessionKpis`).
3. **Zero-stock variant** — addable alone and in a group, imported with quota 0, renders sold out. Tests in Task 4 (add payload/state) and Task 5 (insert).
4. **Legacy rows with `item_group_id = NULL`** — each stays its own group and a `group:1` key can never collide with `item:1`. Tests in Task 2.
5. **Unknown-stock variant inside a group** — skipped server-side, group shows `Tambah sisanya`, no crash or dropped sibling. Tests in Task 2 (`groupAddState`) and Task 5 (skipped rows).

---

### Task 1: Schema columns + Jubelio group mapping

**Files:**
- Modify: `src/server/db/schema.ts:120-149`
- Modify: `src/lib/jubelio.ts:94-210`
- Modify: `tests/jubelio-products-route.test.ts`
- Modify: `tests/jubelio-catalog.test.ts`
- Generated: `drizzle/` migration SQL
- Test: `tests/jubelio-products-route.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  // src/lib/jubelio.ts
  export type PickerRow = {
    itemId: number;
    skuCode: string;
    itemGroupName: string;        // variant label, unchanged
    price: number;
    minOrder: number;
    stock: number | null;
    image: string | null;
    itemGroupId: number | null;   // NEW — masters item_group_id
    productName: string;          // NEW — masters item-level item_name, "" when absent
  };
  ```
  `sessionProducts` gains `itemGroupId: number | null` (`item_group_id`) and
  `productName: string | null` (`product_name`).

- [ ] **Step 1: Update the mapper tests to expect group fields**

In `tests/jubelio-products-route.test.ts`, add
`item_group_id: 1868` to the `mastersItem` fixture defaults, then every
`toEqual` row adds `itemGroupId: 1868, productName: "Kuangyu Dream - SLA"`. Add a
multi-variant case:

```ts
it("carries the item-level group id and product name onto every variant row", () => {
  const item = mastersItem({
    variants: JSON.stringify([
      { item_id: 11, item_code: "VAR-RED", item_name: "Kuangyu Dream - Red" },
      { item_id: 12, item_code: "VAR-BLU", item_name: "Kuangyu Dream - Blue" },
    ]),
  });
  expect(toPickerRows({ data: [item] })).toMatchObject([
    { itemId: 11, itemGroupName: "Kuangyu Dream - Red", itemGroupId: 1868, productName: "Kuangyu Dream - SLA" },
    { itemId: 12, itemGroupName: "Kuangyu Dream - Blue", itemGroupId: 1868, productName: "Kuangyu Dream - SLA" },
  ]);
});

it("junk/absent variants yield the fallback row with NO group id (picker never groups itemId 0)", () => {
  const row = toPickerRows({ data: [mastersItem({ variants: "junk" })] })[0];
  expect(row).toMatchObject({ itemId: 0, itemGroupId: null, productName: "Kuangyu Dream - SLA" });
});
```

Update `tests/jubelio-catalog.test.ts` `pickerRow()` to include
`itemGroupId: null, productName: "Kuangyu Dream - SLA"`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `yarn vitest run tests/jubelio-products-route.test.ts tests/jubelio-catalog.test.ts`
Expected: FAIL — matcher sees no `itemGroupId`/`productName`.

- [ ] **Step 3: Implement the schema columns**

In `src/server/db/schema.ts`, add inside `sessionProducts`:

```ts
itemGroupId: t.integer("item_group_id"),
productName: t.text("product_name"),
```

and extend the table callbacks with
`index("session_product_session_group_idx").on(t.sessionId, t.itemGroupId)`.

- [ ] **Step 4: Implement the mapper**

In `src/lib/jubelio.ts`:

- Add `item_group_id?: unknown` to `RawMaster`.
- Add `itemGroupId: number | null` and `productName: string` to `PickerRow` with
  the doc comment: group id null on fallback rows; productName is the
  item-level display name.
- In `toPickerRows`: fallback row gets `itemGroupId: null`; variant rows get
  `itemGroupId: num(p.item_group_id) ?? null` and
  `productName: str(p.item_name) ?? ""`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `yarn vitest run tests/jubelio-products-route.test.ts tests/jubelio-catalog.test.ts`
Expected: PASS.

- [ ] **Step 6: Generate the migration**

Run: `yarn db:generate`
Expected: new SQL file under `drizzle/` adding `item_group_id`, `product_name`
and `session_product_session_group_idx`. Open it and check the index targets
`(session_id, item_group_id)`. Ask the human to apply it before manual QA.

- [ ] **Step 7: Typecheck and commit**

Run: `COREPACK_ENABLE_STRICT=0 yarn run check`
Expected: PASS.

```bash
git add src/server/db/schema.ts src/lib/jubelio.ts drizzle tests/jubelio-products-route.test.ts tests/jubelio-catalog.test.ts
git commit -m "feat(products): store Jubelio item group id and product name"
```

---

### Task 2: Pure grouping module

**Files:**
- Create: `src/server/product-groups.ts`
- Test: `tests/product-groups.test.ts`

**Interfaces:**
- Consumes: `PickerRow` / `SessionProduct` / `StorefrontProduct` shapes only via
  structural typing.
- Produces:
  ```ts
  export type Groupable = {
    itemId: number;
    itemGroupId: number | null | undefined;
    itemGroupName: string | null;
    productName?: string | null;
  };
  export type ProductGroup<T extends Groupable> = {
    key: string;
    productName: string;
    variants: T[];
  };
  export function groupKey(
    row: Pick<Groupable, "itemId" | "itemGroupId">,
  ): string; // `group:<id>` or `item:<itemId>`
  export function groupByProduct<T extends Groupable>(
    rows: readonly T[],
  ): ProductGroup<T>[];
  export function groupAddState(
    variants: readonly { itemId: number }[],
    rostered: readonly { itemId: number; hidden: boolean }[],
    isLive: boolean,
  ): "none" | "partial" | "done";
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { groupAddState, groupByProduct, groupKey } from "@/server/product-groups";

type Row = {
  itemId: number;
  itemGroupId: number | null;
  itemGroupName: string | null;
  productName: string | null;
};
const row = (o: Partial<Row> & { itemId: number }): Row => ({
  itemGroupId: null,
  itemGroupName: "Variant",
  productName: "Product",
  ...o,
});

describe("groupKey", () => {
  it("uses the Jubelio group id when present", () => {
    expect(groupKey({ itemId: 7, itemGroupId: 1868 })).toBe("group:1868");
  });
  it("falls back to a namespaced item key for legacy rows", () => {
    expect(groupKey({ itemId: 7, itemGroupId: null })).toBe("item:7");
  });
  it("never collides group ids with legacy item ids", () => {
    expect(groupKey({ itemId: 1868, itemGroupId: null })).not.toBe(
      groupKey({ itemId: 1, itemGroupId: 1868 }),
    );
  });
});

describe("groupByProduct", () => {
  it("keeps every variant, hidden nothing, and orders groups by product name", () => {
    const groups = groupByProduct([
      row({ itemId: 11, itemGroupId: 1868, productName: "Kabel", itemGroupName: "PVC, 2 Pin Female" }),
      row({ itemId: 12, itemGroupId: 1868, productName: "Kabel", itemGroupName: "Nylon, 2 Pin Male" }),
      row({ itemId: 20, itemGroupId: null, productName: null, itemGroupName: "Adaptor" }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["item:20", "group:1868"]);
    expect(groups[1]?.variants.map((v) => v.itemId)).toEqual([12, 11]); // label asc
    expect(groups[1]?.productName).toBe("Kabel");
  });
  it("falls back to the first variant label for the product name", () => {
    const [group] = groupByProduct([
      row({ itemId: 20, productName: null, itemGroupName: "Adaptor" }),
    ]);
    expect(group?.productName).toBe("Adaptor");
  });
  it("returns [] for no rows", () => {
    expect(groupByProduct([])).toEqual([]);
  });
});

describe("groupAddState", () => {
  const variants = [{ itemId: 11 }, { itemId: 12 }, { itemId: 13 }];
  it("none when no variant has a row", () => {
    expect(groupAddState(variants, [], false)).toBe("none");
  });
  it("partial when some variants have rows (including skipped ones)", () => {
    expect(groupAddState(variants, [{ itemId: 11, hidden: false }], false)).toBe("partial");
  });
  it("done when every variant has a row", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: false },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        false,
      ),
    ).toBe("done");
  });
  it("live: all rows but one hidden is partial, so re-add can unhide", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: true },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        true,
      ),
    ).toBe("partial");
  });
  it("SCHEDULED: hidden rows still count as present (re-add would reset config)", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: true },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        false,
      ),
    ).toBe("done");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `yarn vitest run tests/product-groups.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/server/product-groups.ts`**

Server-safe module (no React, no DOM). `groupKey` returns
`` `group:${row.itemGroupId}` `` when `typeof itemGroupId === "number"`, else
`` `item:${row.itemId}` ``. `groupByProduct` inserts rows into a `Map` keyed by
`groupKey`, sorts groups by `productName` then key, sorts each group's variants
by `itemGroupName ?? ""` then `itemId`, and derives `productName` as
`first.productName?.trim() || first.itemGroupName || \`Item #${first.itemId}\``.
`groupAddState` counts rostered itemIds present among the variants; `done`
requires every variant present and, only when `isLive`, no present variant
hidden. SCHEDULED treats hidden rows as present because re-posting them would
take the reset-style upsert; unhide belongs to the roster eye.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn vitest run tests/product-groups.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/product-groups.ts tests/product-groups.test.ts
git commit -m "feat(products): add shared variant grouping helpers"
```

---

### Task 3: Admin roster groups, collapsible rows, always-available hide

**Files:**
- Modify: `src/app/_components/product-picker.tsx` (roster section, `SessionProduct`, exports)
- Modify: `src/server/roster-products.ts`
- Modify: `src/app/api/sessions/[id]/products/route.ts` (GET row payload)
- Test: `tests/roster-products.test.ts`
- Test: `tests/product-picker.test.ts`

**Interfaces:**
- Consumes: `groupByProduct`, `ProductGroup` from Task 2.
- Produces:
  ```ts
  // SessionProduct gains:
  itemGroupId: number | null;
  productName: string | null;
  // product-picker.tsx exports:
  export function summarizeGroup(products: readonly SessionProduct[]): {
    variantCount: number;
    visibleCount: number;
    totalQuota: number;
  };
  ```
  The GET products payload includes `itemGroupId` and `productName`.

- [ ] **Step 1: Update the failing tests**

`tests/roster-products.test.ts`: `dbRow()` adds
`itemGroupId: null, productName: "Kuangyu Dream - SLA"`; the full-object
`toEqual` adds both fields. Add:

```ts
it("carries group fields through the roster join", () => {
  const [p] = rosterProducts(
    [dbRow({ itemId: 11, itemGroupId: 1868, productName: "Kabel" })],
    null,
  );
  expect(p).toMatchObject({ itemGroupId: 1868, productName: "Kabel" });
});
```

`tests/product-picker.test.ts`: `rosterRow()` adds
`itemGroupId: null, productName: \`Produk ${itemId}\``. Import `summarizeGroup`
and add:

```ts
describe("summarizeGroup", () => {
  it("counts all variants, visible variants and total quota", () => {
    expect(
      summarizeGroup([
        rosterRow(1, { sessionQuota: 20 }),
        rosterRow(2, { sessionQuota: 15 }),
        rosterRow(3, { sessionQuota: 10, hidden: true }),
      ]),
    ).toEqual({ variantCount: 3, visibleCount: 2, totalQuota: 45 });
  });
  it("counts an all-hidden group as zero visible, not zero variants", () => {
    expect(
      summarizeGroup([
        rosterRow(1, { hidden: true, sessionQuota: 40 }),
        rosterRow(2, { hidden: true, sessionQuota: 60 }),
      ]),
    ).toEqual({ variantCount: 2, visibleCount: 0, totalQuota: 100 });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `yarn vitest run tests/roster-products.test.ts tests/product-picker.test.ts`
Expected: FAIL — missing fields/exports.

- [ ] **Step 3: Implement the data plumbing**

- `SessionProduct` (`product-picker.tsx:47`) gains `itemGroupId` and
  `productName`.
- `RosterDbRow` already infers the schema; `rosterProducts` maps both fields.
- The GET handler's `products = rows.map(...)` includes both fields.

- [ ] **Step 4: Implement the roster UI**

In `ProductPicker`:

- `const groups = useMemo(() => groupByProduct(products), [products])`.
- Local `const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(
  groupByProduct(initialProducts).map((g) => g.key)))` — groups start collapsed.
  A group renders expanded when it is not in `collapsed`, or when any of its
  variants is dirty/failed. Chevron button toggles membership and sets
  `aria-expanded`. Groups that arrive later (after an add) start expanded.
- Desktop table: replace the per-product `<tbody>` loop with, per multi-variant
  group, a header `<tr>` whose single `<td colSpan={/* every table column */}>` holds:
  chevron, first variant `RosterThumb`, `group.productName`,
  `summarizeGroup` summary (`N varian · M tampil · total kuota Q`), a category
  `<select>` and a type `<Select>`. Header selects read the first variant's
  draft (`drafts.get(first.itemId) ?? defaultDraft(first)`) and on change write
  that `category`/`type` into **every** variant of the group through
  `updateDraft`.
- Mobile: multi-variant group renders the same header (stacked card) followed by
  its `RosterCard`s, indented; singleton renders today's card.
- **Single-variant groups render no header**: show just today's variant row /
  card, including its category and type controls (keep `CategorySelect`'s
  `options` plumbing for this case). Multi-variant child rows omit the category
  cell and `TypeSelect` (they moved to the header).
- Variant rows keep: thumb, label/SKU, stock, quota, claimed, min order, flash
  price, actions (plus category/type only for singleton groups).
- Eye toggle: render when `canEdit` (not only `isLive`); remove the trash
  button and every `isScheduled` prop/import if it becomes unused.
- Panel count becomes
  `` `${groups.length} produk · ${products.length} varian` ``.
- Keep the Save bar, drafts, failure tint and hint line unchanged.

- [ ] **Step 5: Run tests + typecheck**

Run: `yarn vitest run tests/roster-products.test.ts tests/product-picker.test.ts`
then `COREPACK_ENABLE_STRICT=0 yarn run check`.
Expected: PASS. Note: deleting `canAddRow` is Task 4; until then leave it.

- [ ] **Step 6: Commit**

```bash
git add src/app/_components/product-picker.tsx src/server/roster-products.ts "src/app/api/sessions/[id]/products/route.ts" tests/roster-products.test.ts tests/product-picker.test.ts
git commit -m "feat(admin): group roster by product with collapsible variants"
```

---

### Task 4: Picker groups, group add, partial state, remove zero-stock guard

**Files:**
- Modify: `src/app/_components/product-picker.tsx`
- Test: `tests/product-picker.test.ts`
- Test: `tests/product-groups.test.ts` (only if helper belongs there)

**Interfaces:**
- Consumes: `groupByProduct`, `groupAddState` (Task 2), `SessionProduct` group
  fields (Task 3).
- Produces:
  ```ts
  // SearchResult gains:
  itemGroupId: number | null;
  productName: string;
  // product-picker.tsx exports:
  export function filterCatalogGroups(
    rows: SearchResult[],
    query: string,
    cap?: number,
  ): ProductGroup<SearchResult>[];
  export function groupAddPayload(
    group: ProductGroup<SearchResult>,
    rostered: readonly { itemId: number; hidden: boolean }[],
    isLive: boolean,
  ): SearchResult[];
  ```

- [ ] **Step 1: Write the failing tests**

Replace the `canAddRow` describe block (delete it) and add:

```ts
import {
  filterCatalogGroups,
  groupAddPayload,
  type SearchResult,
} from "@/app/_components/product-picker";
import { groupByProduct } from "@/server/product-groups";

const searchRow = (itemId: number, o: Partial<SearchResult> = {}) => ({
  itemId,
  skuCode: `SKU-${itemId}`,
  itemGroupName: `Varian ${itemId}`,
  productName: "Kabel 2 Pin",
  itemGroupId: 1868,
  price: 10000,
  minOrder: 1,
  stock: 0, // zero stock is now legal
  image: null,
  ...o,
});

const kabel = groupByProduct([
  searchRow(11), searchRow(12), searchRow(13),
])[0]!;

describe("groupAddPayload", () => {
  it("SCHEDULED posts only variants without a roster row (config preserved)", () => {
    const payload = groupAddPayload(
      kabel,
      [{ itemId: 11, hidden: false }],
      false,
    );
    expect(payload.map((v) => v.itemId)).toEqual([12, 13]);
  });
  it("live posts every variant so existing rows take the unhide path", () => {
    const payload = groupAddPayload(
      kabel,
      [{ itemId: 11, hidden: true }],
      true,
    );
    expect(payload.map((v) => v.itemId)).toEqual([11, 12, 13]);
  });
  it("includes zero-stock variants", () => {
    expect(groupAddPayload(kabel, [], false).map((v) => v.stock)).toEqual([0, 0, 0]);
  });
});

describe("filterCatalogGroups", () => {
  const rows = [
    searchRow(11, { itemGroupName: "Nylon, 2 Pin Male", productName: "Kabel" }),
    searchRow(12, { itemGroupName: "PVC, 2 Pin Female", productName: "Kabel" }),
    searchRow(21, { itemGroupId: null, productName: "Adaptor", itemGroupName: "Adaptor 12V" }),
  ];
  it("matches a variant and keeps the whole group", () => {
    const groups = filterCatalogGroups(rows, "nylon");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.variants.map((v) => v.itemId)).toEqual([11, 12]);
  });
  it("matches the product name and SKU too", () => {
    expect(filterCatalogGroups(rows, "adaptor").map((g) => g.key)).toEqual(["item:21"]);
    expect(filterCatalogGroups(rows, "SKU-21").map((g) => g.key)).toEqual(["item:21"]);
  });
  it("empty query returns every group", () => {
    expect(filterCatalogGroups(rows, "  ")).toHaveLength(2);
  });
  it("leaves itemId 0 fallback rows out of every group", () => {
    const fallback = searchRow(0, {
      itemGroupId: null,
      productName: "",
      itemGroupName: "",
    });
    expect(filterCatalogGroups([fallback, ...rows], "")).toHaveLength(2);
  });
});
```

Add to `tests/product-groups.test.ts` if `groupAddState` coverage is missing for
hidden rows: rostered ids include hidden rows (state is about rows, not
visibility).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `yarn vitest run tests/product-picker.test.ts`
Expected: FAIL — new exports missing; `canAddRow` import gone.

- [ ] **Step 3: Implement the pure helpers**

In `product-picker.tsx` (exported for tests):

- `filterCatalogGroups`: drop `itemId === 0` fallback rows (rendered
  separately), group the rest with `groupByProduct`, then keep a
  group when `productName`, any variant `itemGroupName`, or any `skuCode`
  matches the trimmed lowercase query; empty query keeps all; cap groups at
  `cap` (default 100).
- `groupAddPayload`: return the group's variants, filtered to
  `!rosteredIds.has(itemId)` when `!isLive`; all variants when `isLive`.
  Hidden rostered rows count as rostered (live re-add re-sends them).
- Delete `canAddRow` and its uses. Zero stock is addable; unknown remains
  addable. Delete `filterCatalog` too if no reference remains after the
  catalog switches to `filterCatalogGroups`.

- [ ] **Step 4: Implement the grouped picker UI**

- `SearchResult` gains `itemGroupId`, `productName`; POST body sends both plus
  the existing variant fields, **omitting `itemGroupId` when it is `null` and
  `productName` when it is empty** (legacy/junk rows; the zod fields are
  optional positive int / non-empty string, not nullable).
- Catalog load: keep the flat array; `results` becomes
  `filterCatalogGroups(catalog, debouncedSearch)`.
- Render one row per group: first variant's `SearchThumb`, `group.productName`,
  `N varian`, and a state button from
  `groupAddState(group.variants, products, isLive)`:
  `+ Tambah` / `Tambah sisanya` / `✓ Ditambah`.
- Expand control lists each variant: label, SKU, price, stock. No per-variant
  add button.
- Group click:
  - `done` → no-op (button disabled).
  - otherwise POST `groupAddPayload(...)` with `itemGroupId`/`productName`;
    toast skipped rows exactly as today; merge `products`; clear redundant
    drafts.
  - SCHEDULED `✓ Ditambah` un-adds all group variants via the existing DELETE
    endpoint in a `Promise.all` loop; live never deletes.
- Fallback rows (`itemId === 0`) render individually, ungrouped and disabled.
- Replace single-flight `busyItem` in the picker with `busyGroup: string | null`
  keyed by `group.key`; keep the roster's per-row `busyItem` untouched.
- Footer counters: `X/Y produk`; selection chip `N varian dipilih`.
- Token-expiry (401) handling and the catalog error plate stay unchanged.

- [ ] **Step 5: Run tests + typecheck**

Run: `yarn vitest run tests/product-picker.test.ts tests/product-groups.test.ts`
then `COREPACK_ENABLE_STRICT=0 yarn run check`.
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/_components/product-picker.tsx tests/product-picker.test.ts tests/product-groups.test.ts
git commit -m "feat(admin): group picker rows and add variants per product"
```

---

### Task 5: POST persists group metadata and derives type

**Files:**
- Modify: `src/app/api/sessions/[id]/products/route.ts` (POST)
- Test: `tests/session-products-post.test.ts`

**Interfaces:**
- Consumes: schema columns (Task 1).
- Produces: POST accepts items with optional
  `itemGroupId?: number`, `productName?: string`; inserted/upserted rows carry
  them; group type is `"variable"` when the group's stored variant count plus
  the batch exceeds 1, otherwise `"single"`.

- [ ] **Step 1: Extend the test mock and write the failing tests**

In `tests/session-products-post.test.ts`:

- Add `state.groupRows` and a `state.sessionProductSelects` counter reset in
  `beforeEach`. The mocked `select()` for `sessionProducts` returns
  `existingRows` on the first call and `groupRows` on the second.
- `state.updated` records update patches as today; add `state.updateWheres`
  only if needed to assert the group filter.
- Extend the `item()` helper:

```ts
const item = (itemId: number, overrides: Record<string, unknown> = {}) => ({
  itemId,
  skuCode: `SKU-${itemId}`,
  itemGroupName: `Group ${itemId}`,
  originalPrice: 100000,
  ...overrides,
});
```

New tests:

```ts
it("persists itemGroupId and productName on insert", async () => {
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[11, { available: 5, image: null }]]),
  );
  await POST(
    postRequest([item(11, { itemGroupId: 1868, productName: "Kabel 2 Pin" })]),
    params,
  );
  expect(state.inserted[0]).toMatchObject({
    itemGroupId: 1868,
    productName: "Kabel 2 Pin",
  });
});

it("types a multi-variant group variable, including stored siblings", async () => {
  state.groupRows = [{ itemId: 10, itemGroupId: 1868 }];
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[11, { available: 5, image: null }]]),
  );
  await POST(
    postRequest([item(11, { itemGroupId: 1868, productName: "Kabel" })]),
    params,
  );
  expect(state.inserted[0]).toMatchObject({ type: "variable" });
  expect(state.updated).toContainEqual({ type: "variable" });
});

it("keeps a single-variant group single", async () => {
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[21, { available: 5, image: null }]]),
  );
  await POST(
    postRequest([item(21, { itemGroupId: 2000, productName: "Adaptor" })]),
    params,
  );
  expect(state.inserted[0]).toMatchObject({ type: "single" });
});

it("stores null group metadata for a legacy item without it", async () => {
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[31, { available: 5, image: null }]]),
  );
  await POST(postRequest([item(31)]), params);
  expect(state.inserted[0]).toMatchObject({
    itemGroupId: null,
    productName: "Group 31",
    type: "single",
  });
});

it("live re-add unhides and fills group metadata without touching config", async () => {
  state.existingRows = [
    { itemId: 11, hidden: true, sessionQuota: 5, flashPrice: 1000, minOrder: 2, category: "kabel" },
  ];
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[11, { available: 5, image: null }]]),
  );
  await POST(
    postRequest([item(11, { itemGroupId: 1868, productName: "Kabel" })]),
    { params: Promise.resolve({ id: "live-session" }) },
  );
  expect(state.updated).toContainEqual({
    hidden: false,
    itemGroupId: 1868,
    productName: "Kabel",
  });
  expect(state.updated).not.toContainEqual(
    expect.objectContaining({ sessionQuota: expect.anything() }),
  );
});

it("imports a zero-stock numbered variant with quota 0", async () => {
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[41, { available: 0, image: null }]]),
  );
  const res = await POST(
    postRequest([item(41, { itemGroupId: 3000, productName: "Habis" })]),
    params,
  );
  expect(res.status).toBe(201);
  expect(state.inserted[0]).toMatchObject({ sessionQuota: 0, jubelioStock: 0 });
});

it("imports a zero-stock single SKU with quota 0", async () => {
  vi.mocked(getStockMap).mockResolvedValue(
    new Map([[42, { available: 0, image: null }]]),
  );
  const res = await POST(postRequest([item(42)]), params);
  expect(res.status).toBe(201);
  expect(state.inserted[0]).toMatchObject({
    sessionQuota: 0,
    jubelioStock: 0,
    type: "single",
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `yarn vitest run tests/session-products-post.test.ts`
Expected: FAIL — inserted rows lack `itemGroupId`/`productName`; type is absent.

- [ ] **Step 3: Implement the route changes**

In `ProductInput` add:

```ts
itemGroupId: z.number().int().positive().optional(),
productName: z.string().min(1).optional(),
```

After `resolved` rows are known, inside the existing `try` before the insert
`Promise.all`:

1. Collect `groupIds` from inputs with `itemGroupId`.
2. If non-empty, select `{ itemId, itemGroupId }` from `sessionProducts` where
   `sessionId = id` and `itemGroupId in groupIds`; add those itemIds to each
   group's total. Add incoming itemIds that actually imported (not skipped).
3. Per group, `type = total > 1 ? "variable" : "single"`.
4. Insert values add `itemGroupId: input.itemGroupId ?? null`,
   `productName: input.productName ?? input.itemGroupName ?? ""`, and `type`
   from step 3. The `onConflictDoUpdate` set adds the two group metadata fields
   but **not** `type` — an upsert must not downgrade an existing row; the
   upgrade pass in step 5 owns type growth.
5. After the insert block, for every group with total > 1 run one update
   setting `type: "variable"` where `sessionId`, `itemGroupId` and
   `type = "single"` — this upgrades stored siblings. Leave `"bundle"` alone.
6. Replace the single batched `hidden: false` update with one update per
   unhide item so metadata can differ: set `hidden: false` plus
   `itemGroupId`/`productName` when present in that item's input. Never write
   quota, price, min order, category or type there.

Keep the existing `map = null`, skipped, 401 and 502 contracts unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn vitest run tests/session-products-post.test.ts`
Expected: PASS, including the pre-existing cases.

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/sessions/[id]/products/route.ts" tests/session-products-post.test.ts
git commit -m "feat(products): persist variant group metadata and derive type"
```

---

### Task 6: Storefront group cards + customer variant picker

**Files:**
- Modify: `src/app/(storefront)/page.tsx`
- Modify: `src/app/_components/storefront-view.tsx`
- Modify: `src/app/_components/product-card.tsx`
- Create: `src/app/_components/variant-selection.ts`
- Test: `tests/variant-selection.test.ts`

**Interfaces:**
- Consumes: `groupByProduct`, `ProductGroup` (Task 2).
- Produces:
  ```ts
  // product-card.tsx
  export type StorefrontProductGroup = {
    key: string;
    productName: string;
    variants: StorefrontProduct[]; // never empty
  };
  export function ProductCard(props: { group: StorefrontProductGroup }): JSX.Element;
  // variant-selection.ts
  export function pickDefaultVariant<
    T extends { sessionQuota: number; claimed: number; availableStock: number | null; minOrder: number },
  >(variants: readonly T[]): T | undefined;
  export function isVariantBuyable(p: {
    sessionQuota: number;
    claimed: number;
    availableStock: number | null;
    minOrder: number;
  }): boolean;
  ```

- [ ] **Step 1: Write the failing selection tests**

```ts
import { describe, expect, it } from "vitest";
import { isVariantBuyable, pickDefaultVariant } from "@/app/_components/variant-selection";

const v = (o: Partial<{ sessionQuota: number; claimed: number; availableStock: number | null; minOrder: number; itemId: number }> = {}) => ({
  itemId: 1, sessionQuota: 10, claimed: 0, availableStock: null, minOrder: 1, ...o,
});

describe("isVariantBuyable", () => {
  it("is true when quota remains and min order fits", () => {
    expect(isVariantBuyable(v())).toBe(true);
  });
  it("is false at zero remaining quota or below min order", () => {
    expect(isVariantBuyable(v({ sessionQuota: 3, claimed: 3 }))).toBe(false);
    expect(isVariantBuyable(v({ sessionQuota: 5, claimed: 5, minOrder: 1 }))).toBe(false);
    expect(isVariantBuyable(v({ sessionQuota: 5, minOrder: 6 }))).toBe(false);
  });
  it("honours zero ERP stock but not unknown stock", () => {
    expect(isVariantBuyable(v({ availableStock: 0 }))).toBe(false);
    expect(isVariantBuyable(v({ availableStock: null }))).toBe(true);
  });
});

describe("pickDefaultVariant", () => {
  it("selects the first buyable variant", () => {
    expect(pickDefaultVariant([v({ itemId: 1, claimed: 10 }), v({ itemId: 2 })])?.itemId).toBe(2);
  });
  it("falls back to the first visible variant when none is buyable", () => {
    expect(pickDefaultVariant([v({ itemId: 1, claimed: 10 }), v({ itemId: 2, claimed: 10 })])?.itemId).toBe(1);
  });
  it("returns undefined for an empty group", () => {
    expect(pickDefaultVariant([])).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `yarn vitest run tests/variant-selection.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `variant-selection.ts`**

`isVariantBuyable` = `capForProduct(p) >= p.minOrder` (import from
`./cart-rules`). `pickDefaultVariant` = first buyable, else `variants[0]`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `yarn vitest run tests/variant-selection.test.ts`
Expected: PASS.

- [ ] **Step 5: Group the storefront page**

In `src/app/(storefront)/page.tsx`, build `StorefrontProduct[]` as today (plus
`itemGroupId`/`productName` copied from the row, add them to
`StorefrontProduct`), then
`const groups = groupByProduct(products)` and pass `groups` to
`StorefrontView`. The query already excludes hidden rows.

- [ ] **Step 6: Implement the group card**

`ProductCard` becomes client stateful:

- `const [selectedId, setSelectedId] = useState(() => pickDefaultVariant(group.variants)?.id)`;
  `const selected = group.variants.find(v => v.id === selectedId) ?? group.variants[0]!`.
- All price, struck price, quota bar, claimed, MOQ badge, "sisa N", image, type
  badge and add button come from `selected`.
- Variant chips when `group.variants.length <= 5`, a shadcn `Select` above 5.
  Chip label = `itemGroupName ?? skuCode`. Selected chip uses the dark/active
  treatment already used in the picker; disabled + line-through when
  `!isVariantBuyable(variant)`. Click sets `selectedId`.
- No selector at all when `variants.length === 1`.
- `add(...)` uses `selected` (its `sessionProductId`, `itemId`, SKU, price,
  minOrder, image, and `capForProduct(selected)`).
- Card `key` becomes `group.key`; category pill uses `group.variants[0]!.category`.

- [ ] **Step 7: Update StorefrontView**

Props become `{ session, groups: StorefrontProductGroup[] }`. Pills derive from
group categories (`derivePills(groups.map(g => g.variants[0]!))`); filtering
keeps a group when `pillIdFor(first.category) === activePill`; render
`<ProductCard key={group.key} group={group} />`.

- [ ] **Step 8: Run tests + typecheck**

Run: `yarn vitest run tests/variant-selection.test.ts tests/cart-rules.test.ts`
then `COREPACK_ENABLE_STRICT=0 yarn run check`.
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add "src/app/(storefront)/page.tsx" src/app/_components/storefront-view.tsx src/app/_components/product-card.tsx src/app/_components/variant-selection.ts tests/variant-selection.test.ts
git commit -m "feat(storefront): group variants into one card with a picker"
```

---

### Task 7: KPI counts products, not variant rows

**Files:**
- Modify: `src/server/session-query.ts:36-72`
- Modify: `src/app/_components/kpi-tiles.tsx:100-105`
- Test: `tests/session-query.test.ts`

**Interfaces:**
- Consumes: `groupKey` from Task 2.
- Produces: `SessionKpis.productCount` = number of distinct group keys across
  the session's rows (hidden rows included, as today).

- [ ] **Step 1: Write the failing test**

Change `ProductRow` to include `itemId: number` alongside
`itemGroupId: number | null` (the grouping key needs `itemId`). Existing
`PRODUCTS` get distinct `itemId`s and `itemGroupId: null`, so the existing
`productCount: 2` stays valid. The new test rows use `itemId` 11/12/21/22.

```ts
it("counts distinct product groups, not variant rows", async () => {
  const db = makeDbMock({
    sessions: [OLDER_ACTIVE],
    products: [
      { id: "p-1", itemId: 11, flashPrice: 1000, claimed: 0, sessionQuota: 10, itemGroupId: 1868 },
      { id: "p-2", itemId: 12, flashPrice: 1000, claimed: 0, sessionQuota: 10, itemGroupId: 1868 },
      { id: "p-3", itemId: 21, flashPrice: 1000, claimed: 0, sessionQuota: 10, itemGroupId: null },
      { id: "p-4", itemId: 22, flashPrice: 1000, claimed: 0, sessionQuota: 10, itemGroupId: 2000 },
    ],
  });
  await expect(getSessionKpis(db)).resolves.toMatchObject({ productCount: 3 });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `yarn vitest run tests/session-query.test.ts`
Expected: FAIL — count is 4.

- [ ] **Step 3: Implement the count**

In `getSessionKpis`, add `itemId` and `itemGroupId` to the products select so
`ProductRow` matches the test. Replace `productCount: kpi.productCount + 1` with
a `Set<string>` of `groupKey(product)` collected in the same reduce; return
`productCount: keys.size`. Keep quota/claimed/GMV sums per row.

- [ ] **Step 4: Change the tile unit**

`kpi-tiles.tsx`: `unit="SKU"` → `unit="Produk"`.

- [ ] **Step 5: Run the tests + typecheck**

Run: `yarn vitest run tests/session-query.test.ts`
then `COREPACK_ENABLE_STRICT=0 yarn run check`.
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/server/session-query.ts src/app/_components/kpi-tiles.tsx tests/session-query.test.ts
git commit -m "feat(admin): count product groups in session KPI"
```

---

### Task 8: Full verification and manual QA

**Files:** none expected; fix only what verification finds.

**Interfaces:**
- Consumes: every prior task.
- Produces: a verified branch.

- [ ] **Step 1: Full test suite**

Run: `yarn vitest run`
Expected: all tests pass.

- [ ] **Step 2: Lint + typecheck**

Run: `COREPACK_ENABLE_STRICT=0 yarn run check`
Expected: PASS.

- [ ] **Step 3: Confirm the migration is applied**

Ask the human to run `yarn db:migrate` if they have not. Do not run it.

- [ ] **Step 4: Manual QA (running app)**

Run `yarn dev`; verify in the app, not screenshots:

1. Import a 4-combination product → one roster header + 4 variants; panel reads
   `1 produk · 4 varian`.
2. Hide one variant pre-launch and live → it disappears from storefront chips;
   a cart holding it is rejected at checkout.
3. Configure one variant, then re-add its group while SCHEDULED → its
   price/quota/min/category unchanged; only missing variants appear.
4. Zero-stock variant visible and sold out; eye toggle still works.
5. Storefront: default variant selected; changing chip updates price/quota/
   image; add to cart carries that SKU; two variants of one group are two
   cart lines.
6. Legacy single-variant rows still render as plain cards with no chips.
7. v2 outage (or a fake failure): stock `—`, group add skips unknown, zero
   stays importable.

- [ ] **Step 5: Fix and commit only observed regressions**

Each fix goes in its own commit naming the symptom. Do not push.

---

## Self-Review Notes

- Spec coverage: schema/mapping (T1), grouping (T2), admin roster (T3), picker
  (T4), import/type (T5), storefront (T6), KPI (T7), verification (T8).
- Review Focus tests are placed in T2, T3, T4, T5, T7 as named above.
- Type names used consistently: `Groupable`, `ProductGroup`, `groupKey`,
  `groupByProduct`, `groupAddState`, `summarizeGroup`, `StorefrontProductGroup`,
  `pickDefaultVariant`, `isVariantBuyable`.
- Builder calls from the spec are implemented where they belong (chip threshold
  T6, order/summary T2/T3, KPI T7, PUT fan-out T3, DELETE loop T4, type rules
  T5, partial state T4).
- One spec line was internally inconsistent: "`✓ Ditambah` only when none is
  hidden" cannot hold for SCHEDULED, because re-posting a hidden rostered
  variant takes the reset-style upsert and destroys its config. Resolution:
  hidden rows count as present in SCHEDULED (unhide via the roster eye); in
  live sessions a hidden row makes the state partial, so `Tambah sisanya`
  re-posts the group and the server unhides it. Pinned by the `groupAddState`
  tests in T2.