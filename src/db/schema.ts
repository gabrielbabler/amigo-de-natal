import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

export const groupModeEnum = pgEnum("group_mode", [
  "SECRETO",
  "ONCA",
  "CHOCOLATE",
]);

export const paymentProductEnum = pgEnum("payment_product", [
  "CHAOS_MODE",
  "VIP_CONSULTANT",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "PENDING",
  "PAID",
  "EXPIRED",
  "FAILED",
]);

export const aiGenerationTypeEnum = pgEnum("ai_generation_type", [
  "CHAOS_REVEAL",
  "VIP_GIFTS",
]);

export const groups = pgTable(
  "groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    mode: groupModeEnum("mode").notNull(),
    budgetCents: integer("budget_cents").notNull(),
    revealDate: text("reveal_date").notNull(),
    adminToken: text("admin_token").notNull(),
    chaosUnlocked: boolean("chaos_unlocked").default(false).notNull(),
    drawCompletedAt: timestamp("draw_completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("groups_slug_uidx").on(t.slug)]
);

export const participants = pgTable(
  "participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    phoneHmac: text("phone_hmac").notNull(),
    phoneLast4: text("phone_last4").notNull(),
    pinHash: text("pin_hash"),
    pinAttempts: integer("pin_attempts").default(0).notNull(),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    pinResetToken: text("pin_reset_token"),
    pinResetExpiresAt: timestamp("pin_reset_expires_at", { withTimezone: true }),
    participantToken: text("participant_token").notNull(),
    tags: jsonb("tags").$type<string[]>().default([]).notNull(),
    isOrganizer: boolean("is_organizer").default(false).notNull(),
    isParticipating: boolean("is_participating").default(true).notNull(),
    vipUnlocked: boolean("vip_unlocked").default(true).notNull(),
    revealedAt: timestamp("revealed_at", { withTimezone: true }),
    pushSubscription: jsonb("push_subscription").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("participants_group_phone_uidx").on(t.groupId, t.phoneHmac),
    uniqueIndex("participants_token_uidx").on(t.participantToken),
    index("participants_phone_idx").on(t.phoneHmac),
    index("participants_group_idx").on(t.groupId),
  ]
);

export const exclusions = pgTable(
  "exclusions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    giverId: uuid("giver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    excludedReceiverId: uuid("excluded_receiver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("exclusions_pair_uidx").on(
      t.groupId,
      t.giverId,
      t.excludedReceiverId
    ),
    index("exclusions_group_idx").on(t.groupId),
  ]
);

export const assignments = pgTable(
  "assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    giverId: uuid("giver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    receiverId: uuid("receiver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("assignments_giver_uidx").on(t.groupId, t.giverId),
    uniqueIndex("assignments_receiver_uidx").on(t.groupId, t.receiverId),
    index("assignments_group_idx").on(t.groupId),
  ]
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id").references(() => participants.id, {
      onDelete: "set null",
    }),
    productType: paymentProductEnum("product_type").notNull(),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: paymentStatusEnum("status").default("PENDING").notNull(),
    pixCode: text("pix_code").notNull(),
    pixQrBase64: text("pix_qr_base64"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("payments_external_id_idx").on(t.externalId),
    index("payments_lookup_idx").on(
      t.groupId,
      t.participantId,
      t.productType,
      t.status
    ),
  ]
);

export const tagEmbeddings = pgTable("tag_embeddings", {
  tagsKey: text("tags_key").primaryKey(),
  embedding: vector("embedding", { dimensions: 768 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const aiTemplatePool = pgTable(
  "ai_template_pool",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generationType: aiGenerationTypeEnum("generation_type").notNull(),
    mode: groupModeEnum("mode").notNull(),
    tagsKey: text("tags_key").notNull(),
    normalizedTags: text("normalized_tags").array().notNull(),
    embedding: vector("embedding", { dimensions: 768 }).notNull(),
    model: text("model").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ai_template_pool_lookup_idx").on(
      t.generationType,
      t.mode,
      t.tagsKey
    ),
    index("ai_template_pool_embedding_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops")
    ),
  ]
);

export const aiGenerations = pgTable(
  "ai_generations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    giverId: uuid("giver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    receiverId: uuid("receiver_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    templateId: uuid("template_id").references(() => aiTemplatePool.id, {
      onDelete: "set null",
    }),
    generationType: aiGenerationTypeEnum("generation_type").notNull(),
    model: text("model").notNull(),
    source: text("source").default("gemini_live").notNull(),
    similarityScore: real("similarity_score"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("ai_generations_cache_uidx").on(
      t.groupId,
      t.giverId,
      t.receiverId,
      t.generationType
    ),
    index("ai_generations_group_template_idx").on(t.groupId, t.templateId),
  ]
);

export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventType: text("event_type").notNull(), // PAGE_VIEW | AFFILIATE_CLICK | STORY_CARD_SHARE
    path: text("path"),
    provider: text("provider"), // amazon | mercadolivre
    groupId: uuid("group_id").references(() => groups.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("analytics_events_type_created_idx").on(t.eventType, t.createdAt),
  ]
);

export type GroupRow = typeof groups.$inferSelect;
export type ParticipantRow = typeof participants.$inferSelect;
export type ExclusionRow = typeof exclusions.$inferSelect;
export type AssignmentRow = typeof assignments.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type AiGenerationRow = typeof aiGenerations.$inferSelect;
