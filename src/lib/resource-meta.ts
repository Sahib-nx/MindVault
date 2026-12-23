import {
  BookOpen,
  Brain,
  Briefcase,
  Code,
  FileText,
  Globe,
  GraduationCap,
  Lightbulb,
  MessageCircle,
  Palette,
  Play,
  Sparkles,
  Video,
  type LucideIcon,
} from "lucide-react";

import type {
  CollectionColorKey,
  CollectionIconKey,
  Platform,
  ResourceStatus,
  ResourceType,
} from "@/types";

export const platformMeta: Record<
  Platform,
  { label: string; icon: LucideIcon; className: string }
> = {
  youtube: {
    label: "YouTube",
    icon: Play,
    className: "bg-red-500/12 text-red-600 ring-red-500/25 dark:text-red-300",
  },
  instagram: {
    label: "Instagram",
    icon: Video,
    className: "bg-pink-500/12 text-pink-600 ring-pink-500/25 dark:text-pink-300",
  },
  website: {
    label: "Website",
    icon: Globe,
    className: "bg-sky-500/12 text-sky-600 ring-sky-500/25 dark:text-sky-300",
  },
  whatsapp: {
    label: "WhatsApp",
    icon: MessageCircle,
    className: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
  },
  document: {
    label: "Document",
    icon: FileText,
    className: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300",
  },
  book: {
    label: "Book",
    icon: BookOpen,
    className: "bg-orange-500/12 text-orange-700 ring-orange-500/25 dark:text-orange-300",
  },
};

export const resourceTypeMeta: Record<ResourceType, { label: string; icon: LucideIcon }> = {
  video: { label: "Video", icon: Play },
  reel: { label: "Reel", icon: Video },
  article: { label: "Article", icon: FileText },
  pdf: { label: "PDF", icon: FileText },
  book: { label: "Book", icon: BookOpen },
  course: { label: "Course", icon: GraduationCap },
};

export const resourceTypes: ResourceType[] = ["video", "reel", "article", "pdf", "book", "course"];

export const resourceStatusMeta: Record<
  ResourceStatus,
  { label: string; badgeVariant: "secondary" | "default" | "success" | "outline" }
> = {
  unread: { label: "Unread", badgeVariant: "secondary" },
  learning: { label: "In progress", badgeVariant: "default" },
  completed: { label: "Completed", badgeVariant: "success" },
  archived: { label: "Archived", badgeVariant: "outline" },
};

/** Default platform for a resource type when the user saves a new item. */
export const defaultPlatformByType: Record<ResourceType, Platform> = {
  video: "youtube",
  reel: "instagram",
  article: "website",
  pdf: "document",
  book: "book",
  course: "website",
};

export const collectionIconMap: Record<CollectionIconKey, LucideIcon> = {
  code: Code,
  sparkles: Sparkles,
  lightbulb: Lightbulb,
  palette: Palette,
  book: BookOpen,
  briefcase: Briefcase,
  video: Video,
  brain: Brain,
};

export const collectionIconKeys = Object.keys(collectionIconMap) as CollectionIconKey[];

export interface CollectionColorStyle {
  label: string;
  /** Icon tile background + text. */
  tile: string;
  /** Small dot or ring accent. */
  dot: string;
  /** Subtle card accent for the collection cover. */
  soft: string;
}

export const collectionColorMap: Record<CollectionColorKey, CollectionColorStyle> = {
  indigo: {
    label: "Indigo",
    tile: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300",
    dot: "bg-indigo-500",
    soft: "from-indigo-500/15",
  },
  violet: {
    label: "Violet",
    tile: "bg-violet-500/15 text-violet-600 dark:text-violet-300",
    dot: "bg-violet-500",
    soft: "from-violet-500/15",
  },
  emerald: {
    label: "Emerald",
    tile: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    dot: "bg-emerald-500",
    soft: "from-emerald-500/15",
  },
  amber: {
    label: "Amber",
    tile: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    dot: "bg-amber-500",
    soft: "from-amber-500/15",
  },
  rose: {
    label: "Rose",
    tile: "bg-rose-500/15 text-rose-600 dark:text-rose-300",
    dot: "bg-rose-500",
    soft: "from-rose-500/15",
  },
  sky: {
    label: "Sky",
    tile: "bg-sky-500/15 text-sky-600 dark:text-sky-300",
    dot: "bg-sky-500",
    soft: "from-sky-500/15",
  },
};

export const collectionColorKeys = Object.keys(collectionColorMap) as CollectionColorKey[];
