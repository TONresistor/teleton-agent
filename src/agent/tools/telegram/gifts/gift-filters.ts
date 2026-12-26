import { Type, type Static } from "@sinclair/typebox";
import { Api, type TelegramClient } from "telegram";
import { toLong } from "../../../../utils/gramjs-bigint.js";

const longIdPattern = "^[0-9]{1,19}$";
const maxBackdropId = 2_147_483_647;
const maxLong = 9_223_372_036_854_775_807n;

const attributeId = Type.Union([
  Type.Object({ type: Type.Literal("model"), id: Type.String({ pattern: longIdPattern }) }),
  Type.Object({ type: Type.Literal("pattern"), id: Type.String({ pattern: longIdPattern }) }),
  Type.Object({
    type: Type.Literal("backdrop"),
    id: Type.Integer({ minimum: 0, maximum: maxBackdropId }),
  }),
]);

const namedFilter = Type.String({
  minLength: 1,
  description: "Exact attribute name for one collection, or decimal ID as a string.",
});

export const giftFilters = Type.Object({
  collection: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "Exact collection title (e.g. Plush Pepe) or decimal ID as a string. Use only one of collection, giftId, giftIds.",
    })
  ),
  giftId: Type.Optional(
    Type.String({ pattern: longIdPattern, description: "Single collection ID." })
  ),
  giftIds: Type.Optional(
    Type.Array(Type.String({ pattern: longIdPattern }), {
      minItems: 1,
      uniqueItems: true,
      description: "Collection IDs. Fragment supports one collection.",
    })
  ),
  model: Type.Optional(namedFilter),
  pattern: Type.Optional(namedFilter),
  backdrop: Type.Optional(
    Type.Union([namedFilter, Type.Integer({ minimum: 0, maximum: maxBackdropId })])
  ),
  attributes: Type.Optional(
    Type.Array(attributeId, {
      description:
        "Attribute IDs from previous results. Do not repeat a filter also passed by name.",
    })
  ),
});

type Filters = Static<typeof giftFilters>;

type AttributeId = Static<typeof attributeId>;
type Client = Pick<TelegramClient, "invoke">;

function checkedId(value: string) {
  if (!/^[0-9]{1,19}$/.test(value) || BigInt(value) > maxLong) {
    throw new Error("Expected a numeric Telegram ID in the signed 64-bit range.");
  }
  return value;
}

function normalize(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

async function resolveCollections(client: Client, { collection, giftId, giftIds }: Filters) {
  if (
    [collection, giftId, giftIds].filter((value) => value !== undefined).length !== 1 ||
    giftIds?.length === 0
  ) {
    throw new Error("Provide exactly one of collection, giftId or a non-empty list of giftIds.");
  }
  if (giftIds) return giftIds.map(checkedId);
  if (giftId !== undefined) return [checkedId(giftId)];
  const title = normalize(collection ?? "");
  if (!title) throw new Error("A collection name or ID is required.");
  if (/^\d+$/.test(title)) return [checkedId(title)];

  const catalog = await client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));
  const matches =
    catalog.className === "payments.StarGifts"
      ? catalog.gifts.filter((gift) => gift.title && normalize(gift.title) === title)
      : [];
  if (matches.length !== 1) {
    throw new Error(
      `${matches.length ? "Ambiguous" : "Unknown"} collection. Use a giftId from telegram_get_available_gifts.`
    );
  }
  return [matches[0].id.toString()];
}

function toAttributeId(attribute: AttributeId): Api.TypeStarGiftAttributeId {
  switch (attribute.type) {
    case "model":
      return new Api.StarGiftAttributeIdModel({ documentId: toLong(checkedId(attribute.id)) });
    case "pattern":
      return new Api.StarGiftAttributeIdPattern({ documentId: toLong(checkedId(attribute.id)) });
    case "backdrop":
      return new Api.StarGiftAttributeIdBackdrop({ backdropId: attribute.id });
  }
}

export function describeAttribute(attribute: Api.TypeStarGiftAttribute) {
  const type = attribute.className.replace("StarGiftAttribute", "").toLowerCase();
  const name = "name" in attribute ? attribute.name : undefined;
  if (
    attribute.className === "StarGiftAttributeModel" ||
    attribute.className === "StarGiftAttributePattern"
  ) {
    return { type, name, id: attribute.document.id.toString() };
  }
  if (attribute.className === "StarGiftAttributeBackdrop")
    return { type, name, id: attribute.backdropId };
  return { type, name };
}

export async function resolveGiftFilters(client: Client, params: Filters) {
  const ids = await resolveCollections(client, params);
  const attributes = params.attributes?.map(toAttributeId) ?? [];
  let catalog: ReturnType<typeof describeAttribute>[] | undefined;
  for (const type of ["model", "pattern", "backdrop"] as const) {
    const input = params[type];
    if (input === undefined) continue;
    if (params.attributes?.some((attr) => attr.type === type))
      throw new Error(`Provide ${type} only once.`);
    let id = String(input).trim();
    if (!id) throw new Error(`Provide a non-empty ${type} name or ID.`);
    if (!/^\d+$/.test(id)) {
      if (ids.length !== 1)
        throw new Error("Use one collection for attribute names, or use numeric attribute IDs.");
      // Fetch once per search, even when all three attributes are named.
      catalog ??= (
        await client.invoke(
          new Api.payments.GetStarGiftUpgradeAttributes({ giftId: toLong(ids[0]) })
        )
      ).attributes.map(describeAttribute);
      const matches = catalog.filter(
        (attr) => attr.type === type && attr.name && normalize(attr.name) === normalize(id)
      );
      if (matches.length !== 1 || matches[0].id === undefined) {
        throw new Error(
          `${matches.length ? "Ambiguous" : "Unknown"} ${type} for this collection. Use its exact name or numeric ID.`
        );
      }
      id = String(matches[0].id);
    }
    if (type === "backdrop") {
      if (Number(id) > maxBackdropId) throw new Error("Backdrop ID is out of range.");
      attributes.push(toAttributeId({ type, id: Number(id) }));
    } else {
      attributes.push(toAttributeId({ type, id }));
    }
  }
  return { ids, attributes: attributes.length ? attributes : undefined };
}
