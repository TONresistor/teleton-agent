import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Api, type TelegramClient } from "telegram";
import { keyPairFromSeed, mnemonicNew, mnemonicToPrivateKey } from "@ton/crypto";
import { WalletContractV4, WalletContractV5R1 } from "@ton/ton";
import { Address, beginCell, Cell, loadMessage, loadMessageRelaxed } from "@ton/core";
import { toLong } from "../../utils/gramjs-bigint.js";
import { telegramWalletSendExecutor } from "../../agent/tools/telegram/wallet/send-transfer.js";
import type { ToolContext } from "../../agent/tools/types.js";

const mocks = vi.hoisted(() => ({
  root: `/tmp/teleton-wallet-transfer-${process.pid}`,
  state: vi.fn(),
  seqno: vi.fn(),
  account: vi.fn(),
  bootstrap: vi.fn(),
  memoryKeys: vi.fn(),
}));
vi.mock("../../workspace/paths.js", () => ({ TELETON_ROOT: mocks.root }));
vi.mock("../../ton/wallet-service.js", () => ({
  getCachedTonClient: async () => ({
    getContractState: mocks.account,
    open: () => ({ getSeqno: mocks.seqno }),
  }),
  getTelegramWalletSigningKeys: mocks.memoryKeys,
}));
vi.mock("../wallet-bootstrap.js", () => ({ getTelegramWalletBootstrap: mocks.bootstrap }));
import { sendTelegramWalletTransfer, telegramWalletSigner } from "../wallet-transfer.js";
import { NativeTelegramWallet } from "../wallet-protocol.js";

let words: string[];
let wallet: WalletContractV4;
let state: Api.WalletState;
const send = vi.fn();
const invoke = vi.fn();
const getEntity = vi.fn();
const getInputEntity = vi.fn();
const client = {
  invoke,
  getEntity,
  getInputEntity,
  getSender: async () => ({ send }),
  session: { dcId: 2 },
} as unknown as TelegramClient;
const keyFile = join(mocks.root, "telegram-wallet.json");
const pendingFile = join(mocks.root, "telegram-wallet-pending.json");
const params = { to: "", amount: "0.1", comment: "test" };

beforeAll(async () => {
  words = await mnemonicNew();
  const keys = await mnemonicToPrivateKey(words);
  wallet = WalletContractV4.create({ workchain: 0, publicKey: keys.publicKey });
  state = new Api.WalletState({
    address: wallet.address.toString(),
    publicKey: keys.publicKey,
    balance: toLong("1000000000"),
  });
  params.to = wallet.address.toString();
});
beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockReset();
  mocks.bootstrap.mockReset();
  mocks.memoryKeys.mockReset();
  rmSync(mocks.root, { recursive: true, force: true });
  mkdirSync(mocks.root);
  writeFileSync(keyFile, JSON.stringify({ version: "v4", mnemonic: words }), { mode: 0o600 });
  mocks.seqno.mockResolvedValue(7);
  mocks.account.mockResolvedValue({ state: "active", code: wallet.init.code.toBoc() });
  invoke.mockImplementation(async (request) =>
    request instanceof Api.wallet.GetState
      ? state
      : new Api.wallet.Transactions({ balance: toLong(1), transactions: [], chats: [], users: [] })
  );
  send.mockResolvedValue(
    new Api.Updates({
      updates: [new Api.UpdateSentWalletTransaction({ msgHash: "receipt-hash" })],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    })
  );
});
afterAll(() => {
  rmSync(mocks.root, { recursive: true, force: true });
});

