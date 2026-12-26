import { Type } from "@sinclair/typebox";
import { Api } from "telegram";
import type { Tool, ToolExecutor, ToolResult } from "../../types.js";
import { getErrorMessage } from "../../../../utils/errors.js";
import { createLogger } from "../../../../utils/logger.js";
import { getClient } from "../../../../sdk/telegram-utils.js";

const log = createLogger("Tools");

/**
 * Parameters for getting user info
 */
interface GetUserInfoParams {
  userId?: string;
  username?: string;
}

/**
 * Tool definition for getting user information
 */
export const telegramGetUserInfoTool: Tool = {
  name: "telegram_get_user_info",
  description:
    "Inspect a user profile by username or userId. Returns name, bio, online status, premium/verified flags, and common chats count.",
  category: "data-bearing",
  parameters: Type.Object({
    userId: Type.Optional(
      Type.String({
        description: "User ID to look up",
      })
    ),
    username: Type.Optional(
      Type.String({
        description: "Username to look up (with or without @)",
      })
    ),
  }),
};

/**
 * Executor for telegram_get_user_info tool
 */
export const telegramGetUserInfoExecutor: ToolExecutor<GetUserInfoParams> = async (
  params,
  context
): Promise<ToolResult> => {
  try {
    const { userId, username } = params;

    if (!userId && !username) {
      return {
        success: false,
        error: "Must provide either userId or username",
      };
    }

    const gramJsClient = getClient(context.bridge);

    // Resolve the user entity
    let entity: Api.User;
    try {
      if (username) {
        const cleanUsername = username.replace("@", "");
        entity = (await gramJsClient.getEntity(cleanUsername)) as Api.User;
      } else {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- userId guaranteed when username is absent
        entity = (await gramJsClient.getEntity(userId!)) as Api.User;
      }
    } catch {
      return {
        success: false,
        error: `User not found: ${username || userId}`,
      };
    }

    // Check if it's actually a user (not a channel/group)
    if (entity.className !== "User") {
      return {
        success: false,
        error: `Entity is not a user (got ${entity.className})`,
      };
    }

    // Get full user info for bio/about
    let fullUser: Api.users.UserFull | null = null;
    try {
      fullUser = (await gramJsClient.invoke(
        new Api.users.GetFullUser({
          id: entity,
        })
      )) as Api.users.UserFull;
    } catch (error) {
      // Full user info may not be available for all users
      log.warn({ err: error }, "Could not get full user info");
    }

    // Extract photo info
    let photoInfo = null;
    if (entity.photo && entity.photo.className === "UserProfilePhoto") {
      const photo = entity.photo as Api.UserProfilePhoto;
      photoInfo = {
        hasPhoto: true,
        photoId: photo.photoId?.toString(),
      };
    }

    // Build response

    const userInfo: Record<string, unknown> = {
      id: entity.id.toString(),
      username: entity.username || null,
      firstName: entity.firstName || null,
      lastName: entity.lastName || null,
      fullName: [entity.firstName, entity.lastName].filter(Boolean).join(" ") || null,
      phone: entity.phone || null,

      // Status flags
      isBot: entity.bot || false,
      isPremium: entity.premium || false,
      isVerified: entity.verified || false,
      isScam: entity.scam || false,
      isFake: entity.fake || false,
      isRestricted: entity.restricted || false,

      // Access info
      accessHash: entity.accessHash?.toString(),

      // Photo
      photo: photoInfo,
    };

    // Add full user info if available
    if (fullUser?.fullUser) {
      const full = fullUser.fullUser;
      userInfo.bio = full.about || null;
      userInfo.commonChatsCount = full.commonChatsCount || 0;
      userInfo.canPinMessage = full.canPinMessage || false;
      userInfo.blocked = full.blocked || false;
      userInfo.voiceMessagesForbidden = full.voiceMessagesForbidden || false;
    }

    log.info(`get_user_info: ${userInfo.fullName || userInfo.username || userInfo.id}`);

    return {
      success: true,
      data: userInfo,
    };
  } catch (error) {
    log.error({ err: error }, "Error getting user info");
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
};
