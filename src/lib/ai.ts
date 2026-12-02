import { GoogleGenAI, Type } from "@google/genai";
import { and, asc, cosineDistance, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiGenerations, aiTemplatePool, tagEmbeddings } from "@/db/schema";
import {
  flushLangfuse,
  isLangfuseEnabled,
  startObservation,
} from "./langfuse";
import {
  formatBrlFromCents,
  MODE_CONFIG,
  type ChaosRevealPayload,
  type GroupMode,
  type VipGiftsPayload,
} from "./types";

const PRIMARY_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash-lite";
const FALLBACK_MODEL =
  process.env.GEMINI_FALLBACK_MODEL ?? "gemini-2.5-flash";
const EMBEDDING_MODEL =
  process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001";
const EMBEDDING_DIMENSIONS = 768;
const SIMILARITY_THRESHOLD = Number(
  process.env.AI_VECTOR_SIMILARITY_THRESHOLD ?? "0.78"
);
const MAX_CONCURRENT_GEMINI = Math.max(
  1,
  Number(process.env.GEMINI_MAX_CONCURRENCY ?? "5")
);

export const NAME_PLACEHOLDER = "{{NOME}}";

let activeGeminiCalls = 0;
const geminiWaitQueue: Array<() => void> = [];
const inFlightRequests = new Map<string, Promise<unknown>>();

async function withGeminiConcurrency<T>(fn: () => Promise<T>): Promise<T> {
  if (activeGeminiCalls >= MAX_CONCURRENT_GEMINI) {
    await new Promise<void>((resolve) => geminiWaitQueue.push(resolve));
  }
  activeGeminiCalls += 1;
  try {
    return await fn();
  } finally {
    activeGeminiCalls -= 1;
    const next = geminiWaitQueue.shift();
    if (next) next();
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("429") ||
    msg.includes("503") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("overloaded")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeTags(tags: string[]): string[] {
  const unique = new Set<string>();
  for (const tag of tags) {
    const cleaned = tag.trim().toLowerCase().replace(/\s+/g, " ");
    if (cleaned) unique.add(cleaned);
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export function buildTagsKey(normalizedTags: string[]): string {
  return normalizedTags.length > 0 ? normalizedTags.join(" | ") : "__empty__";
}

export function buildEmbeddingText(
  mode: GroupMode,
  normalizedTags: string[]
): string {
  const modeInfo = MODE_CONFIG[mode];
  const tagsPart =
    normalizedTags.length > 0 ? normalizedTags.join(", ") : "geral";
  return `Modo: ${modeInfo.title}. Interesses: ${tagsPart}`;
}

function replaceNamePlaceholder(text: string, receiverName: string): string {
  return text.replace(/\{\{\s*NOME\s*\}\}/gi, receiverName);
}

export function renderChaosPayload(
  payload: ChaosRevealPayload,
  receiverName: string
): ChaosRevealPayload {
  return {
    roast: replaceNamePlaceholder(payload.roast, receiverName),
    clues: payload.clues.map((c) => replaceNamePlaceholder(c, receiverName)),
    forfeit: replaceNamePlaceholder(payload.forfeit, receiverName),
  };
}

export function renderVipPayload(
  payload: VipGiftsPayload,
  receiverName: string
): VipGiftsPayload {
  return {
    ideas: payload.ideas,
    giftNote: replaceNamePlaceholder(payload.giftNote, receiverName),
  };
}

interface GenerateResult<T> {
  data: T;
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

async function generateWithFallback<T>(
  prompt: string,
  responseSchema: Record<string, unknown>
): Promise<GenerateResult<T>> {
  const client = getGeminiClient();
  if (!client) {
    throw new Error("NO_API_KEY");
  }

  const models = [PRIMARY_MODEL, FALLBACK_MODEL].filter(Boolean);
  let lastError: unknown;

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await withGeminiConcurrency(() =>
          client.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: responseSchema as never,
              temperature: 0.9,
            },
          })
        );
        const text = response.text;
        if (!text) throw new Error("Resposta vazia da IA");
        const usageMeta = response.usageMetadata;
        return {
          data: JSON.parse(text) as T,
          model,
          usage: usageMeta
            ? {
                inputTokens: usageMeta.promptTokenCount,
                outputTokens: usageMeta.candidatesTokenCount,
                totalTokens: usageMeta.totalTokenCount,
              }
            : undefined,
        };
      } catch (err) {
        lastError = err;
        if (attempt === 0 && isRetryableError(err)) {
          const jitter = Math.floor(Math.random() * 400);
          await sleep(600 + jitter);
          continue;
        }
        break;
      }
    }
  }

  throw lastError ?? new Error("Falha na geração com IA");
}

