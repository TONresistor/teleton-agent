import { Type } from "@sinclair/typebox";
import type { Tool, ToolExecutor, ToolResult } from "../types.js";
import { loadWallet, getCachedTonClient } from "../../../ton/wallet-service.js";
import { toNano, fromNano, internal } from "@ton/ton";
import { Address } from "@ton/core";
import { tonapiFetch } from "../../../constants/api-endpoints.js";
import { getErrorMessage } from "../../../utils/errors.js";
import { createLogger } from "../../../utils/logger.js";
import { withTxLock } from "../../../ton/tx-lock.js";
import { openWallet } from "../../../ton/wallet-open.js";
import { sendWalletTx, tonExplorerTxUrl } from "../../../ton/confirm.js";

const log = createLogger("Tools");
interface DnsBidParams {
  domain: string;
  amount: number;
}
export const dnsBidTool: Tool = {
  name: "dns_bid",
  description:
    'Place a bid on a .ton domain auction. Bid must be >= 105% of current bid. Use dns_check first. Examples: domain="alice", amount=5.',
  parameters: Type.Object({
    domain: Type.String({
      description: "Domain name (with or without .ton extension)",
    }),
    amount: Type.Number({
      description: "Bid amount in GRAM (must be >= 105% of current bid)",
      minimum: 1,
    }),
  }),
};
export const dnsBidExecutor: ToolExecutor<DnsBidParams> = async (
  params,
  _context
): Promise<ToolResult> => {
  try {
    let { domain } = params;
    const { amount } = params;

    // Normalize domain
    domain = domain.toLowerCase().replace(/\.ton$/, "");
    const fullDomain = `${domain}.ton`;

    // Get domain info to find NFT address
    const dnsResponse = await tonapiFetch(`/dns/${fullDomain}`);

    if (dnsResponse.status === 404) {
      return {
        success: false,
        error: `Domain ${fullDomain} is not minted yet. Use dns_start_auction to start an auction.`,
      };
    }

    if (!dnsResponse.ok) {
      return {
        success: false,
        error: `TonAPI error: ${dnsResponse.status}`,
      };
    }

    const dnsInfo = await dnsResponse.json();

    // Check if domain is in auction (no owner yet)
    if (dnsInfo.item?.owner?.address) {
      return {
        success: false,
        error: `Domain ${fullDomain} is already owned. Cannot bid on owned domains.`,
      };
    }

    const nftAddress = dnsInfo.item?.address;
    if (!nftAddress) {
      return {
        success: false,
        error: `Could not determine NFT address for ${fullDomain}`,
      };
    }

    // Get auction details to validate bid amount
    const auctionsResponse = await tonapiFetch(`/dns/auctions?tld=ton`);

    if (auctionsResponse.ok) {
      const auctions = await auctionsResponse.json();
      const auction = auctions.data?.find(
        (a: { domain: string; price: string }) => a.domain === fullDomain
      );

      if (auction) {
        const currentBid = parseFloat(fromNano(auction.price));
        const minBid = currentBid * 1.05;

        if (amount < minBid) {
          return {
            success: false,
            error: `Bid too low. Current bid: ${currentBid} GRAM. Minimum required: ${minBid.toFixed(2)} GRAM (+5%)`,
          };
        }
      }
    }

    const walletData = loadWallet();
    if (!walletData) {
      return {
        success: false,
        error: "Wallet not initialized. Contact admin to generate wallet.",
      };
    }

    const client = await getCachedTonClient();
    const opened = await openWallet(client);
    if (!opened) {
      return { success: false, error: "Wallet key derivation failed." };
    }
    const { keyPair, contract } = opened;

    const sent = await withTxLock(async () => {
      // Send bid (just GRAM, no body needed for bids - op=0 is implicit)
      return sendWalletTx(client, contract, {
        secretKey: keyPair.secretKey,
        messages: [
          internal({
            to: Address.parse(nftAddress),
            value: toNano(amount),
            body: "", // Empty body for bid
            bounce: true,
          }),
        ],
      });
    });

    if (!sent) {
      return { success: false, error: "Bid failed or could not be confirmed on-chain." };
    }

    return {
      success: true,
      data: {
        domain: fullDomain,
        amount: `${amount} GRAM`,
        nftAddress,
        from: walletData.address,
        txHash: sent.hash,
        message: `Bid placed on ${fullDomain}: ${amount} GRAM — confirmed on-chain\n  From: ${walletData.address}\n  NFT: ${nftAddress}\n  tx ${sent.hash}\n  ${tonExplorerTxUrl(sent.hash)}`,
      },
    };
  } catch (error) {
    log.error({ err: error }, "Error in dns_bid");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
