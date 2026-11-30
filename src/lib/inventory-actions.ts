"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import {
  categories,
  inventoryItems,
  ITEM_UNITS,
  itemEvents,
  storageLocation,
} from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { addDays, isCalendarDate, predictExpiryDate, today } from "@/lib/expiry";
import { getShelfLifeDays } from "@/lib/expiry-server";
import { getMembership, requireActiveHousehold } from "@/lib/household";

// Inventory server actions. Like the household actions, each one:
//  1. gets the user from the verified session (requireUser),
//  2. validates input with zod,
//  3. works only in a household whose membership was checked on the server.
// Expiry dates are always recomputed here from the shelf-life rules; the
// client's predicted date is only a preview and is never sent or trusted.

export type AddItemField =
  | "name"
  | "categorySlug"
  | "quantity"
  | "unit"
  | "location"
  | "purchaseDate"
  | "printedDate"
  | "ownerId"
  | "price";

export type AddItemState =
  | { status: "idle" }
  | {
      status: "error";
      formError?: string;
      fieldErrors: Partial<Record<AddItemField, string>>;
    }
  | { status: "success"; itemId: string; itemName: string };

const QUANTITY_RE = /^\d{1,6}(\.\d{1,3})?$/;
const PRICE_RE = /^(\d{1,5}(\.\d{0,2})?|\.\d{1,2})$/;

/** "3.4" → 340. Parsed from the string, so there's no floating-point rounding. */
function dollarsToCents(value: string): number {
  const [whole = "", frac = ""] = value.split(".");
  return Number(whole || "0") * 100 + Number(frac.padEnd(2, "0"));
}

const calendarDate = (message: string) =>
  z.string().trim().refine(isCalendarDate, { error: message });

const addItemSchema = z
  .object({
    householdId: z.uuid({ error: "Invalid household." }),
    name: z
      .string()
      .trim()
      .min(1, { error: "Enter a name." })
      .max(100, { error: "Keep the name under 100 characters." }),
    categorySlug: z.string().trim().min(1, { error: "Choose a category." }),
    quantity: z
      .string()
      .trim()
      .regex(QUANTITY_RE, { error: "Enter a quantity like 1, 2.5 or 500." })
      .transform(Number)
      .refine((n) => n > 0, { error: "Quantity must be more than 0." }),
    unit: z.enum(ITEM_UNITS, { error: "Choose a unit." }),
    location: z.enum(storageLocation.enumValues, { error: "Choose where it's stored." }),
    purchaseDate: calendarDate("Enter the purchase date."),
    usePrinted: z.enum(["true", "false"]).transform((v) => v === "true"),
    printedDate: z.string().trim(),
    ownerId: z.union([z.literal(""), z.uuid({ error: "Invalid owner." })]),
    price: z
      .string()
      .trim()
      .transform((v) => v.replace(/^\$\s*/, ""))
      .refine((v) => v === "" || PRICE_RE.test(v), {
        error: "Enter a price like 3.49.",
      })
      .transform((v) => (v === "" ? null : dollarsToCents(v))),
  })
  .superRefine((data, ctx) => {
    // The server doesn't know the user's timezone, so allow one day ahead of
    // UTC (the furthest-ahead timezones are UTC+14).
    if (data.purchaseDate > addDays(today("UTC"), 1)) {
      ctx.addIssue({
        code: "custom",
        path: ["purchaseDate"],
        message: "The purchase date can't be in the future.",
      });
    }
    if (data.usePrinted) {
      if (!isCalendarDate(data.printedDate)) {
        ctx.addIssue({
          code: "custom",
          path: ["printedDate"],
          message: "Enter the date printed on the pack.",
        });
      } else if (data.printedDate < data.purchaseDate) {
        ctx.addIssue({
          code: "custom",
          path: ["printedDate"],
          message: "The printed date can't be before the purchase date.",
        });
      }
    }
  });

const FIELDS = new Set<string>([
  "name",
  "categorySlug",
  "quantity",
  "unit",
  "location",
  "purchaseDate",
  "printedDate",
  "ownerId",
  "price",
]);

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function fieldError(
  field: AddItemField,
  message: string,
): Extract<AddItemState, { status: "error" }> {
  return { status: "error", fieldErrors: { [field]: message } };
}

export async function addInventoryItem(
  _prev: AddItemState,
  formData: FormData,
): Promise<AddItemState> {
  const user = await requireUser();

  const parsed = addItemSchema.safeParse({
    householdId: formString(formData, "householdId"),
    name: formString(formData, "name"),
    categorySlug: formString(formData, "categorySlug"),
    quantity: formString(formData, "quantity"),
    unit: formString(formData, "unit"),
    location: formString(formData, "location"),
    purchaseDate: formString(formData, "purchaseDate"),
    usePrinted: formString(formData, "usePrinted") || "false",
    printedDate: formString(formData, "printedDate"),
    ownerId: formString(formData, "ownerId"),
    price: formString(formData, "price"),
  });

  if (!parsed.success) {
    const fieldErrors: Partial<Record<AddItemField, string>> = {};
    let formError: string | undefined;
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      if (FIELDS.has(key)) {
        fieldErrors[key as AddItemField] ??= issue.message;
      } else {
        formError ??= issue.message;
      }
    }
    return { status: "error", formError, fieldErrors };
  }
  const input = parsed.data;

  // Verifies the user is a member of the active household (redirects to
  // /login or /onboarding otherwise).
  const household = await requireActiveHousehold();
  if (input.householdId !== household.id) {
    // The user switched households in another tab after opening this form.
    // Don't silently add the item to a household they weren't looking at.
    return {
      status: "error",
      formError: `You've switched to "${household.name}" since opening this form. Reload the page and try again.`,
      fieldErrors: {},
    };
  }

  const [category] = await db
    .select({ slug: categories.slug })
    .from(categories)
    .where(eq(categories.slug, input.categorySlug))
    .limit(1);
  if (!category) return fieldError("categorySlug", "Choose a category.");

  if (input.ownerId && !(await getMembership(input.ownerId, household.id))) {
    return fieldError("ownerId", "That person isn't in this household.");
  }

  // Recompute the expiry from the rules; never trust a date from the client.
  const days = await getShelfLifeDays(input.categorySlug, input.location);
  const { expiryDate, expirySource } = predictExpiryDate({
    purchaseDate: input.purchaseDate,
    days,
    printedDate: input.usePrinted ? input.printedDate : null,
  });

  let itemId: string;
  try {
    itemId = await db.transaction(async (tx) => {
      const [item] = await tx
        .insert(inventoryItems)
        .values({
          householdId: household.id,
          name: input.name,
          categorySlug: input.categorySlug,
          quantity: input.quantity,
          unit: input.unit,
          location: input.location,
          purchaseDate: input.purchaseDate,
          expiryDate,
          expirySource,
          ownerId: input.ownerId || null,
          priceCents: input.price,
          createdBy: user.id,
        })
        .returning({ id: inventoryItems.id });

      await tx.insert(itemEvents).values({
        householdId: household.id,
        itemId: item.id,
        userId: user.id,
        type: "added",
        itemName: input.name,
        categorySlug: input.categorySlug,
        quantity: input.quantity,
        unit: input.unit,
        location: input.location,
        priceCents: input.price,
      });

      return item.id;
    });
  } catch (error) {
    console.error("addInventoryItem failed", error);
    return {
      status: "error",
      formError: "Couldn't save the item. Please try again.",
      fieldErrors: {},
    };
  }

  revalidatePath("/inventory");
  return { status: "success", itemId, itemName: input.name };
}
