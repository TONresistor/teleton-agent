import type { Api } from "telegram";
import type {
  PluginLogger,
  StarGift,
  ReceivedGift,
  StarsTransaction,
  TransferResult,
  CollectibleInfo,
  UniqueGift,
  GiftValue,
  GiftOfferOptions,
} from "@teleton-agent/sdk";
import { PluginSDKError } from "@teleton-agent/sdk";
import { randomLong, toLong } from "../utils/gramjs-bigint.js";
import { getApi } from "./telegram-utils.js";
import {
  boundedLimit,
  requireNonEmpty,
  requireNonNegativeInteger,
  requirePositiveInteger,
} from "./validation.js";
import type { createTelegramRuntime } from "./telegram/runtime.js";

function starsValue(value?: Api.TypeStarsAmount): number {
  if (!value) return 0;
  return Number(value.amount.toString()) + ("nanos" in value ? value.nanos / 1_000_000_000 : 0);
}

export function createTelegramGifts(
  runtime: ReturnType<typeof createTelegramRuntime>,
  log: PluginLogger
) {
  const { requireBridge, requireUserMode, getClient, userOp } = runtime;
  return {
    // ─── Stars & Gifts ────────────────────────────────────────

    async getStarsBalance(): Promise<number> {
      return userOp("getStarsBalance", "get stars balance", async ({ client, Api }) => {
        const result = await client.invoke(
          new Api.payments.GetStarsStatus({
            peer: new Api.InputPeerSelf(),
          })
        );

        return starsValue(result.balance);
      });
    },

    async sendGift(
      userId: number | string,
      giftId: string,
      opts?: { message?: string; anonymous?: boolean }
    ): Promise<void> {
      return userOp("sendGift", "send gift", async ({ client, Api }) => {
        requireNonEmpty(giftId, "Gift ID");
        const user = await client.getInputEntity(userId.toString());

        const invoiceData = {
          peer: user,
          giftId: toLong(giftId),
          hideName: opts?.anonymous ?? false,
          message: opts?.message
            ? new Api.TextWithEntities({ text: opts.message, entities: [] })
            : undefined,
        };

        const form = await client.invoke(
          new Api.payments.GetPaymentForm({
            invoice: new Api.InputInvoiceStarGift(invoiceData),
          })
        );

        await client.invoke(
          new Api.payments.SendStarsForm({
            formId: form.formId,
            invoice: new Api.InputInvoiceStarGift(invoiceData),
          })
        );
      });
    },

    async getAvailableGifts(): Promise<StarGift[]> {
      return userOp("getAvailableGifts", "get available gifts", async ({ client, Api }) => {
        const result = await client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));

        if (result.className === "payments.StarGiftsNotModified") {
          return [];
        }

        return ((result.gifts || []) as Api.TypeStarGift[])
          .filter((g): g is Api.StarGift => g.className !== "StarGiftUnique" && !g.soldOut)
          .map((gift: Api.StarGift) => ({
            id: gift.id?.toString(),
            starsAmount: Number(gift.stars?.toString() || "0"),
            availableAmount: gift.limited
              ? Number(gift.availabilityRemains?.toString() || "0")
              : undefined,
            totalAmount: gift.limited
              ? Number(gift.availabilityTotal?.toString() || "0")
              : undefined,
          }));
      });
    },

    async getMyGifts(limit?: number): Promise<ReceivedGift[]> {
      return userOp("getMyGifts", "get my gifts", async ({ client, Api }) => {
        const result = await client.invoke(
          new Api.payments.GetSavedStarGifts({
            peer: new Api.InputPeerSelf(),
            offset: "",
            limit: boundedLimit(limit, 50, 100),
          })
        );

        return (result.gifts || []).map((savedGift) => {
          const gift = savedGift.gift as Api.StarGift;
          return {
            id: gift?.id?.toString() || "",
            fromId:
              savedGift.fromId && "userId" in savedGift.fromId
                ? Number(savedGift.fromId.userId)
                : undefined,
            date: savedGift.date || 0,
            starsAmount: Number(gift?.stars?.toString() || "0"),
            saved: savedGift.unsaved !== true,
            messageId: savedGift.msgId || undefined,
          };
        });
      });
    },

    async getResaleGifts(giftId: string, limit?: number): Promise<StarGift[]> {
      return userOp("getResaleGifts", "get resale gifts", async ({ client, Api }) => {
        requireNonEmpty(giftId, "Gift collection ID");
        const result = await client.invoke(
          new Api.payments.GetResaleStarGifts({
            giftId: toLong(giftId),
            offset: "",
            limit: boundedLimit(limit, 50, 100),
          })
        );

        return (result.gifts || []).flatMap((g) => {
          const listing = g as Api.StarGiftUnique;
          const price = listing.resellAmount?.find((amount) => amount.className === "StarsAmount");
          if (!price) return [];
          return [
            {
              id: listing.slug || listing.id?.toString() || "",
              starsAmount: starsValue(price),
            },
          ];
        });
      });
    },

    async buyResaleGift(giftId: string): Promise<void> {
      return userOp("buyResaleGift", "buy resale gift", async ({ client, Api }) => {
        requireNonEmpty(giftId, "Gift ID");
        const toId = new Api.InputPeerSelf();
        const invoice = new Api.InputInvoiceStarGiftResale({
          slug: giftId,
          toId,
        });

        const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));

        await client.invoke(
          new Api.payments.SendStarsForm({
            formId: form.formId,
            invoice,
          })
        );
      });
    },

    // ─── Extended Stars & Gifts ─────────────────────────────────

    async getStarsTransactions(limit?: number): Promise<StarsTransaction[]> {
      requireUserMode("getStarsTransactions");
      requireBridge();
      const bounded = boundedLimit(limit, 50, 100);
      try {
        const client = getClient();
        const Api = await getApi();

        const result = await client.invoke(
          new Api.payments.GetStarsTransactions({
            peer: new Api.InputPeerSelf(),
            offset: "",
            limit: bounded,
          })
        );

        return (result.history || []).map((tx) => ({
          id: tx.id?.toString() || "",
          amount: starsValue(tx.amount),
          date: tx.date || 0,
          peer: tx.peer?.className || undefined,
          description: tx.description || undefined,
        }));
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getStarsTransactions() failed:", error);
        return [];
      }
    },

    async transferCollectible(msgId: number, toUserId: number | string): Promise<TransferResult> {
      return userOp("transferCollectible", "transfer collectible", async ({ client, Api }) => {
        requirePositiveInteger(msgId, "Gift message ID");
        const toUser = await client.getInputEntity(toUserId.toString());
        const stargiftInput = new Api.InputSavedStarGiftUser({ msgId });

        // Try free transfer first
        try {
          await client.invoke(
            new Api.payments.TransferStarGift({ stargift: stargiftInput, toId: toUser })
          );
          return {
            msgId,
            transferredTo: toUserId.toString(),
            paidTransfer: false,
          };
        } catch (freeErr: unknown) {
          const tgErr = freeErr as { errorMessage?: string };
          if (tgErr.errorMessage !== "PAYMENT_REQUIRED") throw freeErr;

          // Paid transfer flow
          const invoice = new Api.InputInvoiceStarGiftTransfer({
            stargift: stargiftInput,
            toId: toUser,
          });
          const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));
          const transferCost = form.invoice?.prices?.[0]?.amount?.toString() || "unknown";
          await client.invoke(new Api.payments.SendStarsForm({ formId: form.formId, invoice }));
          return {
            msgId,
            transferredTo: toUserId.toString(),
            paidTransfer: true,
            starsSpent: transferCost,
          };
        }
      });
    },

    async setCollectiblePrice(msgId: number, price: number): Promise<void> {
      return userOp("setCollectiblePrice", "set collectible price", async ({ client, Api }) => {
        requirePositiveInteger(msgId, "Gift message ID");
        requireNonNegativeInteger(price, "Gift price");
        await client.invoke(
          new Api.payments.UpdateStarGiftPrice({
            stargift: new Api.InputSavedStarGiftUser({ msgId }),
            resellAmount: new Api.StarsAmount({
              amount: toLong(price),
              nanos: 0,
            }),
          })
        );
      });
    },

    async getCollectibleInfo(slug: string): Promise<CollectibleInfo | null> {
      requireUserMode("getCollectibleInfo");
      requireBridge();
      requireNonEmpty(slug, "Collectible slug");
      try {
        const client = getClient();
        const Api = await getApi();

        // Try as username first, then phone
        let result: Api.fragment.CollectibleInfo | undefined;
        let type: "username" | "phone" = "username";
        try {
          const collectible = new Api.InputCollectibleUsername({
            username: slug.replace("@", ""),
          });
          result = await client.invoke(new Api.fragment.GetCollectibleInfo({ collectible }));
        } catch {
          // Try as phone — only swallow "not found" errors
          try {
            type = "phone";
            const collectible = new Api.InputCollectiblePhone({ phone: slug });
            result = await client.invoke(new Api.fragment.GetCollectibleInfo({ collectible }));
          } catch (phoneErr: unknown) {
            const phoneTgErr = phoneErr as { errorMessage?: string };
            if (
              phoneTgErr.errorMessage === "PHONE_NOT_OCCUPIED" ||
              phoneTgErr.errorMessage === "USERNAME_NOT_OCCUPIED"
            ) {
              return null;
            }
            throw phoneErr;
          }
        }

        if (!result) return null;

        return {
          type,
          value: slug,
          purchaseDate: new Date(result.purchaseDate * 1000).toISOString(),
          currency: result.currency,
          amount: result.amount?.toString(),
          cryptoCurrency: result.cryptoCurrency,
          cryptoAmount: result.cryptoAmount?.toString(),
          url: result.url,
        };
      } catch (error) {
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getCollectibleInfo() failed:", error);
        return null;
      }
    },

    async getUniqueGift(slug: string): Promise<UniqueGift | null> {
      requireUserMode("getUniqueGift");
      requireBridge();
      requireNonEmpty(slug, "Gift slug");
      try {
        const client = getClient();
        const Api = await getApi();

        const result = await client.invoke(new Api.payments.GetUniqueStarGift({ slug }));

        const gift = result.gift as Api.StarGiftUnique;
        const users = result.users || [];
        const ownerPeer = gift.ownerId;
        const ownerUserId =
          ownerPeer && "userId" in ownerPeer ? ownerPeer.userId?.toString() : undefined;
        const ownerUser = (users as Api.TypeUser[]).find(
          (u): u is Api.User => u.className === "User" && u.id?.toString() === ownerUserId
        );

        return {
          id: gift.id?.toString() || "",
          giftId: gift.giftId?.toString() || "",
          slug: gift.slug,
          title: gift.title || "",
          num: gift.num,
          owner: {
            id: ownerUserId,
            name: gift.ownerName || undefined,
            address: gift.ownerAddress || undefined,
            username: ownerUser?.username || undefined,
          },
          giftAddress: gift.giftAddress || undefined,
          attributes: (gift.attributes || []).map((attr) => {
            const type = attr.className?.replace("StarGiftAttribute", "").toLowerCase();
            const name = "name" in attr ? (attr.name as string) : "";
            const rarity = "rarity" in attr ? attr.rarity : undefined;
            const permille =
              rarity && "permille" in rarity ? (rarity.permille as number) : undefined;
            return {
              type,
              name,
              rarityPercent: permille === undefined ? undefined : permille / 10,
            };
          }),
          availability:
            gift.availabilityTotal > 0
              ? {
                  total: gift.availabilityTotal,
                  remaining: gift.availabilityTotal - gift.availabilityIssued,
                }
              : undefined,
          nftLink: `t.me/nft/${gift.slug}`,
        };
      } catch (error: unknown) {
        const tgErr = error as { errorMessage?: string };
        if (tgErr.errorMessage === "STARGIFT_SLUG_INVALID") return null;
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getUniqueGift() failed:", error);
        return null;
      }
    },

    async getUniqueGiftValue(slug: string): Promise<GiftValue | null> {
      requireUserMode("getUniqueGiftValue");
      requireBridge();
      requireNonEmpty(slug, "Gift slug");
      try {
        const client = getClient();
        const Api = await getApi();

        const result = await client.invoke(new Api.payments.GetUniqueStarGiftValueInfo({ slug }));

        return {
          slug,
          initialSaleDate: result.initialSaleDate
            ? new Date(result.initialSaleDate * 1000).toISOString()
            : undefined,
          initialSaleStars: result.initialSaleStars?.toString(),
          lastSaleDate: result.lastSaleDate
            ? new Date(result.lastSaleDate * 1000).toISOString()
            : undefined,
          lastSalePrice: result.lastSalePrice?.toString(),
          floorPrice: result.floorPrice?.toString(),
          averagePrice: result.averagePrice?.toString(),
          listedCount: result.listedCount,
          currency: result.currency,
        };
      } catch (error: unknown) {
        const tgErr = error as { errorMessage?: string };
        if (tgErr.errorMessage === "STARGIFT_SLUG_INVALID") return null;
        if (error instanceof PluginSDKError) throw error;
        log.error("telegram.getUniqueGiftValue() failed:", error);
        return null;
      }
    },

    async sendGiftOffer(
      userId: number | string,
      giftSlug: string,
      price: number,
      opts?: GiftOfferOptions
    ): Promise<void> {
      return userOp("sendGiftOffer", "send gift offer", async ({ client, Api }) => {
        requireNonEmpty(giftSlug, "Gift slug");
        requirePositiveInteger(price, "Offer price");
        const duration = requirePositiveInteger(opts?.duration ?? 86400, "Offer duration");
        if (duration < 21600) {
          throw new PluginSDKError(
            "Offer duration must be at least 21600 seconds",
            "INVALID_INPUT"
          );
        }
        const peer = await client.getInputEntity(userId.toString());

        await client.invoke(
          new Api.payments.SendStarGiftOffer({
            peer,
            slug: giftSlug,
            price: new Api.StarsAmount({ amount: toLong(price), nanos: 0 }),
            duration,
            randomId: randomLong(),
          })
        );
      });
    },
  };
}
