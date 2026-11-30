import { Package, Refrigerator, Snowflake, type LucideIcon } from "lucide-react";

import type { StorageLocation } from "@/db/schema";

// Labels and icons for fridge / freezer / pantry, shared by the add form and
// the inventory list.
export const STORAGE_LOCATIONS: { value: StorageLocation; label: string; icon: LucideIcon }[] = [
  { value: "fridge", label: "Fridge", icon: Refrigerator },
  { value: "freezer", label: "Freezer", icon: Snowflake },
  { value: "pantry", label: "Pantry", icon: Package },
];

export const LOCATION_META = Object.fromEntries(
  STORAGE_LOCATIONS.map((l) => [l.value, l]),
) as Record<StorageLocation, (typeof STORAGE_LOCATIONS)[number]>;
