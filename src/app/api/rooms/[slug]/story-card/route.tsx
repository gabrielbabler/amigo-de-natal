import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { groups } from "@/db/schema";
import { MODE_CONFIG, type GroupMode } from "@/lib/types";

const FONTS_DIR = path.join(process.cwd(), "public", "fonts");
const jakarta500 = fs.readFileSync(path.join(FONTS_DIR, "jakarta-500.woff"));
const jakarta700 = fs.readFileSync(path.join(FONTS_DIR, "jakarta-700.woff"));
const jakarta800 = fs.readFileSync(path.join(FONTS_DIR, "jakarta-800.woff"));

const STORY_FONTS = [
  { name: "Jakarta", data: jakarta500, weight: 500 as const, style: "normal" as const },
  { name: "Jakarta", data: jakarta700, weight: 700 as const, style: "normal" as const },
  { name: "Jakarta", data: jakarta800, weight: 800 as const, style: "normal" as const },
];

interface ModeTheme {
  bgGradient: string;
  backCardColor: string;
  bottomBlobColor: string;
  pillTextColor: string;
  groupBg: string;
  groupBorder: string;
  groupText: string;
  iconGradient: string;
  iconShadow: string;
  subtitle: string;
  footerSubColor: string;
}

const MODE_THEMES: Record<GroupMode, ModeTheme> = {
  SECRETO: {
    bgGradient: "linear-gradient(155deg, #DC2626 0%, #991B1B 55%, #450A0A 100%)",
    backCardColor: "#15803D",
    bottomBlobColor: "rgba(21, 128, 61, 0.25)",
    pillTextColor: "#991B1B",
    groupBg: "#FEF2F2",
    groupBorder: "#FECACA",
    groupText: "#B91C1C",
    iconGradient: "linear-gradient(135deg, #16A34A 0%, #15803D 100%)",
    iconShadow: "0 16px 32px rgba(21, 128, 61, 0.3)",
    subtitle: "Palpites? Vai sair presentão ou surpresa?",
    footerSubColor: "#FECACA",
  },
  ONCA: {
    bgGradient: "linear-gradient(155deg, #EA580C 0%, #9A3412 55%, #431407 100%)",
    backCardColor: "#FACC15",
    bottomBlobColor: "rgba(250, 204, 21, 0.18)",
    pillTextColor: "#9A3412",
    groupBg: "#FFF7ED",
    groupBorder: "#FED7AA",
    groupText: "#C2410C",
    iconGradient: "linear-gradient(135deg, #F59E0B 0%, #D97706 100%)",
    iconShadow: "0 16px 32px rgba(217, 119, 6, 0.35)",
    subtitle: "Prepare o bolso e o senso de humor!",
    footerSubColor: "#FED7AA",
  },
  CHOCOLATE: {
    bgGradient: "linear-gradient(155deg, #78350F 0%, #451A03 55%, #270E02 100%)",
    backCardColor: "#DB2777",
    bottomBlobColor: "rgba(219, 39, 119, 0.22)",
    pillTextColor: "#78350F",
    groupBg: "#FDF2F8",
    groupBorder: "#FBCFE8",
    groupText: "#9D174D",
    iconGradient: "linear-gradient(135deg, #EC4899 0%, #BE185D 100%)",
    iconShadow: "0 16px 32px rgba(190, 24, 93, 0.32)",
    subtitle: "Vai ser doce, trufado ou cheio de surpresa?",
    footerSubColor: "#FDE68A",
  },
};