export async function getOrCreateTagEmbedding(
  mode: GroupMode,
  normalizedTags: string[]
): Promise<{ embedding: number[]; cacheHit: boolean } | null> {
  const tagsKey = buildTagsKey(normalizedTags);
  const cacheKey = `${mode}::${tagsKey}`;

  const existing = await db.query.tagEmbeddings.findFirst({
    where: eq(tagEmbeddings.tagsKey, cacheKey),
  });
  if (existing) {
    return { embedding: existing.embedding, cacheHit: true };
  }

  const client = getGeminiClient();
  if (!client) return null;

  const text = buildEmbeddingText(mode, normalizedTags);
  const response = await withGeminiConcurrency(() =>
    client.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: text,
      config: {
        outputDimensionality: EMBEDDING_DIMENSIONS,
      },
    })
  );

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length !== EMBEDDING_DIMENSIONS) {
    return null;
  }

  await db
    .insert(tagEmbeddings)
    .values({
      tagsKey: cacheKey,
      embedding: values,
    })
    .onConflictDoNothing();

  return { embedding: values, cacheHit: false };
}

function buildChaosPrompt(mode: GroupMode, tags: string[]): string {
  const modeInfo = MODE_CONFIG[mode];
  return `Você é um humorista brasileiro organizando um "${modeInfo.title}" (${modeInfo.subtitle}).
Gere em português brasileiro (PT-BR) natural, leve, engraçado e respeitoso (adequado para família e amigos no WhatsApp):
- Use exatamente o placeholder "${NAME_PLACEHOLDER}" no lugar do nome da pessoa sorteada (nunca invente um nome próprio).
- Características/tags do sorteado: ${tags.join(", ") || "nenhuma informada"}

Retorne JSON com:
1. "roast": uma descrição cômica e carinhosa de 2 frases sobre ${NAME_PLACEHOLDER}.
2. "clues": array com exatamente 3 pistas misteriosas para o participante ler na festa antes de revelar o nome.
3. "forfeit": uma prenda secreta divertida e inofensiva (1 frase) para o participante cumprir na entrega do presente.`;
}

const CHAOS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    roast: { type: Type.STRING },
    clues: { type: Type.ARRAY, items: { type: Type.STRING } },
    forfeit: { type: Type.STRING },
  },
  required: ["roast", "clues", "forfeit"],
};

