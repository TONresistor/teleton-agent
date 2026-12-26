import { Type, type Static } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { readStarsAmount, toLong } from "../../../../utils/gramjs-bigint.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

import { fromNano } from "@ton/core";
import { giftFilters, describeAttribute, resolveGiftFilters } from "./gift-filters.js";
import { giftValuation } from "./gift-valuation.js";

const log = createLogger("Tools");
const parameters = Type.Object({
  status: Type.Optional(
    Type.Union([Type.Literal("listed"), Type.Literal("unlisted")], {
      description: "Listed for resale (default) or unlisted collectibles.",
    })
  ),
  ...giftFilters.properties,
  number: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 2_147_483_647,
      description: "Exact collectible number, unlisted only.",
    })
  ),
  offerable: Type.Optional(
    Type.Boolean({ description: "Unlisted only. Set true to request only gifts open to offers." })
  ),
  query: Type.Optional(
    Type.String({ description: "Text search for listed gifts, except Fragment." })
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
      {
        description:
          "Listed only. Server sort. Descending price or number is unavailable for Fragment.",
      }
    )
  ),
  sortByPrice: Type.Optional(
    Type.Boolean({
      description:
        "Listed only. Sort by lowest price when sort is omitted. Default: recent listings.",
    })
  ),
  market: Type.Optional(
    Type.Union(
      [Type.Literal("all"), Type.Literal("stars"), Type.Literal("ton"), Type.Literal("fragment")],
      { description: "Listed only. Filter resale listings by market. Defaults to all listings." }
    )
  ),
  cursor: Type.Optional(
    Type.String({
      description: "Pass nextCursor from the previous page with the same filters and sort.",
    })
  ),
});

type SearchParams = Static<typeof parameters>;

export const telegramSearchGiftsTool: Tool = {
  name: "telegram_search_gifts",
  description:
    "Search listed or unlisted Telegram collectible gifts by collection, model, backdrop and pattern. Returns listings with Telegram USD estimates and 7-day change when available. Minimum offers are not sale prices.",
  category: "data-bearing",
  parameters,
};

function validateSearch(params: SearchParams): string | undefined {
  if (params.status === "unlisted") {
    if (
      params.market !== undefined ||
      params.sort !== undefined ||
      params.sortByPrice !== undefined ||
      params.query !== undefined
    )
      return "Omit market, sort, sortByPrice and query for unlisted gifts.";
  } else {
    if (params.offerable !== undefined || params.number !== undefined)
      return "Use status=unlisted for number and offerable.";
    if (
      params.market === "fragment" &&
      ((params.giftIds?.length ?? 1) !== 1 ||
        params.query?.trim() ||
        params.sort?.endsWith("_desc"))
    )
      return "Fragment supports one collection, without a text query or descending sort.";
  }
}

async function search(client: ReturnType<typeof getClient>, params: SearchParams) {
  const { ids, attributes } = await resolveGiftFilters(client, params);
  const page = { offset: params.cursor ?? "", limit: params.limit ?? 30, attributes };
  if (params.status === "unlisted") {
    const result = await client.invoke(
      new Api.payments.GetUnlistedStarGifts({
        ...page,
        giftIds: ids.map(toLong),
        giftNum: params.number,
        offerable: params.offerable || undefined,
      })
    );
    return { ids, result };
  }

  const { market } = params;
  const query = params.query?.trim() || undefined;
  const sort = params.sort ?? (params.sortByPrice ? "price_asc" : "recent");
  const sortDesc = sort === "price_desc" || sort === "number_desc";
  const request = {
    ...page,
    sortByPrice: sort === "price_asc" || sort === "price_desc",
    sortByNum: sort === "number_asc" || sort === "number_desc",
    starsOnly: market === "stars" || undefined,
    tonOnly: market === "ton" || undefined,
  };
  const useMerged = market !== "fragment" && (params.giftIds !== undefined || query || sortDesc);
  const result = await client.invoke(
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

  return { ids, result };
}

function describeGift(
  gift: Api.TypeStarGift,
  status: "listed" | "unlisted",
  market: SearchParams["market"]
) {
  if (gift.className === "StarGiftUnique") {
    const resellAmounts = status === "listed" ? (gift.resellAmount ?? []) : [];
    const starsPrice = resellAmounts.find((amount) => amount.className === "StarsAmount");
    const tonPrice = resellAmounts.find((amount) => amount.className === "StarsTonAmount");
    const priceStars = starsPrice && readStarsAmount(starsPrice)?.displayAmount;
    const onchainSale = gift.onchainSale ?? false;
    const resaleTonOnly = gift.resaleTonOnly ?? false;
    const canBuyWithStars =
      status === "listed" &&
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
      ...giftValuation(gift),
      offerMinStars: gift.offerMinStars,
      offerMinTon:
        gift.offerMinAmount == null ? undefined : fromNano(gift.offerMinAmount.toString()),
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
}

export const telegramSearchGiftsExecutor: ToolExecutor<SearchParams> = async (
  params,
  context
): Promise<ToolResult> => {
  const invalid = validateSearch(params);
  if (invalid) return { success: false, error: invalid };

  const status = params.status ?? "listed";
  try {
    const { ids, result } = await search(getClient(context.bridge), params);
    const listings = result.gifts.map((gift) => describeGift(gift, status, params.market));
    return {
      success: true,
      data: {
        status,
        giftId: params.giftId ?? (params.collection !== undefined ? ids[0] : undefined),
        giftIds: ids,
        listings,
        count: listings.length,
        totalCount: result.count,
        unlistedCount: "unlistedCount" in result ? result.unlistedCount : undefined,
        nextCursor: result.nextOffset || null,
        usage: listings.some((listing) => listing.type === "unique" && listing.canBuyWithStars)
          ? "For a listing with canBuyWithStars=true, use telegram_buy_resale_gift with its slug and the maximum Stars explicitly approved by the owner."
          : undefined,
      },
    };
  } catch (error) {
    const message = getErrorMessage(error);
    if (message.includes("STARGIFT_INVALID"))
      return {
        success: false,
        error:
          "Telegram rejected the collection selection (STARGIFT_INVALID). Check the IDs with telegram_get_available_gifts.",
      };
    log.debug({ err: error }, "Gift search failed");
    return { success: false, error: message };
  }
};
