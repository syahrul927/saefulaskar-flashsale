/**
 * Shared pure grouping helpers for variant products.
 *
 * Server-safe: no React, no DOM. These run on both the admin side (roster,
 * picker) and the storefront/KPI side, so they must not import anything with
 * browser-only or React-runtime code. The input shapes are consumed
 * structurally — anything that satisfies `Groupable` (e.g. `PickerRow`,
 * `SessionProduct`, `StorefrontProduct`) works.
 *
 * Grouping is keyed by the Jubelio item group id when the row is group-aware;
 * legacy rows (no group id) fall back to a namespaced item key so a group id
 * and an item id can never collide in the same map.
 */

/** Minimal row shape grouping consumes. Structural — callers keep their types. */
export type Groupable = {
  itemId: number;
  itemGroupId: number | null | undefined;
  itemGroupName: string | null;
  productName?: string | null;
};

/** One product group: the stable sort key, its display name, and its variants. */
export type ProductGroup<T extends Groupable> = {
  key: string;
  productName: string;
  variants: T[];
};

/**
 * Stable map key for a row. `group:<id>` when the Jubelio group id is a
 * number, else the namespaced `item:<itemId>` fallback for legacy rows.
 */
export function groupKey(
  row: Pick<Groupable, "itemId" | "itemGroupId">,
): string {
  return typeof row.itemGroupId === "number"
    ? `group:${row.itemGroupId}`
    : `item:${row.itemId}`;
}

/**
 * Bucket `rows` into product groups by `groupKey`, keeping every variant
 * (nothing dropped, including hidden rows). Groups are sorted by product name
 * then key; each group's variants are sorted by variant label then item id (a
 * canonical order for pickers and rosters). The product name is taken from the
 * first row of the group in input order, falling back to its variant label,
 * then to a readable `Item #<id>` placeholder. Input rows are not mutated.
 */
export function groupByProduct<T extends Groupable>(
  rows: readonly T[],
): ProductGroup<T>[] {
  const groups = new Map<string, ProductGroup<T>>();
  for (const row of rows) {
    const key = groupKey(row);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        productName:
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- empty productName/label must fall through, so `||` not `??`
          row.productName?.trim() || row.itemGroupName || `Item #${row.itemId}`,
        variants: [],
      };
      groups.set(key, group);
    }
    group.variants.push(row);
  }

  return [...groups.values()]
    .sort(
      (a, b) =>
        a.productName.localeCompare(b.productName) ||
        a.key.localeCompare(b.key),
    )
    .map((group) => {
      group.variants.sort(
        (a, b) =>
          (a.itemGroupName ?? "").localeCompare(b.itemGroupName ?? "") ||
          a.itemId - b.itemId,
      );
      return group;
    });
}

/**
 * Add-state of a product group on a session: is every variant rostered, and
 * (when live) is every rostered variant visible?
 *
 * - `none` — no variant has a roster row.
 * - `partial` — some variants are missing, or (live only) a rostered variant
 *   is hidden so a re-add would be needed to unhide it.
 * - `done` — every variant is rostered and visible for live output.
 *
 * SCHEDULED treats hidden rows as present because re-posting the group takes
 * the reset-style upsert, which would wipe each variant's per-variant config;
 * unhiding is the roster eye's job, not a re-add. In live mode hidden rows
 * count as missing-in-action, since the storefront hides them.
 */
export function groupAddState(
  variants: readonly { itemId: number }[],
  rostered: readonly { itemId: number; hidden: boolean }[],
  isLive: boolean,
): "none" | "partial" | "done" {
  const hiddenByItemId = new Map<number, boolean>();
  for (const row of rostered) {
    hiddenByItemId.set(row.itemId, row.hidden);
  }

  const present = variants.filter((v) => hiddenByItemId.has(v.itemId));
  if (present.length === 0) return "none";
  if (present.length < variants.length) return "partial";
  if (isLive && present.some((v) => hiddenByItemId.get(v.itemId) === true)) {
    return "partial";
  }
  return "done";
}
