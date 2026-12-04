"use client";

import { useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatRupiah } from "@/lib/format";
import { PRODUCT_TYPE_LABELS, type ProductType } from "@/server/db/schema";
import { capForProduct } from "./cart-rules";
import { pillIdFor } from "./category-pills";
import { ProductThumb } from "./product-thumb";
import { StatusBadge } from "./status-badge";
import { isVariantBuyable, pickDefaultVariant } from "./variant-selection";
import { useCartContext } from "./cart-context";

/** One group's placeholder on the page grid — the single session-product id
 * that uniquifies rows of the SAME item (two variants of one group never share
 * an itemId). */
export type StorefrontProduct = {
  id: string;
  itemId: number;
  skuCode: string | null;
  itemGroupName: string | null;
  /** Jubelio masters identity (Task 1/3) — `null` on legacy rows, which stay
   *  their own single-variant group. */
  itemGroupId: number | null;
  /** Item-level product name from Jubelio masters — the group card title. */
  productName: string | null;
  originalPrice: number;
  sessionQuota: number;
  claimed: number;
  minOrder: number;
  flashPrice: number;
  category: string | null;
  availableStock: number | null;
  /** v2 thumbnail URL stored at import — null → letter tile. */
  image: string | null;
  type: ProductType;
};

/**
 * One storefront product group (Task 6): variants collapse under a single
 * card, holding the item-level product name and a never-empty variant list in
 * canonical (sorted) order. Same shape as the admin picker's `ProductGroup`,
 * aliased so the customer card and the admin roster never share a coupling.
 */
export type StorefrontProductGroup = {
  key: string;
  productName: string;
  variants: StorefrontProduct[]; // never empty
};

/** Variant label shared by the picker chips and the Select options — bare
 * skuCode stands in for a missing item-group name. */
function variantLabel(v: StorefrontProduct): string {
  return v.itemGroupName ?? v.skuCode ?? `SKU ${v.itemId}`;
}

/** Legacy per-variant display title — `itemGroupName`, else a `SKU …` prefix
 * (pre-group card copy). Used for the card title of single-variant groups,
 * the thumbnail alt and the cart-line name. */
function legacyVariantTitle(v: StorefrontProduct): string {
  return v.itemGroupName ?? `SKU ${v.skuCode ?? v.itemId}`;
}

/** Group card title. Single-variant groups keep the pre-group per-variant
 * expression (`itemGroupName ?? SKU …`): `groupByProduct` would otherwise
 * degrade a legacy row (no product name, no group name) to `Item #<id>`.
 * Multi-variant groups always carry a non-empty `group.productName`. */
function groupTitle(group: StorefrontProductGroup): string {
  if (group.variants.length === 1) {
    return legacyVariantTitle(group.variants[0]!);
  }
  return group.productName;
}

type ProductCardProps = {
  group: StorefrontProductGroup;
};

/**
 * Customer product card — mockup transplant (design.html:519-598), now one
 * card per product GROUP (Task 6). The first buyable variant renders:
 * aspect-square brand-orange letter-tile frame with floating category pill +
 * MOQ badge, mono price block, a low-stock "sisa N" callout, the
 * brand-gradient quota bar and a whiteout sold-out overlay. Variants pick
 * via chips up to 5 (shadcn `Select` above); chips of sold-out variants are
 * disabled and struck through. Quick-add at minOrder; cart logic unchanged,
 * CTA disabled while the SELECTED variant is sold out.
 */