function buildFallbackChaos(
  receiverName: string,
  mode: GroupMode,
  tags: string[]
): ChaosRevealPayload {
  const tagText = tags.length > 0 ? tags.join(", ") : "misterioso(a)";
  if (mode === "ONCA") {
    return {
      roast: `Você tirou ${receiverName}! Com fama de "${tagText}", prepare um presente que faça o grupo inteiro rir na hora da revelação.`,
      clues: [
        `Essa pessoa tem tudo a ver com: ${tags[0] ?? "boas histórias"}.`,
        `Na roda do grupo, todo mundo lembra de "${tags[1] ?? "momentos épicos"}" quando pensa nela.`,
        `Dica final: se o presente envolver ${tags[2] ?? "zoeira"}, vai ser impossível errar.`,
      ],
      forfeit:
        "Imite um áudio de WhatsApp de 10 segundos explicando por que escolheu esse presente antes de entregar!",
    };
  }
  if (mode === "CHOCOLATE") {
    return {
      roast: `Você tirou ${receiverName}! Quando o assunto é chocolate (${tagText}), essa pessoa leva a sério — capriche na escolha doce.`,
      clues: [
        `Paladar exigente no quesito: ${tags[0] ?? "chocolate de respeito"}.`,
        `Não tente enganar com bombom murcho, porque curte ${tags[1] ?? "qualidade"}.`,
        `Última pista: ${tags[2] ?? "doce na medida certa"} conquista o coração dessa pessoa.`,
      ],
      forfeit:
        "Faça um brinde dramático elogiando o chocolate antes de entregar!",
    };
  }
  return {
    roast: `Você tirou ${receiverName}! Pelas dicas (${tagText}), dá para escolher algo com a cara dessa pessoa sem errar.`,
    clues: [
      `Um dos maiores interesses dessa pessoa é ${tags[0] ?? "coisas criativas"}.`,
      `No tempo livre, adora ${tags[1] ?? "aproveitar bons momentos"}.`,
      `Pista bônus: ${tags[2] ?? "detalhes pensados com carinho"} fazem diferença.`,
    ],
    forfeit:
      "Conte uma história rápida ou um elogio sincero sobre essa pessoa antes de entregar o presente!",
  };
}

function buildFallbackVipGifts(
  receiverName: string,
  mode: GroupMode,
  budgetCents: number,
  tags: string[]
): VipGiftsPayload {
  const budgetStr = formatBrlFromCents(budgetCents);
  const tag1 = tags[0] ?? "presente criativo";
  const tag2 = tags[1] ?? "natal";

  if (mode === "CHOCOLATE") {
    return {
      ideas: [
        {
          title: `Caixa Degustação ${tag1}`,
          description: `Combina direto com quem ama ${tag1}.`,
          estimatedPriceBrl: budgetStr,
          searchQuery: `caixa chocolate ${tag1}`,
        },
        {
          title: "Kit Trufas Artesanais",
          description: "Clássico que nunca decepciona na firma ou família.",
          estimatedPriceBrl: budgetStr,
          searchQuery: "kit trufas chocolate presente",
        },
        {
          title: "Panetone Recheado Gourmet",
          description: "Clima natalino garantido dentro do orçamento.",
          estimatedPriceBrl: budgetStr,
          searchQuery: "panetone trufado presente",
        },
        {
          title: "Tabletes Importados Sortidos",
          description: "Ótimo para experimentar sabores diferentes.",
          estimatedPriceBrl: budgetStr,
          searchQuery: "chocolate importado kit presente",
        },
        {
          title: "Caneca + Chocolate Quente",
          description: "Presente doce que ainda deixa lembrança.",
          estimatedPriceBrl: budgetStr,
          searchQuery: "kit caneca chocolate quente",
        },
      ],
      giftNote: `Feliz Natal, ${receiverName}! Escolhi esse doce pensando no seu bom gosto por ${tag1}. Aproveita cada pedaço! 🍫🎄`,
    };
  }

  return {
    ideas: [
      {
        title: `Kit Temático ${tag1}`,
        description: `Feito sob medida para quem curte ${tag1}.`,
        estimatedPriceBrl: budgetStr,
        searchQuery: `kit presente ${tag1}`,
      },
      {
        title: `Acessório Criativo ${tag2}`,
        description: `Une utilidade e personalidade ligada a ${tag2}.`,
        estimatedPriceBrl: budgetStr,
        searchQuery: `presente criativo ${tag2}`,
      },
      {
        title: "Copo Térmico Personalizado",
        description: "Sucesso absoluto em qualquer Amigo Secreto.",
        estimatedPriceBrl: budgetStr,
        searchQuery: "copo termico presente",
      },
      {
        title: "Livro ou Jogo de Mesa",
        description: "Ótima pedida para render boas horas de diversão.",
        estimatedPriceBrl: budgetStr,
        searchQuery: `jogo livro ${tag1}`,
      },
      {
        title: "Vale-Experiência ou Café Especial",
        description: "Presente elegante e difícil de errar.",
        estimatedPriceBrl: budgetStr,
        searchQuery: "kit cafe especial presente",
      },
    ],
    giftNote: `Feliz Natal, ${receiverName}! Pensei muito em "${tag1}" na hora de escolher. Que seu fim de ano seja incrível! 🎁✨`,
  };
}

