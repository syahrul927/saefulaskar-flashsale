import { describe, expect, it } from "vitest";

import {
  canSaveRow,
  categoryText,
  dirtyPatches,
  filterCatalogGroups,
  groupAddPayload,
  mergeProductsById,
  selectedItemIds,
  shouldLoadCatalog,
  summarizeGroup,
  type SearchResult,
  type SessionProduct,
} from "@/app/_components/product-picker";
import { groupByProduct } from "@/server/product-groups";

const valid = { quota: "50", minOrder: "2", flashPrice: "150000" };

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

function rosterRow(itemId: number, overrides: Partial<SessionProduct> = {}) {
  return {
    id: `row-${itemId}`,
    itemId,
    skuCode: `SKU-${itemId}`,
    itemGroupName: `Produk ${itemId}`,
    itemGroupId: null,
    productName: `Produk ${itemId}`,
    originalPrice: 100000,
    sessionQuota: 50,
    claimed: 0,
    minOrder: 1,
    flashPrice: 99000,
    category: null,
    type: "single" as SessionProduct["type"],
    hidden: false,
    availableStock: null,
    ...overrides,
  } satisfies SessionProduct;
}

describe("canSaveRow", () => {
  it("accepts a fully valid numeric draft", () => {
    expect(canSaveRow(valid)).toBe(true);
    // Flash price 0 is allowed (server schema: int().nonnegative()).
    expect(canSaveRow({ ...valid, flashPrice: "0" })).toBe(true);
  });

  it("blocks a cleared cell so Number(\"\") === 0 is never sent", () => {
    expect(canSaveRow({ ...valid, quota: "" })).toBe(false);
    expect(canSaveRow({ ...valid, minOrder: "" })).toBe(false);
    expect(canSaveRow({ ...valid, flashPrice: "" })).toBe(false);
    expect(canSaveRow({ ...valid, quota: "   " })).toBe(false);
  });

  it("blocks zero or negative quota/min-order drafts", () => {
    expect(canSaveRow({ ...valid, quota: "0" })).toBe(false);
    expect(canSaveRow({ ...valid, quota: "-3" })).toBe(false);
    expect(canSaveRow({ ...valid, minOrder: "0" })).toBe(false);
    expect(canSaveRow({ ...valid, flashPrice: "-100" })).toBe(false);
  });

  it("blocks non-integer or non-numeric junk before it reaches the API", () => {
    expect(canSaveRow({ ...valid, quota: "1.5" })).toBe(false);
    expect(canSaveRow({ ...valid, flashPrice: "abc" })).toBe(false);
    expect(canSaveRow({ ...valid, flashPrice: "Infinity" })).toBe(false);
  });
});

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
  it("SCHEDULED treats a hidden rostered row as rostered (state is about rows)", () => {
    const payload = groupAddPayload(
      kabel,
      [{ itemId: 12, hidden: true }],
      false,
    );
    expect(payload.map((v) => v.itemId)).toEqual([11, 13]);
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
  it("trims surrounding whitespace before matching", () => {
    expect(filterCatalogGroups(rows, "  nylon  ").map((g) => g.key)).toEqual(["group:1868"]);
  });
  it("never matches on price or stock digits", () => {
    expect(filterCatalogGroups(rows, "10000")).toEqual([]);
  });
  it("caps groups at the limit (default 100)", () => {
    const big = Array.from({ length: 150 }, (_, i) =>
      searchRow(i + 1, {
        itemGroupId: i + 1,
        itemGroupName: `Produk ${i}`,
        productName: `Produk ${i}`,
      }),
    );
    expect(filterCatalogGroups(big, "produk")).toHaveLength(100);
    expect(filterCatalogGroups(big, "produk", 5)).toHaveLength(5);
  });
});

describe("categoryText", () => {
  it("shows null categories as Umum", () => {
    expect(categoryText(null)).toBe("Umum");
  });

  it("shows legacy empty-string imports (POST default) as Umum, not blank", () => {
    expect(categoryText("")).toBe("Umum");
    expect(categoryText("  ")).toBe("Umum");
  });

  it("passes real categories through", () => {
    expect(categoryText("Aksesoris")).toBe("Aksesoris");
  });
});

