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
import {
  addDays,
  expiryAfterEdit,
  isCalendarDate,
  predictExpiryDate,
  today,
} from "@/lib/expiry";
import { getShelfLifeDays } from "@/lib/expiry-server";
import { classifyCode, normalizeBarcode, stripOrganic } from "@/lib/barcode";
import { getMembership, requireActiveHousehold } from "@/lib/household";
import {
  getItemForUser,
  updateItemVersioned,
  VERSION_CONFLICT_MESSAGE,
  VersionConflictError,
} from "@/lib/item-access";
import { eventSnapshot } from "@/lib/item-math";
import { rememberUserPlu } from "@/lib/plu";
import { rememberUserProduct } from "@/lib/products";

// Add and edit (the item form). Like the household actions, each one:
//  1. gets the user from the verified session (requireUser),
//  2. validates input with zod,
//  3. works only in a household whose membership was checked on the server.
// Expiry dates are always recomputed here from the shelf-life rules; the
// client's predicted date is only a preview and is never sent or trusted.
// The only expiry dates taken from the client are ones the user typed
// (a printed date, or a manual override when editing).

export type ItemFormField =
  | "name"
  | "categorySlug"
  | "quantity"
  | "unit"
  | "location"
  | "purchaseDate"
  | "printedDate"
  | "expiryDate"
  | "ownerId"
  | "price";

export type ItemFormState =
  | { status: "idle" }
  | {
      status: "error";
      formError?: string;
      fieldErrors: Partial<Record<ItemFormField, string>>;
      /** The item changed or vanished on the server: the client should refresh. */
      conflict?: boolean;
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

// Fields shared by the add and edit forms.
const itemFields = {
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
  ownerId: z.union([z.literal(""), z.uuid({ error: "Invalid owner." })]),
  price: z
    .string()
    .trim()
    .transform((v) => v.replace(/^\$\s*/, ""))
    .refine((v) => v === "" || PRICE_RE.test(v), { error: "Enter a price like 3.49." })
    .transform((v) => (v === "" ? null : dollarsToCents(v))),
};

/** Adds an issue if `date` is set but invalid or before the purchase date. */
function checkExpiryInput(
  ctx: z.RefinementCtx,
  field: "printedDate" | "expiryDate",
  date: string,
  purchaseDate: string,
  missingMessage: string,
) {
  if (!isCalendarDate(date)) {
    ctx.addIssue({ code: "custom", path: [field], message: missingMessage });
  } else if (date < purchaseDate) {
    ctx.addIssue({
      code: "custom",
      path: [field],
      message: "The expiry date can't be before the purchase date.",
    });
  }
}

function checkPurchaseDate(ctx: z.RefinementCtx, purchaseDate: string) {
  // The server doesn't know the user's timezone, so allow one day ahead of
  // UTC (the furthest-ahead timezones are UTC+14).
  if (purchaseDate > addDays(today("UTC"), 1)) {
    ctx.addIssue({
      code: "custom",
      path: ["purchaseDate"],
      message: "The purchase date can't be in the future.",
    });
  }
}

const addItemSchema = z
  .object({
    householdId: z.uuid({ error: "Invalid household." }),
    ...itemFields,
    usePrinted: z.enum(["true", "false"]).transform((v) => v === "true"),
    printedDate: z.string().trim(),
    // Set when adding from a barcode scan; normalized below.
    productBarcode: z
      .string()
      .trim()
      .transform((v, ctx) => {
        if (!v) return null;
        const normalized = normalizeBarcode(v);
        if (!normalized.ok) {
          ctx.addIssue({ code: "custom", message: normalized.error });
          return z.NEVER;
        }
        return normalized.barcode;
      }),
    // Set when adding from a produce PLU code (4-digit base code).
    pluCode: z
      .string()
      .trim()
      .transform((v, ctx) => {
        if (!v) return null;
        const classified = classifyCode(v);
        if (classified.kind !== "plu" || classified.organic) {
          ctx.addIssue({ code: "custom", message: "Invalid produce code." });
          return z.NEVER;
        }
        return classified.code;
      }),
    pluOrganic: z.enum(["true", "false", ""]).transform((v) => v === "true"),
  })
  .superRefine((data, ctx) => {
    checkPurchaseDate(ctx, data.purchaseDate);
    if (data.usePrinted) {
      checkExpiryInput(
        ctx,
        "printedDate",
        data.printedDate,
        data.purchaseDate,
        "Enter the date printed on the pack.",
      );
    }
  });

const editItemSchema = z
  .object({
    itemId: z.uuid({ error: "Invalid item." }),
    version: z.coerce.number<string>().int().positive(),
    ...itemFields,
    // "true" when the user typed an expiry date: it becomes a manual override.
    expiryTouched: z.enum(["true", "false"]).transform((v) => v === "true"),
    expiryDate: z.string().trim(),
  })
  .superRefine((data, ctx) => {
    checkPurchaseDate(ctx, data.purchaseDate);
    if (data.expiryTouched) {
      checkExpiryInput(
        ctx,
        "expiryDate",
        data.expiryDate,
        data.purchaseDate,
        "Enter an expiry date.",
      );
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
  "expiryDate",
  "ownerId",
  "price",
]);

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function itemFieldValues(formData: FormData) {
  return {
    name: formString(formData, "name"),
    categorySlug: formString(formData, "categorySlug"),
    quantity: formString(formData, "quantity"),
    unit: formString(formData, "unit"),
    location: formString(formData, "location"),
    purchaseDate: formString(formData, "purchaseDate"),
    ownerId: formString(formData, "ownerId"),
    price: formString(formData, "price"),
  };
}

function validationError(error: z.ZodError): ItemFormState {
  const fieldErrors: Partial<Record<ItemFormField, string>> = {};
  let formError: string | undefined;
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (FIELDS.has(key)) {
      fieldErrors[key as ItemFormField] ??= issue.message;
    } else {
      formError ??= issue.message;
    }
  }
  return { status: "error", formError, fieldErrors };
}

function fieldError(field: ItemFormField, message: string): ItemFormState {
  return { status: "error", fieldErrors: { [field]: message } };
}

/** The category's default location, or null if there's no such category. */
async function categoryDefaultLocation(slug: string) {
  const [category] = await db
    .select({ defaultLocation: categories.defaultLocation })
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);
  return category?.defaultLocation ?? null;
}

