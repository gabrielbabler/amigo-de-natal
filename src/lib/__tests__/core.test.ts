import { describe, expect, it } from "vitest";
import { computeDrawAssignments } from "../draw";
import {
  areNamesSimilar,
  formatBrPhone,
  formatBrPhoneInput,
  getPhoneLast4,
  hashPhone,
  normalizeBrPhone,
} from "../phone";
import {
  getPinResetExpiresAt,
  hashPin,
  isPinResetValid,
  nextPinFailureState,
  PIN_RESET_TTL_MS,
  verifyPin,
} from "../pin";
import {
  buildAmazonSearchUrl,
  buildMercadoLivreSearchUrl,
  getMercadoLivreCuratedListUrl,
} from "../affiliates";
import { buildTagsKey, normalizeTags, renderChaosPayload } from "../ai";
import { formatBrlFromCents } from "../types";

describe("computeDrawAssignments", () => {
  it("throws when fewer than 3 participants", () => {
    expect(() => computeDrawAssignments(["a", "b"], [])).toThrow();
  });

  it("produces a valid derangement with no self-draws and no reciprocal pairs for 4+ participants", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
    const result = computeDrawAssignments(ids, []);
    expect(result).toHaveLength(6);

    const map = new Map(result.map((r) => [r.giverId, r.receiverId]));
    expect(new Set(result.map((r) => r.receiverId)).size).toBe(6);

    for (const [giver, receiver] of map.entries()) {
      expect(giver).not.toBe(receiver);
      expect(map.get(receiver)).not.toBe(giver);
    }
  });

  it("respects exclusion rules", () => {
    const ids = ["a", "b", "c", "d"];
    const exclusions = [
      { giverId: "a", excludedReceiverId: "b" },
      { giverId: "b", excludedReceiverId: "a" },
    ];
    for (let i = 0; i < 20; i++) {
      const result = computeDrawAssignments(ids, exclusions);
      const map = new Map(result.map((r) => [r.giverId, r.receiverId]));
      expect(map.get("a")).not.toBe("b");
      expect(map.get("b")).not.toBe("a");
    }
  });
});

describe("phone & fuzzy name utilities", () => {
  it("normalizes Brazilian WhatsApp numbers and rejects invalid ones", () => {
    expect(normalizeBrPhone("(11) 98765-4321")).toBe("5511987654321");
    expect(normalizeBrPhone("+55 21 98888-7777")).toBe("5521988887777");
    expect(normalizeBrPhone("1234")).toBeNull();
    expect(normalizeBrPhone("(11) 99999-9999")).toBeNull(); // repeated digits
    expect(normalizeBrPhone("(11) 88765-43210")).toBeNull(); // 11-digit without leading 9
    expect(normalizeBrPhone("(20) 98765-4321")).toBeNull(); // invalid DDD
  });

  it("formats phone input progressively", () => {
    expect(formatBrPhoneInput("11987654321")).toBe("(11) 98765-4321");
  });

  it("formats normalized phone numbers", () => {
    expect(formatBrPhone("5511999998888")).toBe("(11) 99999-8888");
  });

  it("hashes phone numbers deterministically without storing plaintext", () => {
    const h1 = hashPhone("5511987654321");
    const h2 = hashPhone("5511987654321");
    const h3 = hashPhone("5511987654322");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toContain("987654321");
    expect(getPhoneLast4("5511987654321")).toBe("4321");
  });

  it("detects similar names ignoring accents and case", () => {
    expect(areNamesSimilar("João Silva", "joao silva")).toBe(true);
    expect(areNamesSimilar("Maria Clara", "Maria Clra")).toBe(true);
    expect(areNamesSimilar("Lucas", "Fernanda")).toBe(false);
    expect(areNamesSimilar("BOB", "Baby")).toBe(false);
    expect(areNamesSimilar("João", "José")).toBe(false);
    expect(areNamesSimilar("Ana", "Anna")).toBe(true);
  });
});

describe("PIN hashing & rate limit", () => {
  it("hashes and verifies 4-digit PINs securely", async () => {
    const hash = await hashPin("1984");
    expect(hash).not.toContain("1984");
    expect(await verifyPin("1984", hash)).toBe(true);
    expect(await verifyPin("0000", hash)).toBe(false);
  });

  it("locks after 5 failed attempts", () => {
    const s4 = nextPinFailureState(3);
    expect(s4.pinAttempts).toBe(4);
    expect(s4.pinLockedUntil).toBeNull();

    const s5 = nextPinFailureState(4);
    expect(s5.pinAttempts).toBe(0);
    expect(s5.pinLockedUntil).toBeInstanceOf(Date);
  });

  it("validates 24h PIN reset tokens and rejects expired or mismatched tokens", () => {
    const now = 1_700_000_000_000;
    const expiresAt = getPinResetExpiresAt(now);
    expect(expiresAt.getTime() - now).toBe(PIN_RESET_TTL_MS);

    expect(isPinResetValid("abc123", "abc123", expiresAt, now + 1000)).toBe(
      true
    );
    expect(isPinResetValid("abc123", "wrong1", expiresAt, now + 1000)).toBe(
      false
    );
    expect(
      isPinResetValid("abc123", "abc123", expiresAt, now + PIN_RESET_TTL_MS + 1)
    ).toBe(false);
    expect(isPinResetValid(null, "abc123", expiresAt, now + 1000)).toBe(false);
  });
});

describe("affiliate URL builders", () => {
  it("builds Amazon and Mercado Livre search URLs", () => {
    const amz = buildAmazonSearchUrl("cafeteira italiana");
    expect(amz).toContain("amazon.com.br/s");
    expect(amz).toContain("tag=");

    const meli = buildMercadoLivreSearchUrl("cafeteira italiana");
    expect(meli).toContain("mercadolivre.com.br/cafeteira-italiana");

    const curatedMeli = getMercadoLivreCuratedListUrl();
    expect(curatedMeli).toBe("https://meli.la/2w2qv7T");
  });
});

describe("AI tag normalization, placeholder rendering, and flexible budget", () => {
  it("normalizes, deduplicates, and sorts tags consistently", () => {
    const normalized = normalizeTags(["  Tecnologia ", "livros", "Livros", "Papelaria"]);
    expect(normalized).toEqual(["livros", "papelaria", "tecnologia"]);
    expect(buildTagsKey(normalized)).toBe("livros | papelaria | tecnologia");
    expect(buildTagsKey([])).toBe("__empty__");
  });

  it("replaces {{NOME}} placeholder across chaos payload fields", () => {
    const rendered = renderChaosPayload(
      {
        roast: "{{NOME}} nunca acorda cedo.",
        clues: ["{{NOME}} ama café", "Sempre chega atrasado"],
        forfeit: "Elogie {{nome}} em voz alta.",
      },
      "Mariana"
    );
    expect(rendered.roast).toBe("Mariana nunca acorda cedo.");
    expect(rendered.clues[0]).toBe("Mariana ama café");
    expect(rendered.forfeit).toBe("Elogie Mariana em voz alta.");
  });

  it("formats zero budget as Valor livre and omits price filter in affiliate links", () => {
    expect(formatBrlFromCents(0)).toBe("Valor livre");
    expect(formatBrlFromCents(8000)).toContain("80,00");
    expect(buildAmazonSearchUrl("café especial", 0)).not.toContain("high-price");
    expect(buildMercadoLivreSearchUrl("café especial", 0)).not.toContain("_PriceRange_");
  });
});
