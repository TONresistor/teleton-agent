import { createTelegramGifts } from "./telegram-gifts.js";
import { createTelegramChats } from "./telegram-chats.js";
import type { ITelegramBridge } from "../telegram/bridge-interface.js";
import type { Api } from "telegram";
import type { PluginLogger, PollOptions } from "@teleton-agent/sdk";
import { PluginSDKError } from "@teleton-agent/sdk";
import { randomLong, toLong } from "../utils/gramjs-bigint.js";
import { requireNonEmpty } from "./validation.js";
import { createTelegramRuntime, type TelegramUserOpContext } from "./telegram/runtime.js";

export function createTelegramSocialSDK(
  bridge: ITelegramBridge,
  log: PluginLogger,
  mode?: "user" | "bot"
) {
  const runtime = createTelegramRuntime(bridge, mode);
  const { requireUserMode, userOp } = runtime;

  /** Issue an EditBanned with the given rights — shared by ban/unban/mute. */
  async function editBanned(
    ctx: TelegramUserOpContext,
    chatId: string,
    userId: number | string,
    bannedRights: Api.ChatBannedRights
  ): Promise<void> {
    await ctx.client.invoke(
      new ctx.Api.channels.EditBanned({
        channel: chatId,
        participant: userId.toString(),
        bannedRights,
      })
    );
  }

  function validatePoll(question: string, answers: string[], label: "Poll" | "Quiz"): void {
    requireNonEmpty(question, `${label} question`);
    if (!answers || answers.length < 2) {
      throw new PluginSDKError(`${label} must have at least 2 answers`, "INVALID_INPUT");
    }
    if (answers.length > 10) {
      throw new PluginSDKError(`${label} cannot have more than 10 answers`, "INVALID_INPUT");
    }
    answers.forEach((answer, index) => requireNonEmpty(answer, `${label} answer ${index + 1}`));
  }

  return {
    ...createTelegramChats(runtime, log),
    // ─── Interactive ──────────────────────────────────────────

    async createPoll(
      chatId: string,
      question: string,
      answers: string[],
      opts?: PollOptions
    ): Promise<number | null> {
      return userOp("createPoll", "create poll", async ({ client, Api }) => {
        validatePoll(question, answers, "Poll");
        const anonymous = opts?.isAnonymous ?? true;
        const multipleChoice = opts?.multipleChoice ?? false;

        const poll = new Api.Poll({
          id: randomLong(),
          question: new Api.TextWithEntities({ text: question, entities: [] }),
          answers: answers.map(
            (opt, idx) =>
              new Api.PollAnswer({
                text: new Api.TextWithEntities({ text: opt, entities: [] }),
                option: Buffer.from([idx]),
              })
          ),
          publicVoters: !anonymous,
          multipleChoice,
          hash: toLong(0),
        });

        const result = await client.invoke(
          new Api.messages.SendMedia({
            peer: chatId,
            media: new Api.InputMediaPoll({ poll }),
            message: "",
            randomId: randomLong(),
          })
        );

        // Extract message ID from updates
        if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
          for (const update of result.updates) {
            if (
              update.className === "UpdateNewMessage" ||
              update.className === "UpdateNewChannelMessage"
            ) {
              return update.message?.id ?? null;
            }
          }
        }

        return null;
      });
    },

    async createQuiz(
      chatId: string,
      question: string,
      answers: string[],
      correctIndex: number,
      explanation?: string
    ): Promise<number | null> {
      return userOp("createQuiz", "create quiz", async ({ client, Api }) => {
        validatePoll(question, answers, "Quiz");
        if (
          !Number.isSafeInteger(correctIndex) ||
          correctIndex < 0 ||
          correctIndex >= answers.length
        ) {
          throw new PluginSDKError(
            `correctIndex ${correctIndex} is out of bounds (0-${answers.length - 1})`,
            "INVALID_INPUT"
          );
        }
        const poll = new Api.Poll({
          id: randomLong(),
          question: new Api.TextWithEntities({ text: question, entities: [] }),
          answers: answers.map(
            (opt, idx) =>
              new Api.PollAnswer({
                text: new Api.TextWithEntities({ text: opt, entities: [] }),
                option: Buffer.from([idx]),
              })
          ),
          quiz: true,
          publicVoters: false,
          multipleChoice: false,
          hash: toLong(0),
        });

        const result = await client.invoke(
          new Api.messages.SendMedia({
            peer: chatId,
            media: new Api.InputMediaPoll({
              poll,
              correctAnswers: [correctIndex],
              solution: explanation,
              solutionEntities: [],
            }),
            message: "",
            randomId: randomLong(),
          })
        );

        if (result instanceof Api.Updates || result instanceof Api.UpdatesCombined) {
          for (const update of result.updates) {
            if (
              update.className === "UpdateNewMessage" ||
              update.className === "UpdateNewChannelMessage"
            ) {
              return update.message?.id ?? null;
            }
          }
        }

        return null;
      });
    },

    // ─── Moderation ───────────────────────────────────────────

    async banUser(chatId: string, userId: number | string): Promise<void> {
      return userOp("banUser", "ban user", async (ctx) => {
        await editBanned(
          ctx,
          chatId,
          userId,
          new ctx.Api.ChatBannedRights({
            untilDate: 0,
            viewMessages: true,
            sendMessages: true,
            sendMedia: true,
            sendStickers: true,
            sendGifs: true,
            sendGames: true,
            sendInline: true,
            embedLinks: true,
          })
        );
      });
    },

    async unbanUser(chatId: string, userId: number | string): Promise<void> {
      return userOp("unbanUser", "unban user", async (ctx) => {
        await editBanned(ctx, chatId, userId, new ctx.Api.ChatBannedRights({ untilDate: 0 }));
      });
    },

    async muteUser(chatId: string, userId: number | string, untilDate: number): Promise<void> {
      return userOp("muteUser", "mute user", async (ctx) => {
        await editBanned(
          ctx,
          chatId,
          userId,
          new ctx.Api.ChatBannedRights({ untilDate, sendMessages: true })
        );
      });
    },

    ...createTelegramGifts(runtime, log),
    // ─── Extended Moderation ──────────────────────────────────

    async kickUser(chatId: string, userId: number | string): Promise<void> {
      requireUserMode("kickUser");
      // Ban then immediately unban = kick (user is removed but can rejoin)
      await this.banUser(chatId, userId);
      await this.unbanUser(chatId, userId);
    },

    // ─── Stories ───────────────────────────────────────────────

    async sendStory(mediaPath: string, opts?: { caption?: string }): Promise<number | null> {
      return userOp("sendStory", "send story", async ({ client, Api }) => {
        requireNonEmpty(mediaPath, "Story media path");
        const { helpers } = await import("telegram");
        const { CustomFile } = await import("telegram/client/uploads.js");
        const { readFileSync, statSync } = await import("fs");
        const { basename, resolve, normalize, relative, isAbsolute, sep } = await import("path");
        const { homedir } = await import("os");
        const { realpathSync } = await import("fs");

        const filePath = realpathSync(resolve(normalize(mediaPath)));
        const home = homedir();
        const teletonWorkspace = `${home}/.teleton/workspace/`;
        const allowedPrefixes = [
          "/tmp/",
          `${home}/Downloads/`,
          `${home}/Pictures/`,
          `${home}/Videos/`,
          `${teletonWorkspace}uploads/`,
          `${teletonWorkspace}downloads/`,
          `${teletonWorkspace}memes/`,
        ];
        if (
          !allowedPrefixes.some((prefix) => {
            let root: string;
            try {
              root = realpathSync(prefix);
            } catch {
              root = resolve(prefix);
            }
            const path = relative(root, filePath);
            return (
              path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)
            );
          })
        ) {
          throw new PluginSDKError(
            "sendStory: media path must be within /tmp, Downloads, Pictures, or Videos",
            "OPERATION_FAILED"
          );
        }

        const fileName = basename(filePath);
        const fileSize = statSync(filePath).size;
        const fileBuffer = readFileSync(filePath);
        const isVideo = filePath.toLowerCase().match(/\.(mp4|mov|avi|webm|mkv|m4v)$/);

        const customFile = new CustomFile(fileName, fileSize, filePath, fileBuffer);

        const uploadedFile = await client.uploadFile({
          file: customFile,
          workers: 1,
        });

        let inputMedia;
        if (isVideo) {
          inputMedia = new Api.InputMediaUploadedDocument({
            file: uploadedFile,
            mimeType: "video/mp4",
            attributes: [
              new Api.DocumentAttributeVideo({
                duration: 0,
                w: 720,
                h: 1280,
                supportsStreaming: true,
              }),
              new Api.DocumentAttributeFilename({ fileName }),
            ],
          });
        } else {
          inputMedia = new Api.InputMediaUploadedPhoto({
            file: uploadedFile,
          });
        }

        const privacyRules = [new Api.InputPrivacyValueAllowAll()];

        const result = await client.invoke(
          new Api.stories.SendStory({
            peer: "me",
            media: inputMedia,
            caption: opts?.caption || "",
            privacyRules,
            randomId: helpers.generateRandomBigInt(),
          })
        );

        const storyUpdate =
          result instanceof Api.Updates || result instanceof Api.UpdatesCombined
            ? result.updates.find((u) => u.className === "UpdateStory")
            : undefined;
        return storyUpdate?.story?.id ?? null;
      });
    },
  };
}