describe("selectedItemIds", () => {
  it("indexes the roster by itemId for the picker toggle lookup", () => {
    const ids = selectedItemIds([rosterRow(11), rosterRow(12)]);
    expect([...ids].sort()).toEqual([11, 12]);
    expect(ids.has(11)).toBe(true);
    expect(ids.has(13)).toBe(false);
  });

  it("counts every roster row once for the `N dipilih` footer", () => {
    expect(selectedItemIds([rosterRow(1), rosterRow(2), rosterRow(3)]).size).toBe(3);
    expect(selectedItemIds([]).size).toBe(0);
  });
});

describe("mergeProductsById", () => {
  it("appends freshly added items keyed by itemId", () => {
    const merged = mergeProductsById([rosterRow(1)], [rosterRow(2)]);
    expect(merged.map((p) => p.itemId)).toEqual([1, 2]);
  });

  it("replaces an existing row in place instead of duplicating it", () => {
    const stale = rosterRow(1, { sessionQuota: 10 });
    const fresh = rosterRow(1, { sessionQuota: 77 });
    const merged = mergeProductsById([rosterRow(9), stale], [fresh]);
    expect(merged.map((p) => p.itemId)).toEqual([9, 1]);
    expect(merged[1]?.sessionQuota).toBe(77);
  });

  it("merges a multi-item POST response in one pass", () => {
    const merged = mergeProductsById([], [rosterRow(5), rosterRow(6)]);
    expect(selectedItemIds(merged).size).toBe(2);
  });

  it("leaves the roster untouched for an empty incoming list", () => {
    const prev = [rosterRow(1)];
    expect(mergeProductsById(prev, [])).toEqual(prev);
  });
});

/**
 * What POST/PUT actually answer: the raw drizzle row — roster fields yes, v2
 * join no. `image` and `availableStock` keys are ABSENT (only GET joins them
 * from the v2 map), so a merge that replaces a row wholesale loses both.
 */
function postedRow(
  itemId: number,
  overrides: Partial<SessionProduct> = {},
): SessionProduct {
  const bare: Partial<SessionProduct> = rosterRow(itemId, overrides);
  delete bare.availableStock;
  delete bare.image;
  return bare as SessionProduct;
}

describe("mergeProductsById keeps the roster's live v2 fields", () => {
  it("a freshly added row keeps the thumbnail the admin just saw", () => {
    const picked = catalogRow(7, "Sepeda Listrik X1", "SKU-SPD-X1", {
      image: "https://cdn.jubelio.example/7.jpg",
      stock: 12,
    });
    const merged = mergeProductsById([], [postedRow(7)], [picked]);
    expect(merged[0]?.image).toBe("https://cdn.jubelio.example/7.jpg");
    expect(merged[0]?.availableStock).toBe(12);
  });

  it("a saved row keeps its thumbnail and stock across the PUT replace", () => {
    const prev = [
      rosterRow(3, {
        image: "https://cdn.jubelio.example/3.jpg",
        availableStock: -14,
      }),
    ];
    const merged = mergeProductsById(prev, [
      postedRow(3, { sessionQuota: 4 }),
    ]);
    expect(merged.map((p) => p.itemId)).toEqual([3]);
    expect(merged[0]?.sessionQuota).toBe(4);
    expect(merged[0]?.image).toBe("https://cdn.jubelio.example/3.jpg");
    // Raw negatives survive untouched (parity with the dashboard).
    expect(merged[0]?.availableStock).toBe(-14);
  });

  it("a picked row with no v2 data still merges with both fallbacks", () => {
    // Letter tile + "—", never a stale value: the answer is null, not absent.
    const picked = catalogRow(8, "Helm Standar", "SKU-HELM-08");
    const merged = mergeProductsById([], [postedRow(8)], [picked]);
    expect(merged[0]?.image).toBeNull();
    expect(merged[0]?.availableStock).toBeNull();
  });

  it("two-arg merges behave exactly as before for full SessionProduct rows", () => {
    const stale = rosterRow(1, { sessionQuota: 10, availableStock: 5 });
    const fresh = rosterRow(1, {
      sessionQuota: 77,
      image: "https://cdn.jubelio.example/new.jpg",
    });
    const merged = mergeProductsById([stale], [fresh]);
    expect(merged[0]?.sessionQuota).toBe(77);
    expect(merged[0]?.availableStock).toBe(5);
    expect(merged[0]?.image).toBe("https://cdn.jubelio.example/new.jpg");
  });
});

function catalogRow(
  itemId: number,
  itemGroupName: string,
  skuCode: string,
  overrides: Partial<SearchResult> = {},
): SearchResult {
  return {
    itemId,
    skuCode,
    itemGroupName,
    itemGroupId: null,
    productName: itemGroupName,
    price: 1000,
    minOrder: 1,
    stock: null,
    image: null,
    ...overrides,
  };
}

