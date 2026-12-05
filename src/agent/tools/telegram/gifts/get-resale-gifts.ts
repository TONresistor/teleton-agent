import { Type, type Static } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { readStarsAmount, toLong } from "../../../../utils/gramjs-bigint.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

const log = createLogger("Tools");

const longIdPattern = "^[0-9]{1,19}$";
const attributeFilter = Type.Union([
  Type.Object({ type: Type.Literal("model"), id: Type.String({ pattern: longIdPattern }) }),
  Type.Object({ type: Type.Literal("pattern"), id: Type.String({ pattern: longIdPattern }) }),
  Type.Object({
    type: Type.Literal("backdrop"),
    id: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
  }),
]);

const parameters = Type.Object({
  giftId: Type.Optional(
    Type.String({
      pattern: longIdPattern,
      description: "One numeric collection ID. Supply either giftId or giftIds.",
    })
  ),
  giftIds: Type.Optional(
    Type.Array(Type.String({ pattern: longIdPattern }), {
      minItems: 1,
      uniqueItems: true,
      description:
        "Numeric collection IDs from telegram_get_available_gifts. Fragment supports a single collection.",
    })
  ),
  query: Type.Optional(
    Type.String({ description: "Search text sent to Telegram. Unavailable for Fragment." })
  ),
  attributes: Type.Optional(
    Type.Array(attributeFilter, {
      description:
        "Filter by model, pattern, or backdrop using IDs returned in listing attributes.",
    })
  ),
  limit: Type.Optional(
    Type.Integer({ description: "Page size (default: 30)", minimum: 1, maximum: 100 })
  ),
  sort: Type.Optional(
    Type.Union(
      [
        Type.Literal("recent"),
        Type.Literal("price_asc"),
        Type.Literal("price_desc"),
        Type.Literal("number_asc"),
        Type.Literal("number_desc"),
      ],
      { description: "Server sort. Descending price or number is unavailable for Fragment." }
    )
  ),
  sortByPrice: Type.Optional(
    Type.Boolean({
      description: "Sort by lowest price when sort is omitted. Default: recent listings.",
    })
  ),
  market: Type.Optional(
    Type.Union(
      [Type.Literal("all"), Type.Literal("stars"), Type.Literal("ton"), Type.Literal("fragment")],
      { description: "Filter resale listings by market. Defaults to all listings." }
    )
  ),
  cursor: Type.Optional(
    Type.String({
      description: "Pass nextCursor from the previous page with the same filters and sort.",
    })
  ),
});

type GetResaleGiftsParams = Static<typeof parameters>;

function isLongId(id: string): boolean {
  return /^[0-9]{1,19}$/.test(id) && BigInt(id) <= 9_223_372_036_854_775_807n;
}

function toAttributeId(attribute: Static<typeof attributeFilter>): Api.TypeStarGiftAttributeId {
  switch (attribute.type) {
    case "model":
      return new Api.StarGiftAttributeIdModel({ documentId: toLong(attribute.id) });
    case "pattern":
      return new Api.StarGiftAttributeIdPattern({ documentId: toLong(attribute.id) });
    case "backdrop":
      return new Api.StarGiftAttributeIdBackdrop({ backdropId: attribute.id });
  }
}

function describeAttribute(attribute: Api.TypeStarGiftAttribute) {
  const { className } = attribute;
  const type = className.replace("StarGiftAttribute", "").toLowerCase();
  const name = "name" in attribute ? attribute.name : undefined;
  if (className === "StarGiftAttributeModel" || className === "StarGiftAttributePattern") {
    return { type, name, id: attribute.document.id.toString() };
  }
  if (className === "StarGiftAttributeBackdrop") {
    return { type, name, id: attribute.backdropId };
  }
  return { type, name };
}

/**
 * Tool definition for getting resale marketplace
 */
export const telegramGetResaleGiftsTool: Tool = {
  name: "telegram_get_resale_gifts",
  description:
    "Browse collectible gifts listed for resale across one or more collections. Get collection IDs from telegram_get_available_gifts. Returns listing slugs, prices, attribute IDs, and a cursor when more listings are available.",
  category: "data-bearing",
  parameters,
};

/**
 * Executor for telegram_get_resale_gifts tool
 */
