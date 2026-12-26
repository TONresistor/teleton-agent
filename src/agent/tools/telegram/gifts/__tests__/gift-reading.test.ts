import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateToolCall } from "@earendil-works/pi-ai";
import { Api } from "telegram";
import { toLong } from "../../../../../utils/gramjs-bigint.js";
import type { ToolContext } from "../../../types.js";
import { telegramSearchGiftsExecutor, telegramSearchGiftsTool } from "../search-gifts.js";
import { telegramGetUniqueGiftExecutor } from "../get-unique-gift.js";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("../../../../../sdk/telegram-utils.js", () => ({
  getClient: () => ({ invoke }),
}));

const context = {} as ToolContext;

function gift(
  slug: string,
  fields: Partial<ConstructorParameters<typeof Api.StarGiftUnique>[0]> = {}
) {
  return new Api.StarGiftUnique({
    id: toLong(1),
    giftId: toLong(2),
    title: "Plush",
    slug,
    num: 1,
    attributes: [],
    availabilityIssued: 1,
    availabilityTotal: 2,
    ...fields,
  });
}

function resaleResponse(...gifts: Api.TypeStarGift[]) {
  return new Api.payments.ResaleStarGifts({ count: gifts.length, gifts, chats: [], users: [] });
}

describe("Telegram gift search", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("resolves a collection and all named filters once before searching unlisted gifts", async () => {
    const rarity = new Api.StarGiftAttributeRarity({ permille: 5 });
    const attributes = [
      new Api.StarGiftAttributeModel({
        name: "Galaxy",
        document: new Api.DocumentEmpty({ id: toLong("9007199254740993") }),
        rarity,
      }),
      new Api.StarGiftAttributePattern({
        name: "Stars",
        document: new Api.DocumentEmpty({ id: toLong(4) }),
        rarity,
      }),
      new Api.StarGiftAttributeBackdrop({
        name: "Black",
        backdropId: 3,
        centerColor: 0,
        edgeColor: 0,
        patternColor: 0,
        textColor: 0,
        rarity,
      }),
    ];
    const collectible = gift("PlushPepe-42", {
      title: "Plush Pepe",
      num: 42,
      attributes,
      valueUsdAmount: toLong(12550),
      valueWeekAgoUsdAmount: toLong(10000),
      offerMinAmount: toLong(1250000000),
      offerMinStars: 60,
      resellAmount: [new Api.StarsAmount({ amount: toLong(80), nanos: 0 })],
    });
    invoke
      .mockResolvedValueOnce(
        new Api.payments.StarGifts({
          hash: 1,
          gifts: [
            new Api.StarGift({
              id: toLong(2),
              title: "Plush Pepe",
              sticker: new Api.DocumentEmpty({ id: toLong(9) }),
              stars: toLong(50),
              convertStars: toLong(25),
            }),
          ],
          chats: [],
          users: [],
        })
      )
      .mockResolvedValueOnce(new Api.payments.StarGiftUpgradeAttributes({ attributes }))
      .mockResolvedValueOnce(
        new Api.payments.UnlistedStarGifts({
          count: 3,
          gifts: [collectible],
          nextOffset: "page2",
          chats: [],
          users: [],
        })
      );

    const args = validateToolCall([telegramSearchGiftsTool], {
      type: "toolCall",
      id: "unlisted",
      name: "telegram_search_gifts",
      arguments: {
        status: "unlisted",
        collection: " plush  PEPE ",
        model: "galaxy",
        pattern: "Stars",
        backdrop: "Black",
        number: 42,
        offerable: true,
        cursor: "page1",
        limit: 5,
      },
    });
    const result = await telegramSearchGiftsExecutor(args, context);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke.mock.calls[0][0]).toBeInstanceOf(Api.payments.GetStarGifts);
    expect(invoke.mock.calls[1][0]).toBeInstanceOf(Api.payments.GetStarGiftUpgradeAttributes);
    expect(invoke.mock.calls[1][0].giftId).toEqual(toLong(2));
    const request = invoke.mock.calls[2][0];
    expect(request).toBeInstanceOf(Api.payments.GetUnlistedStarGifts);
    expect(request.getBytes().readUInt32LE(4)).toBe(7);
    expect(request).toMatchObject({
      giftIds: [toLong(2)],
      giftNum: 42,
      offerable: true,
      offset: "page1",
      limit: 5,
      attributes: [
        { documentId: toLong("9007199254740993") },
        { documentId: toLong(4) },
        { backdropId: 3 },
      ],
    });
    expect(result.data).toMatchObject({
      status: "unlisted",
      count: 1,
      totalCount: 3,
      nextCursor: "page2",
      usage: undefined,
      listings: [
        {
          slug: "PlushPepe-42",
          valueUsd: "125.50",
          valueWeekAgoUsd: "100.00",
          change7dPct: 25.5,
          offerMinStars: 60,
          offerMinTon: "1.25",
          priceStars: undefined,
          canBuyWithStars: false,
        },
      ],
    });
    expect(() => JSON.stringify(result.data)).not.toThrow();
  });

  it("passes direct IDs without catalog lookups and preserves an absent or zero baseline", async () => {
    const response = resaleResponse(
      gift("Test-1", { valueUsdAmount: toLong(0), valueWeekAgoUsdAmount: toLong(300) }),
      gift("Test-2", { valueUsdAmount: toLong(500), valueWeekAgoUsdAmount: toLong(0) }),
      gift("Test-3", { valueUsdAmount: toLong("9007199254740993") })
    );
    response.unlistedCount = 0;
    invoke.mockResolvedValueOnce(response);
    const result = await telegramSearchGiftsExecutor(
      { collection: "2", model: "3", pattern: "4", backdrop: 0 },
      context
    );
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke.mock.calls[0][0]).toMatchObject({
      className: "payments.GetResaleStarGifts",
      attributes: [{ documentId: toLong(3) }, { documentId: toLong(4) }, { backdropId: 0 }],
    });
    expect(result.data).toMatchObject({
      status: "listed",
      unlistedCount: 0,
      listings: [
        { valueUsd: "0.00", change7dPct: -100 },
        { valueWeekAgoUsd: "0.00", change7dPct: undefined },
        { valueUsd: "90071992547409.93", valueWeekAgoUsd: undefined, change7dPct: undefined },
      ],
    });
  });

  it("does not broaden a search when an attribute cannot be resolved", async () => {
    invoke.mockResolvedValueOnce(new Api.payments.StarGiftUpgradeAttributes({ attributes: [] }));
    const result = await telegramSearchGiftsExecutor(
      { collection: "2", backdrop: "missing" },
      context
    );
    expect(result.error).toContain("Unknown backdrop");
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("rejects ambiguous collection names and offers an ID lookup", async () => {
    invoke.mockResolvedValueOnce(
      new Api.payments.StarGifts({
        hash: 0,
        gifts: [gift("Plush-1"), gift("Plush-2", { id: toLong(9) })],
        chats: [],
        users: [],
      })
    );
    const result = await telegramSearchGiftsExecutor({ collection: "plush" }, context);
    expect(result.error).toContain("Ambiguous collection");
    expect(invoke).toHaveBeenCalledOnce();
  });

  it.each([
    [undefined, 0],
    ["all", 0],
    ["stars", 1 << 5],
    ["ton", 1 << 6],
    ["fragment", 1 << 7],
  ] as const)("serializes only the selected filter (%s)", async (market, flags) => {
    invoke.mockResolvedValue(resaleResponse());

    const result = await telegramSearchGiftsExecutor({ giftId: "2", market }, context);

    expect(result.success).toBe(true);
    const [request] = invoke.mock.calls[0] as [Api.payments.GetResaleStarGifts];
    expect(request.getBytes().readUInt32LE(4)).toBe(flags);
  });

  it("queries multiple collections with a server sort, attribute filters, and a cursor", async () => {
    invoke.mockResolvedValue(
      new Api.payments.ResaleStarGifts({
        count: 8,
        nextOffset: "next-page",
        gifts: [
          gift("Plush-1", {
            attributes: [
              new Api.StarGiftAttributeBackdrop({
                name: "Black",
                backdropId: 3,
                centerColor: 0,
                edgeColor: 0,
                patternColor: 0,
                textColor: 0,
                rarity: new Api.StarGiftAttributeRarity({ permille: 10 }),
              }),
            ],
          }),
        ],
        chats: [],
        users: [],
      })
    );

    const args = validateToolCall([telegramSearchGiftsTool], {
      type: "toolCall",
      id: "resale-search",
      name: telegramSearchGiftsTool.name,
      arguments: {
        giftIds: ["2", "9007199254740993"],
        query: "  black  ",
        market: "ton",
        sort: "price_desc",
        attributes: [
          { type: "model", id: "9007199254740995" },
          { type: "pattern", id: "12" },
          { type: "backdrop", id: 3 },
        ],
        cursor: "previous-page",
        limit: 5,
      },
    });
    const result = await telegramSearchGiftsExecutor(args, context);

    expect(invoke).toHaveBeenCalledTimes(1);
    const [request] = invoke.mock.calls[0] as [Api.payments.GetResaleStarGiftsMerged];
    expect(request).toBeInstanceOf(Api.payments.GetResaleStarGiftsMerged);
    expect(request.getBytes().readUInt32LE(4)).toBe(0xda);
    expect(request.giftIds.map(String)).toEqual(["2", "9007199254740993"]);
    expect(request).toMatchObject({ query: "black", offset: "previous-page", limit: 5 });
    expect(request.attributes).toMatchObject([
      { className: "StarGiftAttributeIdModel", documentId: toLong("9007199254740995") },
      { className: "StarGiftAttributeIdPattern", documentId: toLong("12") },
      { className: "StarGiftAttributeIdBackdrop", backdropId: 3 },
    ]);
    expect(result.data).toMatchObject({
      giftIds: ["2", "9007199254740993"],
      count: 1,
      totalCount: 8,
      nextCursor: "next-page",
      listings: [{ giftId: "2", attributes: [{ type: "backdrop", name: "Black", id: 3 }] }],
    });
  });

  it("keeps legacy pagination and the Fragment RPC for one collection", async () => {
    invoke.mockResolvedValue(resaleResponse());
    const result = await telegramSearchGiftsExecutor(
      {
        giftId: "2",
        market: "fragment",
        sortByPrice: true,
        cursor: "fragment-page",
      },
      context
    );

    const [request] = invoke.mock.calls[0] as [Api.payments.GetResaleStarGifts];
    expect(request).toBeInstanceOf(Api.payments.GetResaleStarGifts);
    expect(request.getBytes().readUInt32LE(4)).toBe(0x82);
    expect(request.offset).toBe("fragment-page");
    expect(result.data).toMatchObject({ giftId: "2", listings: [], nextCursor: null });
  });

  it.each([
    {},
    { giftId: "2", giftIds: ["3"] },
    { giftId: "2", collection: "Plush Pepe" },
    { collection: "2", status: "unlisted", market: "fragment" },
    { collection: "2", status: "unlisted", sort: "recent" },
    { collection: "2", status: "unlisted", query: "text" },
    { collection: "2", number: 1 },
    { collection: "2", offerable: true },
    { giftIds: ["2", "3"], model: "ambiguous" },
    { collection: "2", model: "4", attributes: [{ type: "model", id: "5" }] },
    { giftIds: ["9223372036854775808"] },
    { giftIds: ["2", "3"], market: "fragment" },
    { giftId: "2", query: "black", market: "fragment" },
    { giftId: "2", sort: "number_desc", market: "fragment" },
  ] satisfies Parameters<typeof telegramSearchGiftsExecutor>[0][])(
    "rejects unsupported parameters %j before calling Telegram",
    async (params) => {
      const result = await telegramSearchGiftsExecutor(params, context);

      expect(result.success).toBe(false);
      expect(invoke).not.toHaveBeenCalled();
    }
  );

  it("distinguishes mixed, Stars-only, TON-only, and absent prices", async () => {
    const ton = new Api.StarsTonAmount({ amount: toLong("9007199254740993001") });
    const stars = new Api.StarsAmount({ amount: toLong(25), nanos: 0 });
    invoke.mockResolvedValue(
      resaleResponse(
        gift("Mixed-1", { resellAmount: [ton, stars] }),
        gift("Stars-1", { resellAmount: [stars] }),
        gift("Ton-1", { resellAmount: [ton], resaleTonOnly: true }),
        gift("None-1")
      )
    );

    const result = await telegramSearchGiftsExecutor({ giftId: "2" }, context);

    expect(result.data).toMatchObject({
      listings: [
        { priceStars: "25", priceTon: "9007199254.740993001", canBuyWithStars: true },
        { priceStars: "25", priceTon: undefined, canBuyWithStars: true },
        {
          priceStars: undefined,
          priceTon: "9007199254.740993001",
          resaleTonOnly: true,
          canBuyWithStars: false,
        },
        { priceStars: undefined, priceTon: undefined, canBuyWithStars: false },
      ],
      usage: expect.stringContaining("maximum Stars explicitly approved by the owner"),
    });
  });

  it("omits Stars purchase guidance for on-chain, TON-only, and fractional prices", async () => {
    const stars = new Api.StarsAmount({ amount: toLong(25), nanos: 0 });
    invoke.mockResolvedValue(
      resaleResponse(
        gift("Chain-1", { resellAmount: [stars], onchainSale: true, fixedSale: true }),
        gift("Ton-1", { resellAmount: [new Api.StarsTonAmount({ amount: toLong(1) })] }),
        gift("Fraction-1", {
          resellAmount: [new Api.StarsAmount({ amount: toLong(25), nanos: 1 })],
        })
      )
    );

    const result = await telegramSearchGiftsExecutor({ giftId: "2" }, context);

    expect(result.data).toMatchObject({
      listings: [
        { onchainSale: true, fixedSale: true, canBuyWithStars: false },
        { canBuyWithStars: false },
        { priceStars: "25.000000001", canBuyWithStars: false },
      ],
      usage: undefined,
    });
  });

  it("does not recommend a Stars purchase in a Fragment search", async () => {
    const stars = new Api.StarsAmount({ amount: toLong(25), nanos: 0 });
    invoke.mockResolvedValue(resaleResponse(gift("Fragment-1", { resellAmount: [stars] })));

    const result = await telegramSearchGiftsExecutor({ giftId: "2", market: "fragment" }, context);

    expect(result.data).toMatchObject({ listings: [{ canBuyWithStars: false }], usage: undefined });
  });

  it("keeps raw amounts and includes readable prices and on-chain details", async () => {
    invoke.mockResolvedValue(
      new Api.payments.UniqueStarGift({
        gift: gift("Chain-1", {
          resellAmount: [
            new Api.StarsAmount({ amount: toLong("9007199254740993"), nanos: 1 }),
            new Api.StarsTonAmount({ amount: toLong("1250000000") }),
          ],
          onchainSale: true,
          fixedSale: true,
          valueUsdAmount: toLong(100),
          valueWeekAgoUsdAmount: toLong(300),
          mySale: true,
          offerMinAmount: toLong("9007199254740993001"),
          feeBps: 0,
        }),
        chats: [],
        users: [],
      })
    );

    const result = await telegramGetUniqueGiftExecutor({ slug: "Chain-1" }, context);

    expect(result.data).toMatchObject({
      resellPrices: [
        {
          amount: "9007199254740993",
          currency: "Stars",
          displayAmount: "9007199254740993.000000001",
          isTon: false,
        },
        { amount: "1250000000", currency: "GRAM", displayAmount: "1.25", isTon: true },
      ],
      onchainSale: true,
      fixedSale: true,
      mySale: true,
      offerMinAmount: "9007199254740993001",
      feeBps: 0,
    });
  });
});