describe("shouldLoadCatalog", () => {
  const fresh = { open: true, loaded: false, inFlight: false, errored: false };

  it("fetches once: dialog open, nothing loaded, nothing in flight", () => {
    expect(shouldLoadCatalog(fresh)).toBe(true);
  });

  it("never fetches while the dialog is closed", () => {
    expect(shouldLoadCatalog({ ...fresh, open: false })).toBe(false);
  });

  it("never refetches once the catalog has arrived", () => {
    expect(shouldLoadCatalog({ ...fresh, loaded: true })).toBe(false);
  });

  it("never overlaps an in-flight request", () => {
    expect(shouldLoadCatalog({ ...fresh, inFlight: true })).toBe(false);
  });

  it("does NOT auto-retry after a failed load (final review C-1 loop pin)", () => {
    // The failure path flips `inFlight` false while `catalog` stays null —
    // without the `errored` guard that state change re-runs the effect and
    // every cycle is one fresh upstream hit (toast storm + ERP hammering).
    // Retry is deliberate: close/reopen resets `errored`.
    expect(shouldLoadCatalog({ ...fresh, errored: true })).toBe(false);
  });

  it("retries after close+reopen: errored cleared, guard opens again", () => {
    expect(shouldLoadCatalog({ ...fresh, errored: false })).toBe(true);
  });
});

describe("dirtyPatches", () => {
  /** Draft-map shorthand: the picker's `Map<number, draft>` shape. */
  const drafts = (
    entries: Array<[number, { quota: string; minOrder: string; flashPrice: string }]>,
  ) => new Map(entries);

  it("returns [] for a row with no draft and for a row whose draft equals the saved values", () => {
    const products = [rosterRow(1)]; // saved: quota 50, min 1, flash 99000
    expect(dirtyPatches(products, drafts([]))).toEqual([]);
    expect(
      dirtyPatches(products, drafts([[1, { quota: "50", minOrder: "1", flashPrice: "99000" }]])),
    ).toEqual([]);
  });

  it("emits exactly one patch with only `sessionQuota` when quota alone changed", () => {
    const products = [rosterRow(1), rosterRow(2)];
    const patches = dirtyPatches(
      products,
      drafts([
        [1, { quota: "75", minOrder: "1", flashPrice: "99000" }],
        [2, { quota: "40", minOrder: "3", flashPrice: "80000" }],
      ]),
    );
    const first = patches.find((p) => p.itemId === 1);
    expect(patches).toHaveLength(2);
    expect(first?.patch).toEqual({ sessionQuota: 75 });
    expect(patches[1]?.patch).toEqual({
      sessionQuota: 40,
      minOrder: 3,
      flashPrice: 80000,
    });
  });

  it("ignores an empty cell — it yields no patch key, never a 0", () => {
    const products = [rosterRow(1)];
    // Empty quota among otherwise-saved values → the row is not dirty at all.
    expect(
      dirtyPatches(products, drafts([[1, { quota: "", minOrder: "1", flashPrice: "99000" }]])),
    ).toEqual([]);
    // Empty quota alongside a real change → patch without `sessionQuota`.
    expect(
      dirtyPatches(products, drafts([[1, { quota: "", minOrder: "2", flashPrice: "99000" }]])),
    ).toEqual([{ itemId: 1, patch: { minOrder: 2 } }]);
  });

  it("treats string \"50\" as number 50 — an equal draft is not dirty", () => {
    const products = [rosterRow(1, { sessionQuota: 50, minOrder: 50, flashPrice: 50 })];
    expect(
      dirtyPatches(products, drafts([[1, { quota: "50", minOrder: "50", flashPrice: "50" }]])),
    ).toEqual([]);
  });

  it("skips unparsable drafts silently and leaves untouched rows absent", () => {
    const products = [rosterRow(1), rosterRow(2), rosterRow(3)];
    const patches = dirtyPatches(
      products,
      drafts([
        // Every numeric field unparsable or equal → the row never appears.
        [1, { quota: "1.5", minOrder: "abc", flashPrice: "99000" }],
        [2, { quota: "999", minOrder: "1", flashPrice: "99000" }],
        // row 3 has no draft entry at all
      ]),
    );
    expect(patches).toEqual([{ itemId: 2, patch: { sessionQuota: 999 } }]);
  });
});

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
