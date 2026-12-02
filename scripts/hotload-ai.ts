import fs from "node:fs";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";

function loadEnvFile(filename: string) {
  const fullPath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(fullPath)) return;
  const content = fs.readFileSync(fullPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function combinations3(items: string[]): string[][] {
  const result: string[][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      for (let k = j + 1; k < items.length; k++) {
        result.push([items[i], items[j], items[k]]);
      }
    }
  }
  return result;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { db, pgClient } = await import("@/db");
  const { aiTemplatePool } = await import("@/db/schema");
  const { buildTagsKey, hotloadChaosTemplate, normalizeTags } = await import(
    "@/lib/ai"
  );
  const { MODE_CONFIG } = await import("@/lib/types");

  const variations = Math.max(1, Number(parseArg("variations", "2")));
  const rpm = Math.max(1, Number(parseArg("rpm", "15")));
  const combos = Number(parseArg("combos", "1"));
  const limit = Number(parseArg("limit", "0"));
  const dryRun = hasFlag("dry-run");
  const delayMs = Math.ceil(60_000 / rpm);

  type Target = { mode: "SECRETO" | "ONCA" | "CHOCOLATE"; tags: string[] };
  const targets: Target[] = [];

  for (const mode of ["SECRETO", "ONCA", "CHOCOLATE"] as const) {
    targets.push({ mode, tags: [] });
    for (const tag of MODE_CONFIG[mode].suggestedTags) {
      targets.push({ mode, tags: [tag] });
    }
    if (combos >= 3) {
      for (const combo of combinations3(MODE_CONFIG[mode].suggestedTags)) {
        targets.push({ mode, tags: combo });
      }
    }
  }

  let generated = 0;
  let skipped = 0;

  console.log(
    `Hot-load starting: ${targets.length} tag sets, ${variations} variations each, ${rpm} RPM (${delayMs}ms delay)${dryRun ? " [DRY RUN]" : ""}`
  );

  for (const target of targets) {
    const normalized = normalizeTags(target.tags);
    const tagsKey = buildTagsKey(normalized);

    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiTemplatePool)
      .where(
        and(
          eq(aiTemplatePool.generationType, "CHAOS_REVEAL"),
          eq(aiTemplatePool.mode, target.mode),
          eq(aiTemplatePool.tagsKey, tagsKey)
        )
      );

    const existingCount = row?.count ?? 0;
    const needed = Math.max(0, variations - existingCount);

    if (needed === 0) {
      skipped += 1;
      continue;
    }

    for (let i = 0; i < needed; i++) {
      if (limit > 0 && generated >= limit) {
        console.log(`Reached --limit=${limit}. Stopping.`);
        await pgClient.end();
        return;
      }

      if (dryRun) {
        console.log(
          `[DRY RUN] Would generate ${target.mode} (${tagsKey}) [${existingCount + i + 1}/${variations}]`
        );
        generated += 1;
        continue;
      }

      const res = await hotloadChaosTemplate({
        mode: target.mode,
        tags: normalized,
      });
      generated += 1;
      console.log(
        `[${generated}] Generated ${target.mode} (${res.tagsKey}) via ${res.model} -> ${res.templateId}`
      );

      await sleep(delayMs);
    }
  }

  console.log(
    `Hot-load finished. Generated: ${generated}, Skipped (already cached): ${skipped}`
  );
  await pgClient.end();
}

main().catch((err) => {
  console.error("Hot-load failed:", err);
  process.exit(1);
});