describe("Telegram wallet transfers", () => {
  it.each(["@alice", "42"])(
    "sends to the linked wallet and keeps the Telegram identity for %s",
    async (to) => {
      const destination = Address.parseRaw(`0:${"ab".repeat(32)}`);
      getEntity.mockResolvedValue(new Api.User({ id: toLong(42), username: "alice" }));
      getInputEntity.mockResolvedValue(
        new Api.InputPeerUser({ userId: toLong(42), accessHash: toLong(99) })
      );
      invoke.mockImplementation(async (request) =>
        request instanceof Api.wallet.GetState
          ? state
          : new Api.wallet.UserAddresses({
              addresses: [
                new Api.WalletUserAddress({
                  userId: toLong(42),
                  address: destination.toString(),
                  publicKey: Buffer.alloc(32),
                }),
              ],
              users: [],
            })
      );
      const context = {
        bridge: {
          getMode: () => "user",
          getClient: () => ({ getClient: () => client }),
        },
      } as unknown as ToolContext;

      await expect(
        telegramWalletSendExecutor({ to, amount: "0.1" }, context)
      ).resolves.toMatchObject({ success: true, data: { status: "pending" } });

      expect(getEntity).toHaveBeenCalledExactlyOnceWith(
        to === "42" ? new Api.PeerUser({ userId: toLong(42) }) : to
      );
      expect(send).toHaveBeenCalledTimes(1);
      const request = send.mock.calls[0][0] as Api.wallet.SendTransfer;
      expect(request.userId).toBeInstanceOf(Api.InputUser);
      expect((request.userId as Api.InputUser).userId.toString()).toBe("42");
      expect((request.userId as Api.InputUser).accessHash.toString()).toBe("99");
      const message = loadMessage(Cell.fromBoc(request.dataNormal)[0].beginParse());
      const outgoing = loadMessageRelaxed(message.body.refs[0].beginParse());
      expect(outgoing.info.type).toBe("internal");
      if (outgoing.info.type === "internal") {
        expect(outgoing.info.dest.equals(destination)).toBe(true);
        expect(outgoing.info.value.coins).toBe(100_000_000n);
        expect(outgoing.info.bounce).toBe(false);
      }
    }
  );

  it("refuses a Telegram recipient with no linked wallet", async () => {
    getEntity.mockResolvedValue(new Api.User({ id: toLong(42) }));
    getInputEntity.mockResolvedValue(
      new Api.InputPeerUser({ userId: toLong(42), accessHash: toLong(99) })
    );
    invoke.mockImplementation(async (request) =>
      request instanceof Api.wallet.GetState
        ? state
        : new Api.wallet.UserAddresses({ addresses: [], users: [] })
    );

    await expect(sendTelegramWalletTransfer(client, { ...params, to: "42" })).rejects.toThrow(
      "no wallet address"
    );
    expect(send).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "uses in-memory native keys and checks the active wallet before sending (changed=%s)",
    async (changed) => {
      rmSync(keyFile);
      const anchorSeed = Buffer.alloc(32, 3);
      const signingSeed = Buffer.alloc(32, 4);
      const active = new NativeTelegramWallet(keyPairFromSeed(anchorSeed).publicKey);
      const currentState = new Api.WalletState({
        address: active.address.toString(),
        publicKey: keyPairFromSeed(signingSeed).publicKey,
        balance: toLong("1000000000"),
      });
      mocks.memoryKeys.mockReturnValueOnce({ anchorSeed, signingSeed });
      const unlockSigner = vi.fn(async () => {});
      mocks.bootstrap.mockReturnValue({ unlockSigner });
      mocks.account.mockResolvedValue({
        state: "active",
        code: active.init.code.toBoc(),
        data: beginCell().storeUint(0, 72).storeBuffer(currentState.publicKey).endCell().toBoc(),
      });
      mocks.seqno.mockResolvedValue(7);
      invoke
        .mockResolvedValueOnce(currentState)
        .mockResolvedValueOnce(changed ? state : currentState);

      const transfer = sendTelegramWalletTransfer(client, params);
      if (changed) {
        await expect(transfer).rejects.toThrow("wallet changed before submission");
        expect(send).not.toHaveBeenCalled();
        expect(existsSync(pendingFile)).toBe(false);
      } else {
        await expect(transfer).resolves.toMatchObject({ status: "submitted" });
        expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(Api.wallet.SendTransfer));
      }
      expect(unlockSigner).toHaveBeenCalledExactlyOnceWith(currentState);
      expect(anchorSeed).toEqual(Buffer.alloc(32));
      expect(signingSeed).toEqual(Buffer.alloc(32));
      expect(existsSync(keyFile)).toBe(false);
    }
  );

  it("supports a standard v5r1 wallet whose key and address match Telegram", async () => {
    const keys = await mnemonicToPrivateKey(words);
    const v5 = WalletContractV5R1.create({ workchain: 0, publicKey: keys.publicKey });
    writeFileSync(keyFile, JSON.stringify({ version: "v5r1", mnemonic: words }), { mode: 0o600 });
    invoke.mockResolvedValue(
      new Api.WalletState({
        address: v5.address.toString(),
        publicKey: keys.publicKey,
        balance: toLong("1000000000"),
      })
    );
    mocks.account.mockResolvedValue({ state: "active", code: v5.init.code.toBoc() });
    expect((await sendTelegramWalletTransfer(client, params)).status).toBe("submitted");
    const message = loadMessage(Cell.fromBoc(send.mock.calls[0][0].dataNormal)[0].beginParse());
    if (message.info.type !== "external-in") throw new Error("Expected external message");
    expect(message.info.dest.equals(v5.address)).toBe(true);
  });

  it("signs the matching wallet and submits a single RPC without exposing the key", async () => {
    const result = await sendTelegramWalletTransfer(client, params);
    expect(result).toMatchObject({ status: "submitted", telegramStatus: "pending", txHash: null });
    expect(send).toHaveBeenCalledTimes(1);
    const request = send.mock.calls[0][0] as Api.wallet.SendTransfer;
    expect(request).toBeInstanceOf(Api.wallet.SendTransfer);
    expect(request.userId).toBeInstanceOf(Api.InputUserEmpty);
    expect(getEntity).not.toHaveBeenCalled();
    expect(request.dataGasless).toBeUndefined();
    const message = loadMessage(Cell.fromBoc(request.dataNormal)[0].beginParse());
    expect(message.info.type).toBe("external-in");
    if (message.info.type === "external-in")
      expect(message.info.dest.equals(wallet.address)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(words.join(" "));
    expect(JSON.parse(readFileSync(pendingFile, "utf8")).messageHash).toBe("receipt-hash");
  });
  it.each([
    [false, "sent"],
    [true, "failed"],
  ])(
    "uses the Telegram receipt for a transaction with failed=%s",
    async (failed, telegramStatus) => {
      send.mockResolvedValue(
        new Api.UpdateShort({
          date: 0,
          update: new Api.UpdateSentWalletTransaction({
            msgHash: "receipt-hash",
            transaction: new Api.WalletTransaction({
              id: "transaction-id",
              txHash: "transaction-hash",
              failed,
              amount: toLong("100000000"),
              fee: toLong(1),
              date: 0,
              peer: new Api.WalletTransactionPeerUnsupported(),
            }),
          }),
        })
      );
      await expect(sendTelegramWalletTransfer(client, params)).resolves.toMatchObject({
        telegramStatus,
        txHash: "transaction-hash",
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledExactlyOnceWith(expect.any(Api.wallet.GetState));
    }
  );
  it("refuses a missing signing key before broadcasting", async () => {
    rmSync(keyFile);
    await expect(sendTelegramWalletTransfer(client, params)).rejects.toThrow(
      "signing key is not configured"
    );
    expect(send).not.toHaveBeenCalled();
  });
  it("refuses unsafe permissions and mismatched public keys", async () => {
    chmodSync(keyFile, 0o644);
    await expect(telegramWalletSigner(state)).rejects.toThrow("0600");
    chmodSync(keyFile, 0o600);
    await expect(
      telegramWalletSigner(
        new Api.WalletState({
          address: state.address,
          publicKey: Buffer.alloc(32),
          balance: toLong(1),
        })
      )
    ).rejects.toThrow("public key");
  });
  it("refuses a different on-chain wallet implementation", async () => {
    mocks.account.mockResolvedValue({ state: "active", code: Cell.EMPTY.toBoc() });
    await expect(sendTelegramWalletTransfer(client, params)).rejects.toThrow("on-chain code");
    expect(send).not.toHaveBeenCalled();
  });
  it("retains unknown outcomes across calls and never automatically resends", async () => {
    send.mockRejectedValue(new Error("TIMEOUT"));
    expect((await sendTelegramWalletTransfer(client, params)).status).toBe("unknown");
    await expect(sendTelegramWalletTransfer(client, params)).rejects.toThrow("still unresolved");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("clears the pending marker on an explicit Telegram rejection", async () => {
    send.mockRejectedValue(Object.assign(new Error("WALLET_KEY_MISMATCH"), { code: 400 }));
    await expect(sendTelegramWalletTransfer(client, params)).rejects.toThrow("WALLET_KEY_MISMATCH");
    expect(existsSync(pendingFile)).toBe(false);
  });
  it.each(["0", "-1", "0.0000000001", "NaN", "1e2"])(
    "rejects invalid amount %s",
    async (amount) => {
      await expect(sendTelegramWalletTransfer(client, { ...params, amount })).rejects.toThrow(
        "Amount"
      );
      expect(send).not.toHaveBeenCalled();
    }
  );
});