async function runDeduplicated<T>(
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fn().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

export async function getOrCreateChaosReveal(params: {
  groupId: string;
  giverId: string;
  receiverId: string;
  receiverName: string;
  mode: GroupMode;
  tags: string[];
}): Promise<ChaosRevealPayload> {
  const dedupeKey = `${params.groupId}:${params.giverId}:${params.receiverId}:CHAOS_REVEAL`;

  return runDeduplicated(dedupeKey, async () => {
    const rootSpan = isLangfuseEnabled()
      ? startObservation("chaos-reveal", {
          input: { mode: params.mode, tags: params.tags },
          metadata: { groupId: params.groupId, mode: params.mode },
        })
      : null;

    try {
      const existing = await db.query.aiGenerations.findFirst({
        where: and(
          eq(aiGenerations.groupId, params.groupId),
          eq(aiGenerations.giverId, params.giverId),
          eq(aiGenerations.receiverId, params.receiverId),
          eq(aiGenerations.generationType, "CHAOS_REVEAL")
        ),
      });

      if (existing) {
        rootSpan?.update({ metadata: { outcome: "user_cache" } }).end();
        return renderChaosPayload(
          existing.payload as unknown as ChaosRevealPayload,
          params.receiverName
        );
      }

      const normalized = normalizeTags(params.tags);
      const tagsKey = buildTagsKey(normalized);

      let queryEmbedding: number[] | null = null;
      const embSpan = rootSpan?.startObservation("embedding-lookup", {
        input: { tagsKey, mode: params.mode },
      });
      try {
        const embResult = await getOrCreateTagEmbedding(params.mode, normalized);
        if (embResult) {
          queryEmbedding = embResult.embedding;
          embSpan
            ?.update({
              output: {
                cacheHit: embResult.cacheHit,
                dimensions: queryEmbedding.length,
              },
            })
            .end();
        } else {
          embSpan
            ?.update({ output: { cacheHit: false, skipped: "no_embedding" } })
            .end();
        }
      } catch (err) {
        embSpan
          ?.update({
            level: "ERROR",
            output: { error: err instanceof Error ? err.message : String(err) },
          })
          .end();
      }

      if (queryEmbedding) {
        const vecSpan = rootSpan?.startObservation("pgvector-search", {
          input: { mode: params.mode, threshold: SIMILARITY_THRESHOLD },
        });

        const distanceExpr = cosineDistance(
          aiTemplatePool.embedding,
          queryEmbedding
        );
        const usedSubquery = db
          .select({ templateId: aiGenerations.templateId })
          .from(aiGenerations)
          .where(
            and(
              eq(aiGenerations.groupId, params.groupId),
              isNotNull(aiGenerations.templateId)
            )
          );

        const [match] = await db
          .select({
            id: aiTemplatePool.id,
            model: aiTemplatePool.model,
            payload: aiTemplatePool.payload,
            tagsKey: aiTemplatePool.tagsKey,
            similarity: sql<number>`1 - (${distanceExpr})`,
          })
          .from(aiTemplatePool)
          .where(
            and(
              eq(aiTemplatePool.generationType, "CHAOS_REVEAL"),
              eq(aiTemplatePool.mode, params.mode),
              notInArray(aiTemplatePool.id, usedSubquery)
            )
          )
          .orderBy(asc(distanceExpr))
          .limit(1);

        const topSimilarity = match ? Number(match.similarity) : 0;
        const poolHit = Boolean(match && topSimilarity >= SIMILARITY_THRESHOLD);

        vecSpan
          ?.update({
            output: {
              poolHit,
              topSimilarity,
              matchedTemplateId: match?.id ?? null,
              matchedTagsKey: match?.tagsKey ?? null,
            },
          })
          .end();

        if (match && poolHit) {
          await db
            .insert(aiGenerations)
            .values({
              groupId: params.groupId,
              giverId: params.giverId,
              receiverId: params.receiverId,
              templateId: match.id,
              generationType: "CHAOS_REVEAL",
              model: match.model,
              source: "pool_vector",
              similarityScore: topSimilarity,
              payload: match.payload,
            })
            .onConflictDoNothing();

          rootSpan
            ?.update({
              metadata: {
                outcome: "pool_vector_hit",
                similarity: topSimilarity,
              },
            })
            .end();

          return renderChaosPayload(
            match.payload as unknown as ChaosRevealPayload,
            params.receiverName
          );
        }
      }

      const prompt = buildChaosPrompt(params.mode, params.tags);
      const genSpan = rootSpan?.startObservation(
        "gemini-generate",
        { input: prompt, model: PRIMARY_MODEL },
        { asType: "generation" }
      );

      try {
        const result = await generateWithFallback<ChaosRevealPayload>(
          prompt,
          CHAOS_SCHEMA
        );
        const templatePayload = result.data;

        genSpan
          ?.update({
            model: result.model,
            output: templatePayload,
            usageDetails: result.usage
              ? {
                  input: result.usage.inputTokens ?? 0,
                  output: result.usage.outputTokens ?? 0,
                  total: result.usage.totalTokens ?? 0,
                }
              : undefined,
          })
          .end();

        let savedTemplateId: string | null = null;
        if (queryEmbedding) {
          const [insertedPool] = await db
            .insert(aiTemplatePool)
            .values({
              generationType: "CHAOS_REVEAL",
              mode: params.mode,
              tagsKey,
              normalizedTags: normalized,
              embedding: queryEmbedding,
              model: result.model,
              payload: templatePayload as unknown as Record<string, unknown>,
            })
            .returning({ id: aiTemplatePool.id });
          savedTemplateId = insertedPool?.id ?? null;
        }

        await db
          .insert(aiGenerations)
          .values({
            groupId: params.groupId,
            giverId: params.giverId,
            receiverId: params.receiverId,
            templateId: savedTemplateId,
            generationType: "CHAOS_REVEAL",
            model: result.model,
            source: "gemini_live",
            payload: templatePayload as unknown as Record<string, unknown>,
          })
          .onConflictDoNothing();

        rootSpan?.update({ metadata: { outcome: "gemini_live" } }).end();

        return renderChaosPayload(templatePayload, params.receiverName);
      } catch (err) {
        genSpan
          ?.update({
            level: "ERROR",
            statusMessage: err instanceof Error ? err.message : String(err),
          })
          .end();
        rootSpan
          ?.update({
            level: "ERROR",
            metadata: {
              outcome: "fallback_local",
              error: err instanceof Error ? err.message : String(err),
            },
          })
          .end();
        // Never persist fallback-local so temporary rate limits self-heal on retry.
        return buildFallbackChaos(params.receiverName, params.mode, params.tags);
      }
    } finally {
      void flushLangfuse();
    }
  });
}

export async function hotloadChaosTemplate(params: {
  mode: GroupMode;
  tags: string[];
}): Promise<{ templateId: string; model: string; tagsKey: string }> {
  const normalized = normalizeTags(params.tags);
  const tagsKey = buildTagsKey(normalized);

  const embResult = await getOrCreateTagEmbedding(params.mode, normalized);
  if (!embResult) {
    throw new Error("Não foi possível gerar embedding (verifique GEMINI_API_KEY).");
  }

  const prompt = buildChaosPrompt(params.mode, normalized);
  const rootSpan = isLangfuseEnabled()
    ? startObservation("chaos-reveal-hotload", {
        input: { mode: params.mode, tagsKey },
        metadata: { mode: params.mode, tagsKey, outcome: "hotload" },
      })
    : null;

  const genSpan = rootSpan?.startObservation(
    "gemini-generate-hotload",
    { input: prompt, model: PRIMARY_MODEL },
    { asType: "generation" }
  );

  const result = await generateWithFallback<ChaosRevealPayload>(
    prompt,
    CHAOS_SCHEMA
  );

  genSpan
    ?.update({
      model: result.model,
      output: result.data,
      usageDetails: result.usage
        ? {
            input: result.usage.inputTokens ?? 0,
            output: result.usage.outputTokens ?? 0,
            total: result.usage.totalTokens ?? 0,
          }
        : undefined,
    })
    .end();
  rootSpan?.end();

  const [inserted] = await db
    .insert(aiTemplatePool)
    .values({
      generationType: "CHAOS_REVEAL",
      mode: params.mode,
      tagsKey,
      normalizedTags: normalized,
      embedding: embResult.embedding,
      model: result.model,
      payload: result.data as unknown as Record<string, unknown>,
    })
    .returning({ id: aiTemplatePool.id });

  await flushLangfuse();

  return {
    templateId: inserted.id,
    model: result.model,
    tagsKey,
  };
}

export async function getOrCreateVipGifts(params: {
  groupId: string;
  giverId: string;
  receiverId: string;
  receiverName: string;
  mode: GroupMode;
  budgetCents: number;
  tags: string[];
}): Promise<VipGiftsPayload> {
  const existing = await db.query.aiGenerations.findFirst({
    where: and(
      eq(aiGenerations.groupId, params.groupId),
      eq(aiGenerations.giverId, params.giverId),
      eq(aiGenerations.receiverId, params.receiverId),
      eq(aiGenerations.generationType, "VIP_GIFTS")
    ),
  });

  if (existing) {
    return renderVipPayload(
      existing.payload as unknown as VipGiftsPayload,
      params.receiverName
    );
  }

  const modeInfo = MODE_CONFIG[params.mode];
  const budgetFormatted = formatBrlFromCents(params.budgetCents);

  const prompt = `Você é um Consultor de Presentes brasileiro para "${modeInfo.title}" (${modeInfo.subtitle}).
Orçamento máximo sugerido: ${budgetFormatted}.
Pessoa sorteada: ${NAME_PLACEHOLDER} (use exatamente "${NAME_PLACEHOLDER}" no bilhete).
Tags/gostos da pessoa: ${params.tags.join(", ") || "geral"}.

Gere em português brasileiro (PT-BR):
1. "ideas": exatamente 5 ideias criativas e compráveis no Brasil (Amazon BR / Mercado Livre) que caibam dentro de ${budgetFormatted}, adaptadas ao modo "${modeInfo.title}".
   Cada ideia deve ter:
   - "title": nome curto do presente
   - "description": por que combina com a pessoa (1 frase)
   - "estimatedPriceBrl": faixa de preço em R$ dentro de ${budgetFormatted}
   - "searchQuery": termo de busca limpo em PT-BR (3 a 5 palavras, sem pontuação) para buscar na Amazon/Mercado Livre.
2. "giftNote": um bilhete engraçado usando "${NAME_PLACEHOLDER}" e pronto para imprimir/copiar no cartão do presente (2 a 3 frases).`;

  try {
    const result = await generateWithFallback<VipGiftsPayload>(prompt, {
      type: Type.OBJECT,
      properties: {
        ideas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              estimatedPriceBrl: { type: Type.STRING },
              searchQuery: { type: Type.STRING },
            },
            required: [
              "title",
              "description",
              "estimatedPriceBrl",
              "searchQuery",
            ],
          },
        },
        giftNote: { type: Type.STRING },
      },
      required: ["ideas", "giftNote"],
    });

    await db
      .insert(aiGenerations)
      .values({
        groupId: params.groupId,
        giverId: params.giverId,
        receiverId: params.receiverId,
        generationType: "VIP_GIFTS",
        model: result.model,
        source: "gemini_live",
        payload: result.data as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing();

    return renderVipPayload(result.data, params.receiverName);
  } catch {
    return buildFallbackVipGifts(
      params.receiverName,
      params.mode,
      params.budgetCents,
      params.tags
    );
  }
}
