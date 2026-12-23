import type { Platform, ResourceType } from "@/types";

/**
 * Deterministic, network-free thumbnail fallbacks.
 *
 * Level 2: topic-based local artwork derived from the resource's own title,
 * tags, type and platform (for example a code, design or learning motif).
 * Level 3: the polished resource-type placeholder when no topic matches.
 *
 * The result depends only on stored resource metadata, so the same resource
 * always gets the same artwork and nothing is fetched or generated at runtime.
 */

export const FALLBACK_TOPICS = [
  "code",
  "ai",
  "science",
  "islamic",
  "design",
  "business",
  "learning",
  "wellness",
  "reading",
  "video",
] as const;
export type FallbackTopic = (typeof FALLBACK_TOPICS)[number];

export type FallbackIconKey = FallbackTopic | "type";

export interface ThumbnailFallbackInfo {
  /** "topic" is level 2; "type" is level 3. */
  source: "topic" | "type";
  topic: FallbackTopic | null;
  label: string;
  icon: FallbackIconKey;
  /** Stable 0-3 choice used to vary pattern/palette without randomness. */
  variant: 0 | 1 | 2 | 3;
}

interface TopicRule {
  topic: FallbackTopic;
  label: string;
  pattern: RegExp;
}

const TOPIC_RULES: readonly TopicRule[] = [
  {
    topic: "code",
    label: "Code",
    pattern:
      /\b(code|coding|programming|developer|dev|react|next\.?js|javascript|typescript|python|css|html|api|github|sql|software|frontend|backend|webdev|algorithm)\b/i,
  },
  {
    topic: "ai",
    label: "AI & Data",
    pattern:
      /\b(ai|a\.i\.|ml|llm|machine learning|deep learning|neural|prompt|prompting|rag|embedding|embeddings|data science|analytics|model)\b/i,
  },
  {
    topic: "science",
    label: "Math & Science",
    pattern:
      /\b(math|mathematics|calculus|algebra|geometry|statistics|probability|physics|chemistry|biology|science|scientific|theorem|equation|quantum|astronomy)\b/i,
  },
  {
    topic: "islamic",
    label: "Islamic Studies",
    pattern:
      /\b(islam|islamic|quran|qur'an|hadith|sunnah|fiqh|tafsir|seerah|salah|prayer|ramadan|dua|arabic|masjid|mosque|deen|scholars?)\b/i,
  },
  {
    topic: "design",
    label: "Design",
    pattern:
      /\b(design|ui|ux|figma|art|artist|illustration|typography|color|branding|creative|photoshop)\b/i,
  },
  {
    topic: "business",
    label: "Business",
    pattern:
      /\b(business|startup|finance|financial|marketing|product|strategy|sales|growth|entrepreneur|leadership|career)\b/i,
  },
  {
    topic: "learning",
    label: "Learning",
    pattern:
      /\b(course|tutorial|learn|learning|study|guide|lesson|lecture|class|training|bootcamp|how to|beginner|roadmap)\b/i,
  },
  {
    topic: "wellness",
    label: "Wellness",
    pattern:
      /\b(habit|habits|health|mindful|mindfulness|focus|productivity|wellness|fitness|sleep|meditation|journal|routine)\b/i,
  },
  {
    topic: "reading",
    label: "Reading",
    pattern:
      /\b(book|books|reading|essay|notes|paper|research|article|newsletter|literature|summary|chapter)\b/i,
  },
  {
    topic: "video",
    label: "Video",
    pattern: /\b(video|watch|youtube|talk|stream|documentary|podcast|interview|shorts|reel)\b/i,
  },
];

const TYPE_LABELS: Record<ResourceType, string> = {
  video: "Video",
  reel: "Reel",
  article: "Article",
  pdf: "PDF",
  book: "Book",
  course: "Course",
};

function hashString(value: string): number {
  // FNV-1a, 32-bit. Deterministic across server and browser.
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export interface ThumbnailFallbackInput {
  type: ResourceType;
  platform?: Platform | null;
  title?: string | null;
  tags?: readonly string[] | null;
  /** Optional stable seed; title/type are used when omitted. */
  seed?: string | null;
}

export function deriveThumbnailFallback(input: ThumbnailFallbackInput): ThumbnailFallbackInfo {
  const title = (input.title ?? "").trim();
  const tags = (input.tags ?? []).join(" ");
  const searchable = `${title} ${tags}`.trim();

  let matched: TopicRule | null = null;
  if (searchable) {
    for (const rule of TOPIC_RULES) {
      if (rule.pattern.test(searchable)) {
        matched = rule;
        break;
      }
    }
  }

  const seed =
    (input.seed ?? "").trim() ||
    `${input.type}|${input.platform ?? ""}|${title}|${tags}`.toLowerCase();
  const variant = (hashString(seed) % 4) as 0 | 1 | 2 | 3;

  if (matched) {
    return {
      source: "topic",
      topic: matched.topic,
      label: matched.label,
      icon: matched.topic,
      variant,
    };
  }

  return {
    source: "type",
    topic: null,
    label: TYPE_LABELS[input.type] ?? "Resource",
    icon: "type",
    variant,
  };
}