async function categoryExists(slug: string): Promise<boolean> {
  return (await categoryDefaultLocation(slug)) !== null;
}

// --------------------------------------------------------------------- add

export async function addInventoryItem(
  _prev: ItemFormState,
  formData: FormData,
): Promise<ItemFormState> {
  const user = await requireUser();

  const parsed = addItemSchema.safeParse({
    householdId: formString(formData, "householdId"),
    ...itemFieldValues(formData),
    usePrinted: formString(formData, "usePrinted") || "false",
    printedDate: formString(formData, "printedDate"),
    productBarcode: formString(formData, "productBarcode"),
    pluCode: formString(formData, "pluCode"),
    pluOrganic: formString(formData, "pluOrganic"),
  });
  if (!parsed.success) return validationError(parsed.error);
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

  const defaultLocation = await categoryDefaultLocation(input.categorySlug);
  if (!defaultLocation) return fieldError("categorySlug", "Choose a category.");
  if (input.ownerId && !(await getMembership(input.ownerId, household.id))) {
    return fieldError("ownerId", "That person isn't in this household.");
  }

  // Recompute the expiry from the household's rules (base + learned); never
  // trust a date from the client.
  const days = await getShelfLifeDays({
    householdId: household.id,
    categorySlug: input.categorySlug,
    location: input.location,
  });
  const { expiryDate, expirySource } = predictExpiryDate({
    purchaseDate: input.purchaseDate,
    days,
    printedDate: input.usePrinted ? input.printedDate : null,
  });

  let itemId: string;
  try {
    itemId = await db.transaction(async (tx) => {
      if (input.productBarcode) {
        // A barcode we had no details for: remember what the user entered
        // (found products keep their details; only a missing category is filled in).
        // Before the item insert, which references products.
        await rememberUserProduct(tx, {
          barcode: input.productBarcode,
          name: input.name,
          categorySlug: input.categorySlug,
          userId: user.id,
        });
      }

      if (input.pluCode) {
        // A produce code we didn't know: remember it (base name, without
        // "Organic"). Never overwrites seed rows or codes already named.
        await rememberUserPlu(tx, {
          code: input.pluCode,
          name: input.pluOrganic ? stripOrganic(input.name) : input.name,
          categorySlug: input.categorySlug,
          location: input.location,
          categoryDefaultLocation: defaultLocation,
          userId: user.id,
        });
      }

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
          predictedDays: expirySource === "predicted" ? days : null,
          ownerId: input.ownerId || null,
          priceCents: input.price,
          createdBy: user.id,
          updatedBy: user.id,
          productBarcode: input.productBarcode,
        })
        .returning();

      await tx.insert(itemEvents).values({
        householdId: household.id,
        itemId: item.id,
        userId: user.id,
        type: "added",
        ...eventSnapshot(item),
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

// -------------------------------------------------------------------- edit

export async function editInventoryItem(
  _prev: ItemFormState,
  formData: FormData,
): Promise<ItemFormState> {
  const user = await requireUser();

  const parsed = editItemSchema.safeParse({
    itemId: formString(formData, "itemId"),
    version: formString(formData, "version"),
    ...itemFieldValues(formData),
    expiryTouched: formString(formData, "expiryTouched") || "false",
    expiryDate: formString(formData, "expiryDate"),
  });
  if (!parsed.success) return validationError(parsed.error);
  const input = parsed.data;

  // Membership is checked against the item's own household.
  const item = await getItemForUser(user.id, input.itemId);
  if (!item || item.status !== "active") {
    return {
      status: "error",
      formError: "This item no longer exists or has been used up.",
      fieldErrors: {},
      conflict: true,
    };
  }
  if (item.version !== input.version) {
    return { status: "error", formError: VERSION_CONFLICT_MESSAGE, fieldErrors: {}, conflict: true };
  }

  if (!(await categoryExists(input.categorySlug))) {
    return fieldError("categorySlug", "Choose a category.");
  }
  if (input.ownerId && !(await getMembership(input.ownerId, item.householdId))) {
    return fieldError("ownerId", "That person isn't in this household.");
  }

  // Same rule as the form's preview (expiryAfterEdit), recomputed here with
  // the item's own household's rules.
  const days = await getShelfLifeDays({
    householdId: item.householdId,
    categorySlug: input.categorySlug,
    location: input.location,
  });
  const next = expiryAfterEdit({
    before: item,
    after: input,
    manualExpiryDate: input.expiryTouched ? input.expiryDate : null,
    days,
  });

  try {
    await db.transaction(async (tx) => {
      const updated = await updateItemVersioned(tx, item, input.version, user.id, {
        name: input.name,
        categorySlug: input.categorySlug,
        quantity: input.quantity,
        unit: input.unit,
        location: input.location,
        purchaseDate: input.purchaseDate,
        expiryDate: next.expiryDate,
        expirySource: next.expirySource,
        // The days behind a new prediction; none for a typed date; else as it was.
        predictedDays:
          next.reason === "recomputed" ? days : next.reason === "manual" ? null : item.predictedDays,
        ownerId: input.ownerId || null,
        priceCents: input.price,
      });
      await tx.insert(itemEvents).values({
        householdId: item.householdId,
        itemId: item.id,
        userId: user.id,
        type: "edited",
        ...eventSnapshot(updated),
      });
    });
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return { status: "error", formError: VERSION_CONFLICT_MESSAGE, fieldErrors: {}, conflict: true };
    }
    console.error("editInventoryItem failed", error);
    return {
      status: "error",
      formError: "Couldn't save the changes. Please try again.",
      fieldErrors: {},
    };
  }

  revalidatePath("/inventory");
  return { status: "success", itemId: item.id, itemName: input.name };
}
