// Plain values shared by the schema and client code. No imports, so client
// components can use them without pulling Drizzle into the browser bundle.

// Allowed values for inventory_items.unit.
export const ITEM_UNITS = ["item", "g", "kg", "ml", "l", "oz", "lb", "pack", "bunch"] as const;
export type ItemUnit = (typeof ITEM_UNITS)[number];