export const telegramGetResaleGiftsExecutor: ToolExecutor<GetResaleGiftsParams> = async (
  params,
  context
): Promise<ToolResult> => {
  const { giftId, giftIds, limit = 30, market = "all", cursor = "" } = params;
  const ids = giftIds ?? (giftId === undefined ? [] : [giftId]);
  if ((giftId !== undefined && giftIds !== undefined) || !ids.length || !ids.every(isLongId)) {
    return {
      success: false,
      error:
        "Provide one numeric giftId or a non-empty list of numeric giftIds from telegram_get_available_gifts.",
    };
  }

  const query = params.query?.trim() || undefined;
  const sort = params.sort ?? (params.sortByPrice ? "price_asc" : "recent");
  const sortDesc = sort === "price_desc" || sort === "number_desc";
  if (market === "fragment" && (ids.length !== 1 || query || sortDesc)) {
    return {
      success: false,
      error: "Fragment supports one collection, without a text query or descending sort.",
    };
  }
  if (params.attributes?.some(({ type, id }) => type !== "backdrop" && !isLongId(id))) {
    return { success: false, error: "Model and pattern IDs must be valid numeric Telegram IDs." };
  }

  try {
    const gramJsClient = getClient(context.bridge);
    const request = {
      offset: cursor,
      limit,
      sortByPrice: sort === "price_asc" || sort === "price_desc",
      sortByNum: sort === "number_asc" || sort === "number_desc",
      starsOnly: market === "stars" || undefined,
      tonOnly: market === "ton" || undefined,
      attributes: params.attributes?.length ? params.attributes.map(toAttributeId) : undefined,
    };
    const useMerged = market !== "fragment" && (giftIds !== undefined || query || sortDesc);
    const result = await gramJsClient.invoke(
      useMerged
        ? new Api.payments.GetResaleStarGiftsMerged({
            ...request,
            giftIds: ids.map(toLong),
            query,
            sortDesc,
          })
        : new Api.payments.GetResaleStarGifts({
            ...request,
            giftId: toLong(ids[0]),
            fragmentOnly: market === "fragment" || undefined,
          })
    );

    const listings = (result.gifts || []).map((gift) => {
      if (gift.className === "StarGiftUnique") {
        // StarGiftUnique: individual collectible with slug, num, owner, attributes
        const resellAmounts = gift.resellAmount || [];
        const starsPrice = resellAmounts.find((amount) => amount.className === "StarsAmount");
        const tonPrice = resellAmounts.find((amount) => amount.className === "StarsTonAmount");
        const priceStars = starsPrice && readStarsAmount(starsPrice)?.displayAmount;
        const onchainSale = gift.onchainSale ?? false;
        const resaleTonOnly = gift.resaleTonOnly ?? false;
        const canBuyWithStars =
          market !== "fragment" &&
          !onchainSale &&
          !resaleTonOnly &&
          priceStars !== undefined &&
          /^[1-9]\d*$/.test(priceStars) &&
          Number.isSafeInteger(Number(priceStars));

        return {
          type: "unique" as const,
          id: gift.id?.toString(),
          giftId: gift.giftId?.toString(),
          slug: gift.slug,
          title: gift.title,
          num: gift.num,
          ownerId:
            gift.ownerId && "userId" in gift.ownerId ? gift.ownerId.userId?.toString() : undefined,
          ownerName: gift.ownerName || undefined,
          priceStars,
          priceTon: tonPrice && readStarsAmount(tonPrice)?.displayAmount,
          onchainSale,
          fixedSale: gift.fixedSale ?? false,
          resaleTonOnly,
          canBuyWithStars,
          attributes: (gift.attributes || []).map(describeAttribute),
        };
      }

      // StarGift: collection template (fallback — shouldn't normally appear in resale)
      return {
        type: "collection" as const,
        id: gift.id?.toString(),
        title: gift.title,
        stars: Number(gift.stars?.toString() || "0"),
        limited: gift.limited || false,
        soldOut: gift.soldOut || false,
        resaleCount: gift.availabilityResale ? Number(gift.availabilityResale.toString()) : 0,
        resaleMinPrice: gift.resellMinStars ? Number(gift.resellMinStars.toString()) : undefined,
      };
    });

    return {
      success: true,
      data: {
        giftId,
        giftIds: ids,
        listings,
        count: listings.length,
        totalCount: result.count,
        nextCursor: result.nextOffset || null,
        usage: listings.some((listing) => listing.type === "unique" && listing.canBuyWithStars)
          ? "For a listing with canBuyWithStars=true, use telegram_buy_resale_gift with its slug and the maximum Stars explicitly approved by the owner."
          : undefined,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error getting resale gifts");

    const errorMsg = getErrorMessage(error);
    if (errorMsg.includes("STARGIFT_INVALID")) {
      return {
        success: false,
        error:
          "Telegram rejected the collection selection (STARGIFT_INVALID). Check the IDs with telegram_get_available_gifts.",
      };
    }

    return {
      success: false,
      error: errorMsg,
    };
  }
};
