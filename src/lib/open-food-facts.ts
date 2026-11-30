import "server-only";

// Open Food Facts product lookups (API v2). Server only.
//
// - Asks only for the fields we use.
// - OFF requires a custom User-Agent naming the app and a contact. It comes
//   from OFF_USER_AGENT ("FoodSense/0.1 (you@example.com)"); never hard-code
//   a real email. Without it, lookups report "unavailable".
// - 3-second timeout. Network errors, timeouts, rate limits (429) and server
//   errors are "unavailable" (try again later), never "not found": only OFF
//   explicitly saying it has no such product is "not_found".

const OFF_PRODUCT_URL = "https://world.openfoodfacts.org/api/v2/product/";
const FIELDS = ["product_name", "brands", "quantity", "categories_tags", "image_front_small_url"];
const TIMEOUT_MS = 3000;
// Product images we're willing to show (also allowed in next.config.ts).
const IMAGE_HOST = "images.openfoodfacts.org";

export type OffProduct = {
  name: string;
  brand: string | null;
  packageQuantity: string | null;
  categoriesTags: string[];
  imageUrl: string | null;
};

export type OffLookup =
  | { status: "found"; product: OffProduct }
  | { status: "not_found" }
  | { status: "unavailable"; reason: string };

type OffResponse = {
  status?: number;
  product?: {
    product_name?: unknown;
    brands?: unknown;
    quantity?: unknown;
    categories_tags?: unknown;
    image_front_small_url?: unknown;
  };
};

function cleanText(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/** Only https images from OFF's image server (anything else could be anything). */
function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === IMAGE_HOST ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Looks up a canonical barcode (from normalizeBarcode) on Open Food Facts. */
export async function fetchOffProduct(barcode: string): Promise<OffLookup> {
  const userAgent = process.env.OFF_USER_AGENT?.trim();
  if (!userAgent) {
    console.error(
      'OFF_USER_AGENT is not set. Add it to .env.local, e.g. "FoodSense/0.1 (you@example.com)".',
    );
    return { status: "unavailable", reason: "missing_user_agent" };
  }

  const url = `${OFF_PRODUCT_URL}${encodeURIComponent(barcode)}?fields=${FIELDS.join(",")}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": userAgent, Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });

    // v2 answers an unknown barcode with 404 and { status: 0 }.
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) {
      return { status: "unavailable", reason: `http_${response.status}` };
    }

    const body = (await response.json()) as OffResponse;
    if (body.status === 0) return { status: "not_found" };
    if (body.status !== 1 || !body.product) {
      return { status: "unavailable", reason: "unexpected_response" };
    }

    const p = body.product;
    const name = cleanText(p.product_name);
    // A product OFF knows but without a name can't prefill our form; treat it
    // as unknown so the user names it.
    if (!name) return { status: "not_found" };

    return {
      status: "found",
      product: {
        name,
        brand: cleanText(p.brands)?.split(",")[0]?.trim() || null,
        packageQuantity: cleanText(p.quantity, 50),
        categoriesTags: Array.isArray(p.categories_tags)
          ? p.categories_tags.filter((t): t is string => typeof t === "string").slice(0, 50)
          : [],
        imageUrl: safeImageUrl(p.image_front_small_url),
      },
    };
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "AbortError" ? "timeout" : "network_error";
    console.error("Open Food Facts lookup failed:", reason, error);
    return { status: "unavailable", reason };
  } finally {
    clearTimeout(timer);
  }
}