function GiftSvg({ color = "#FFFFFF", size = 84 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <rect x="10" y="26" width="44" height="30" rx="6" stroke={color} strokeWidth="3.5" />
      <rect x="7" y="18" width="50" height="10" rx="4" stroke={color} strokeWidth="3.5" />
      <line x1="32" y1="18" x2="32" y2="56" stroke={color} strokeWidth="3.5" />
      <path
        d="M32 18C32 18 28 8 20 8C15.5 8 13 11 15 15C16.8 18 32 18 32 18Z"
        stroke={color}
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <path
        d="M32 18C32 18 36 8 44 8C48.5 8 51 11 49 15C47.2 18 32 18 32 18Z"
        stroke={color}
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LockSvg({ color = "#0F172A", size = 26 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <rect x="4" y="11" width="16" height="10" rx="3" stroke={color} strokeWidth="2.2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="16" r="1.4" fill={color} />
    </svg>
  );
}

function SparkleSvg({ color = "#FDE047", size = 40 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <path
        d="M18 2L21.4 14.6L34 18L21.4 21.4L18 34L14.6 21.4L2 18L14.6 14.6L18 2Z"
        fill={color}
      />
    </svg>
  );
}

function ModeBadgeIcon({ mode }: { mode: GroupMode }) {
  if (mode === "ONCA") {
    return (
      <svg width={32} height={32} viewBox="0 0 24 24" fill="none">
        <path
          d="M12 2C12 2 17 6.5 17 11.5C17 14.5 14.8 17 12 17C9.2 17 7 14.5 7 11.5C7 9.5 8 7.5 9.5 6C9.5 6 9.8 8.2 11 9C11 6.5 12 2 12 2Z"
          fill="#EA580C"
        />
        <path
          d="M12 19.5C15 19.5 17.5 17.2 17.5 14.2C17.5 14.2 19 15.5 19 17.5C19 20 15.9 22 12 22C8.1 22 5 20 5 17.5C5 15.5 6.5 14.2 6.5 14.2C6.5 17.2 9 19.5 12 19.5Z"
          fill="#D97706"
        />
      </svg>
    );
  }
  if (mode === "CHOCOLATE") {
    return (
      <svg width={32} height={32} viewBox="0 0 24 24" fill="none">
        <rect x="4" y="3" width="16" height="18" rx="3" fill="#78350F" />
        <line x1="12" y1="3" x2="12" y2="21" stroke="#FDE68A" strokeWidth="1.5" />
        <line x1="4" y1="9" x2="20" y2="9" stroke="#FDE68A" strokeWidth="1.5" />
        <line x1="4" y1="15" x2="20" y2="15" stroke="#FDE68A" strokeWidth="1.5" />
      </svg>
    );
  }
  return (
    <svg width={32} height={32} viewBox="0 0 48 48" fill="none">
      <path d="M24 4L36 20H29L39 34H9L19 20H12L24 4Z" fill="#15803D" />
      <rect x="21" y="34" width="6" height="9" rx="1.5" fill="#92400E" />
    </svg>
  );
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const group = await db.query.groups.findFirst({
    where: eq(groups.slug, slug),
  });

  const groupName = group?.name ?? "Amigo de Natal";
  const mode: GroupMode =
    group?.mode && group.mode in MODE_CONFIG
      ? (group.mode as GroupMode)
      : "SECRETO";
  const modeInfo = MODE_CONFIG[mode];
  const theme = MODE_THEMES[mode];
  const revealDate = group?.revealDate
    ? group.revealDate.split("-").reverse().join("/")
    : "Natal";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "130px 64px 120px 64px",
          background: theme.bgGradient,
          fontFamily: "Jakarta",
          position: "relative",
        }}
      >
        {/* Decorative Background Circles & Sparkles */}
        <div
          style={{
            position: "absolute",
            top: "-120px",
            right: "-120px",
            width: "520px",
            height: "520px",
            borderRadius: "999px",
            backgroundColor: "rgba(255, 255, 255, 0.06)",
            display: "flex",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: "-140px",
            left: "-140px",
            width: "560px",
            height: "560px",
            borderRadius: "999px",
            backgroundColor: theme.bottomBlobColor,
            display: "flex",
          }}
        />
        <div style={{ position: "absolute", top: "210px", left: "78px", display: "flex" }}>
          <SparkleSvg color="#FDE047" size={42} />
        </div>
        <div style={{ position: "absolute", bottom: "260px", right: "84px", display: "flex" }}>
          <SparkleSvg color="#FDE047" size={38} />
        </div>

        {/* Top Bold Header Pill */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "14px",
            backgroundColor: "#FFFFFF",
            borderRadius: "999px",
            padding: "14px 36px",
            boxShadow: "0 12px 30px rgba(0,0,0,0.25)",
          }}
        >
          <ModeBadgeIcon mode={mode} />
          <span
            style={{
              fontSize: "28px",
              fontWeight: 800,
              color: theme.pillTextColor,
              letterSpacing: "0.06em",
            }}
          >
            {modeInfo.title.toUpperCase()}
          </span>
        </div>

        {/* Stacked Card Effect */}
        <div
          style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            position: "relative",
          }}
        >
          {/* Back Tilted Card */}
          <div
            style={{
              position: "absolute",
              top: "18px",
              width: "96%",
              height: "100%",
              backgroundColor: theme.backCardColor,
              borderRadius: "48px",
              transform: "rotate(3deg)",
              display: "flex",
            }}
          />

          {/* Front Crisp White Sticker Card */}
          <div
            style={{
              width: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              backgroundColor: "#FFFFFF",
              borderRadius: "48px",
              padding: "64px 54px",
              gap: "36px",
              boxShadow: "0 32px 70px rgba(0,0,0,0.35)",
              transform: "rotate(-1.2deg)",
            }}
          >
            {/* Group Chip */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.groupBg,
                border: `2px solid ${theme.groupBorder}`,
                borderRadius: "20px",
                padding: "12px 28px",
                maxWidth: "100%",
              }}
            >
              <span
                style={{
                  fontSize: "30px",
                  fontWeight: 800,
                  color: theme.groupText,
                  textAlign: "center",
                }}
              >
                {groupName}
              </span>
            </div>

            {/* Gift Illustration Tile */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "156px",
                height: "156px",
                borderRadius: "40px",
                background: theme.iconGradient,
                transform: "rotate(4deg)",
                boxShadow: theme.iconShadow,
              }}
            >
              <GiftSvg color="#FFFFFF" size={84} />
            </div>

            {/* Punchy Headline */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "14px",
              }}
            >
              <span
                style={{
                  fontSize: "78px",
                  fontWeight: 800,
                  lineHeight: 1.05,
                  color: "#0F172A",
                  textAlign: "center",
                }}
              >
                EU JÁ TIREI O MEU!
              </span>
              <span
                style={{
                  fontSize: "32px",
                  fontWeight: 500,
                  lineHeight: 1.38,
                  color: "#475569",
                  textAlign: "center",
                }}
              >
                {theme.subtitle}
              </span>
            </div>

            {/* Redacted Mystery Name Bar */}
            <div
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: "#0F172A",
                borderRadius: "24px",
                padding: "24px 32px",
              }}
            >
              <span style={{ fontSize: "26px", fontWeight: 700, color: "#94A3B8" }}>
                QUEM EU TIREI:
              </span>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  backgroundColor: "#FACC15",
                  borderRadius: "14px",
                  padding: "10px 22px",
                }}
              >
                <LockSvg color="#0F172A" size={26} />
                <span style={{ fontSize: "26px", fontWeight: 800, color: "#0F172A" }}>
                  SEGREDO
                </span>
              </div>
            </div>

            {/* Reveal Date Badge */}
            <div
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: "#FEFCE8",
                border: "2.5px solid #FDE047",
                borderRadius: "24px",
                padding: "20px 32px",
              }}
            >
              <span style={{ fontSize: "24px", fontWeight: 800, color: "#A16207" }}>
                REVELAÇÃO
              </span>
              <span style={{ fontSize: "36px", fontWeight: 800, color: "#713F12" }}>
                {revealDate}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom CTA */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
          <span style={{ fontSize: "36px", fontWeight: 800, color: "#FFFFFF" }}>
            amigodenatal.com.br
          </span>
          <span style={{ fontSize: "24px", fontWeight: 700, color: theme.footerSubColor }}>
            Sorteio gratuito sem cadastro
          </span>
        </div>
      </div>
    ),
    {
      width: 1080,
      height: 1920,
      fonts: STORY_FONTS,
      headers: {
        "Content-Disposition": `attachment; filename="amigo-de-natal-${slug}.png"`,
        "Cache-Control":
          "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      },
    }
  );
}
