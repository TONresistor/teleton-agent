import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ tonapiFetch: vi.fn() }));

vi.mock("../../../../constants/api-endpoints.js", () => ({ tonapiFetch: mocks.tonapiFetch }));

import { jettonInfoExecutor } from "../jetton-info.js";
import { jettonHoldersExecutor } from "../jetton-holders.js";

const context = {} as never;
const address = "EQ_test_jetton";

function jettonBody(decimals: unknown, totalSupply = "5000000000") {
  return new Response(
    JSON.stringify({
      metadata: { name: "Test", symbol: "TST", decimals },
      total_supply: totalSupply,
      holders_count: 1,
    })
  );
}

beforeEach(() => vi.clearAllMocks());

describe("jetton_info decimals", () => {
  it("reads normal decimals", async () => {
    mocks.tonapiFetch.mockResolvedValue(jettonBody("6", "5000000"));
    const result = await jettonInfoExecutor({ jetton_address: address }, context);
    expect(result.success).toBe(true);
    expect((result.data as { decimals: number }).decimals).toBe(6);
  });

  it("falls back to 9 when decimals is not a number", async () => {
    mocks.tonapiFetch.mockResolvedValue(jettonBody("abc"));
    const result = await jettonInfoExecutor({ jetton_address: address }, context);
    expect(result.success).toBe(true);
    expect((result.data as { decimals: number }).decimals).toBe(9);
  });

  it("falls back to 9 when decimals is negative", async () => {
    mocks.tonapiFetch.mockResolvedValue(jettonBody("-3"));
    const result = await jettonInfoExecutor({ jetton_address: address }, context);
    expect((result.data as { decimals: number }).decimals).toBe(9);
  });

  it("does not lose precision for large decimals", async () => {
    mocks.tonapiFetch.mockResolvedValue(jettonBody("30", "1" + "0".repeat(30)));
    const result = await jettonInfoExecutor({ jetton_address: address }, context);
    expect(result.success).toBe(true);
    expect((result.data as { totalSupplyRaw: string }).totalSupplyRaw).toBe("1" + "0".repeat(30));
    expect((result.data as { totalSupply: string }).totalSupply).toBe("1");
  });
});

describe("jetton_holders decimals", () => {
  it("falls back to 9 when decimals is not a number", async () => {
    mocks.tonapiFetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ addresses: [{ owner: { address: "EQ_owner" }, balance: "2000000000" }] })
        )
      )
      .mockResolvedValueOnce(jettonBody("abc"));
    const result = await jettonHoldersExecutor({ jetton_address: address }, context);
    expect(result.success).toBe(true);
    const holders = (result.data as { holders: { balance: string }[] }).holders;
    expect(holders[0].balance).toBe("2");
  });
});
