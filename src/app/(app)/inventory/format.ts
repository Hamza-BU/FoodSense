import type { ItemUnit } from "@/db/constants";

const PLURAL_UNITS: Partial<Record<ItemUnit, [string, string]>> = {
  item: ["item", "items"],
  pack: ["pack", "packs"],
  bunch: ["bunch", "bunches"],
};

/** "1 item", "3 packs", "500 g", "1.5 kg". */
export function formatQuantity(quantity: number, unit: ItemUnit): string {
  const amount = quantity.toLocaleString(undefined, { maximumFractionDigits: 3 });
  const forms = PLURAL_UNITS[unit];
  if (!forms) return `${amount} ${unit}`;
  return `${amount} ${quantity === 1 ? forms[0] : forms[1]}`;
}
