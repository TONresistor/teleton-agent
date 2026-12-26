import type { JettonBalance, JettonInfo, NftItem, PluginLogger } from "@teleton-agent/sdk";
import { getWalletAddress } from "../ton/wallet-service.js";
import { tonapiFetch } from "../constants/api-endpoints.js";
import { fetchJettonMeta, findJettonBalance, formatTokenBalance } from "./ton/jetton-api.js";
import { mapNftItem, type TonApiNftItem } from "./ton/nft-api.js";

export function createAssetQueries(log: PluginLogger) {
  return {
    async getJettonBalances(ownerAddress?: string): Promise<JettonBalance[]> {
      try {
        const addr = ownerAddress ?? getWalletAddress();
        if (!addr) return [];

        const response = await tonapiFetch(`/accounts/${encodeURIComponent(addr)}/jettons`);
        if (!response.ok) {
          log.error(`ton.getJettonBalances() TonAPI error: ${response.status}`);
          return [];
        }

        const data = await response.json();
        const balances: JettonBalance[] = [];

        for (const item of data.balances || []) {
          const { balance, wallet_address, jetton } = item;
          if (jetton.verification === "blacklist") continue;

          const decimals = jetton.decimals ?? 9;
          const balanceFormatted = formatTokenBalance(BigInt(balance), decimals);

          balances.push({
            jettonAddress: jetton.address,
            walletAddress: wallet_address.address,
            balance,
            balanceFormatted,
            symbol: jetton.symbol || "UNKNOWN",
            name: jetton.name || "Unknown Token",
            decimals,
            verified: jetton.verification === "whitelist",
            usdPrice: item.price?.prices?.USD == null ? undefined : Number(item.price.prices.USD),
          });
        }

        return balances;
      } catch (error) {
        log.error("ton.getJettonBalances() failed:", error);
        return [];
      }
    },

    async getJettonInfo(jettonAddress: string): Promise<JettonInfo | null> {
      try {
        const { ok, status, meta } = await fetchJettonMeta(jettonAddress);
        if (status === 404) return null;
        if (!ok || !meta) {
          log.error(`ton.getJettonInfo() TonAPI error: ${status}`);
          return null;
        }

        return {
          address: meta.address,
          name: meta.name,
          symbol: meta.symbol,
          decimals: meta.decimals,
          totalSupply: meta.totalSupply,
          holdersCount: meta.holdersCount,
          verified: meta.verified,
          description: meta.description,
          image: meta.image,
        };
      } catch (error) {
        log.error("ton.getJettonInfo() failed:", error);
        return null;
      }
    },

    async getJettonWalletAddress(
      ownerAddress: string,
      jettonAddress: string
    ): Promise<string | null> {
      try {
        const response = await tonapiFetch(`/accounts/${encodeURIComponent(ownerAddress)}/jettons`);
        if (!response.ok) {
          log.error(`ton.getJettonWalletAddress() TonAPI error: ${response.status}`);
          return null;
        }

        const data = await response.json();

        const match = findJettonBalance(data.balances ?? [], jettonAddress);
        return match?.wallet_address?.address ?? null;
      } catch (error) {
        log.error("ton.getJettonWalletAddress() failed:", error);
        return null;
      }
    },

    // ─── NFT ─────────────────────────────────────────────────────

    async getNftItems(ownerAddress?: string): Promise<NftItem[]> {
      try {
        const addr = ownerAddress ?? getWalletAddress();
        if (!addr) return [];

        const response = await tonapiFetch(
          `/accounts/${encodeURIComponent(addr)}/nfts?limit=100&indirect_ownership=true`
        );
        if (!response.ok) {
          log.error(`ton.getNftItems() TonAPI error: ${response.status}`);
          return [];
        }

        const data = await response.json();
        if (!Array.isArray(data.nft_items)) return [];

        return data.nft_items
          .filter((item: TonApiNftItem) => item.trust !== "blacklist")
          .map((item: TonApiNftItem) => mapNftItem(item));
      } catch (error) {
        log.error("ton.getNftItems() failed:", error);
        return [];
      }
    },

    async getNftInfo(nftAddress: string): Promise<NftItem | null> {
      try {
        const response = await tonapiFetch(`/nfts/${encodeURIComponent(nftAddress)}`);
        if (response.status === 404) return null;
        if (!response.ok) {
          log.error(`ton.getNftInfo() TonAPI error: ${response.status}`);
          return null;
        }

        const item = await response.json();
        return mapNftItem(item);
      } catch (error) {
        log.error("ton.getNftInfo() failed:", error);
        return null;
      }
    },
  };
}