function ProductCard({ group }: ProductCardProps) {
  const { add } = useCartContext();
  // Lazy initializer — the picker's always-selected default is correct on
  // first paint (no flash of an unselected state, no hydration gap).
  const [selectedId, setSelectedId] = useState<string | undefined>(
    () => pickDefaultVariant(group.variants)?.id,
  );
  const selected =
    group.variants.find((v) => v.id === selectedId) ?? group.variants[0]!;
  const first = group.variants[0]!;

  const remaining = selected.sessionQuota - selected.claimed;
  // Same ceiling the cart enforces (`cart-rules`, mirroring the server
  // checkout guard): when no legal quantity fits — quota exhausted, stock
  // ≤ 0, or the remainder below `minOrder` — the selected variant is sold out.
  const soldOut = !isVariantBuyable(selected);
  const lowStock =
    remaining <= Math.max(10, Math.ceil(selected.sessionQuota * 0.15));
  const quotaPercent =
    selected.sessionQuota > 0
      ? Math.min(
          100,
          Math.round((selected.claimed / selected.sessionQuota) * 100),
        )
      : 0;

  const handleAdd = () => {
    // The cap travels with the line (`cart-rules` mirrors the server
    // checkout guard); the context owns the feedback toast so the stated
    // quantity is the one that actually landed after clamping.
    add(
      {
        sessionProductId: selected.id,
        itemId: selected.itemId,
        name: legacyVariantTitle(selected),
        sku: selected.skuCode ?? "",
        price: selected.flashPrice,
        originalPrice: selected.originalPrice,
        minOrder: selected.minOrder,
        image: selected.image,
        maxQty: capForProduct(selected),
      },
      selected.minOrder,
    );
  };

  // Which variants the picker offers. Sold-out copies stay listed but can
  // never be picked — the default skips them, a click on a disabled chip does
  // nothing, and the base-ui Select itself refuses disabled items.
  const showSelector = group.variants.length > 1;
  const showChips = group.variants.length <= 5;

  return (
    <div className="flex h-full flex-col rounded-2xl border border-neutral-200 bg-white p-3.5 transition hover:border-neutral-300 hover:shadow-md dark:border-border dark:bg-card">
      {/* Thumb frame — v2 photo over the letter tile (tile = null/broken
          fallback, mockup D6 resting state). */}
      <div className="relative mb-3 flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-neutral-200/80 bg-neutral-100">
        <ProductThumb
          src={selected.image}
          alt={legacyVariantTitle(selected)}
          letter={variantLabel(selected).slice(0, 1).toUpperCase() ?? "?"}
        />

        {/* Category pill overlay — top-left, floats over the tile. */}
        <span className="absolute left-2 top-2 rounded-md border border-neutral-200 bg-white/95 px-2 py-0.5 font-mono text-[10px] font-bold text-neutral-800 backdrop-blur">
          {pillIdFor(first.category)}
        </span>

        {/* MOQ badge — top-right. */}
        <span className="absolute right-2 top-2">
          <StatusBadge tone="orange">MIN: {selected.minOrder}</StatusBadge>
        </span>

        {soldOut && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/90 backdrop-blur-[2px]">
            <StatusBadge tone="neutral">KUOTA HABIS</StatusBadge>
          </div>
        )}
      </div>

      <p className="line-clamp-2 min-h-10 text-[13px] font-semibold leading-tight text-neutral-950 dark:text-neutral-50">
        {groupTitle(group)}
      </p>

      <div className="mt-1 flex items-center gap-1.5">
        <span className="font-mono text-[10px] text-neutral-400">
          SKU:{" "}
          <span className="font-bold text-neutral-600 dark:text-neutral-300">
            {selected.skuCode ?? "—"}
          </span>
        </span>
        {/* Group-wide badge reads the FIRST variant's type — even when the
            selected chip is a sibling, the card speaks for the group (same
            source as the category pill). */}
        {first.type !== "single" && (
          <span className="rounded-md border border-neutral-200 bg-neutral-100 px-1.5 font-mono text-[9px] font-bold uppercase text-neutral-600 dark:border-border dark:bg-neutral-900 dark:text-neutral-300">
            {PRODUCT_TYPE_LABELS[first.type]}
          </span>
        )}
      </div>

      {/* Variant picker — chips up to 5 variants, one shadcn Select above.
          Absent entirely for single-variant groups. */}
      {showSelector && (
        <div className="mt-2.5">
          {showChips ? (
            <div
              role="group"
              aria-label="Pilih varian"
              className="flex flex-wrap gap-1.5"
            >
              {group.variants.map((variant) => {
                const label = variantLabel(variant);
                const buyable = isVariantBuyable(variant);
                const active = variant.id === selected.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    disabled={!buyable}
                    aria-pressed={active}
                    aria-label={
                      buyable ? undefined : `${label}, kuota habis`
                    }
                    onClick={() => setSelectedId(variant.id)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-semibold transition",
                      active
                        ? // The same dark/active fill the site uses for a
                          // pressed pill (`CategoryPills`, `FilterPill`).
                          "border-neutral-900 bg-neutral-900 font-bold text-white dark:border-neutral-50 dark:bg-neutral-50 dark:text-neutral-900"
                        : "border-neutral-200 bg-white text-neutral-600 hover:border-neutral-300 hover:text-neutral-900 dark:border-border dark:bg-card dark:text-muted-foreground dark:hover:text-foreground",
                      !buyable && "cursor-not-allowed opacity-50 line-through",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <Select
              value={selected.id}
              onValueChange={(v) => v && setSelectedId(v)}
            >
              <SelectTrigger
                aria-label="Pilih varian"
                className="w-full rounded-full border border-neutral-200 bg-white text-neutral-900 dark:border-border dark:bg-card dark:text-neutral-50"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {group.variants.map((variant) => (
                  <SelectItem
                    key={variant.id}
                    value={variant.id}
                    disabled={!isVariantBuyable(variant)}
                  >
                    {variantLabel(variant)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}

      <div className="mt-2 flex items-baseline gap-2">
        <span className="font-mono text-base font-bold text-neutral-950 dark:text-neutral-50">
          {formatRupiah(selected.flashPrice)}
        </span>
        {selected.originalPrice > selected.flashPrice && (
          <span className="font-mono text-[10px] text-neutral-400 line-through">
            {formatRupiah(selected.originalPrice)}
          </span>
        )}
      </div>

      {lowStock && remaining > 0 && (
        <p className="mt-1 font-mono text-[10px] font-bold text-brand-action">
          sisa {remaining}
        </p>
      )}

      {/* Quota bar — brand-gradient fill on a thin neutral track
          (design.html:558-569). Hand-built divs: the shadcn `Progress`
          wrapper force-appends its own track after children, which would
          render a second bar next to a restyled one. */}
      <div className="mt-3">
        <div className="mb-1 flex justify-between font-mono text-[10px] text-neutral-500">
          <span>
            Terjual {selected.claimed}
            {selected.sessionQuota > 0 ? ` / ${selected.sessionQuota}` : ""}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`Terjual ${quotaPercent}% dari kuota`}
          aria-valuenow={quotaPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-full overflow-hidden rounded-full border border-neutral-200/60 bg-neutral-100 dark:border-border dark:bg-neutral-800"
        >
          <div
            className="h-full bg-gradient-to-r from-brand-primary to-brand-secondary transition-all duration-300"
            style={{ width: `${quotaPercent}%` }}
          />
        </div>
      </div>

      <div className="mt-auto pt-3">
        <Button
          type="button"
          variant="ink"
          size="sm"
          className="w-full"
          disabled={soldOut}
          onClick={handleAdd}
        >
          <PlusIcon weight="bold" />
          {soldOut ? "KUOTA HABIS" : `Tambah ${selected.minOrder}`}
        </Button>
      </div>
    </div>
  );
}

export { ProductCard };
