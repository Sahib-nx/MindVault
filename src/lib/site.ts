/**
 * Central product and navigation configuration.
 * Every label, route and phase gate lives here so pages stay consistent.
 */

export const siteConfig = {
  name: "MindVault",
  tagline: "Save anything once. Find it whenever you need it.",
  description:
    "MindVault is a personal knowledge library. Save useful things from anywhere on the internet and find them whenever you need them.",
  version: "0.11.0",
  phase: "Phase 11 - Intelligent rediscovery and personalized recommendations",
} as const;

export type NavSection = "library" | "knowledge" | "assistant" | "organize" | "system";

export const navSectionLabels: Record<NavSection, string> = {
  library: "Library",
  knowledge: "Knowledge",
  assistant: "Assistant",
  organize: "Organize",
  system: "System",
};

export interface NavItem {
  label: string;
  /** Shorter label used in the mobile bottom bar. */
  mobileLabel?: string;
  href: string;
  icon: string;
  section: NavSection;
  description: string;
  /** Shown in the compact mobile bottom bar. */
  mobilePrimary?: boolean;
}

export const navItems: NavItem[] = [
  {
    label: "Overview",
    mobileLabel: "Home",
    href: "/",
    icon: "LayoutDashboard",
    section: "library",
    description: "Your library at a glance",
    mobilePrimary: true,
  },
  {
    label: "All Resources",
    mobileLabel: "Library",
    href: "/resources",
    icon: "Library",
    section: "library",
    description: "Everything you have saved",
    mobilePrimary: true,
  },
  {
    label: "Search",
    href: "/search",
    icon: "Search",
    section: "library",
    description: "Keyword, semantic and hybrid search",
    mobilePrimary: true,
  },
  {
    label: "Ask MindVault",
    mobileLabel: "Ask",
    href: "/ask",
    icon: "Sparkles",
    section: "assistant",
    description: "Talk to your library",
    mobilePrimary: true,
  },
  {
    label: "Collections",
    href: "/collections",
    icon: "FolderKanban",
    section: "library",
    description: "Group resources by topic",
  },
  {
    label: "Shared links",
    href: "/shares",
    icon: "Share2",
    section: "organize",
    description: "Read-only links you created for individual resources",
  },
  {
    label: "Notes",
    href: "/notes",
    icon: "NotebookPen",
    section: "knowledge",
    description: "Your own notes, attached or standalone",
  },
  {
    label: "Highlights",
    href: "/highlights",
    icon: "Highlighter",
    section: "knowledge",
    description: "Excerpts you want to remember",
  },
  {
    label: "Reminders",
    href: "/reminders",
    icon: "BellRing",
    section: "knowledge",
    description: "Resources to revisit later",
  },
  {
    label: "Rediscover",
    href: "/rediscover",
    icon: "Compass",
    section: "knowledge",
    description: "Older saves worth a second look",
  },
  {
    label: "Recently Saved",
    href: "/recently-saved",
    icon: "Clock",
    section: "organize",
    description: "The newest items in your vault",
  },
  {
    label: "Favorites",
    href: "/favorites",
    icon: "Star",
    section: "organize",
    description: "Resources you starred",
  },
  {
    label: "Unread / Unwatched",
    href: "/unread",
    icon: "BookMarked",
    section: "organize",
    description: "Saved but not started yet",
  },
  {
    label: "Currently Learning",
    href: "/learning",
    icon: "GraduationCap",
    section: "organize",
    description: "Resources in progress",
  },
  {
    label: "Completed",
    href: "/completed",
    icon: "CircleCheck",
    section: "organize",
    description: "Finished resources",
  },
  {
    label: "Archive",
    href: "/archive",
    icon: "Archive",
    section: "organize",
    description: "Moved out of the way",
  },
  {
    label: "Settings",
    href: "/settings",
    icon: "Settings",
    section: "system",
    description: "Appearance, AI providers, account and privacy",
  },
];

const homeNavItem = navItems.find((item) => item.href === "/") ?? navItems[0];

const navSectionOrder: NavSection[] = ["library", "knowledge", "assistant", "organize", "system"];

/** Every navigation section in display order, with its items. */
export const navSections = navSectionOrder.map((section) => ({
  id: section,
  label: navSectionLabels[section],
  items: navItems.filter((item) => item.section === section),
}));

/** Sidebar sections; Settings is rendered separately in the sidebar footer. */
export const sidebarNavSections = navSections.filter((section) => section.id !== "system");

/** Bottom-bar destinations in navigation order. */
export const mobilePrimaryNavItems = navItems.filter((item) => item.mobilePrimary);

/** Every destination not shown in the bottom bar (the "More" drawer). */
export const mobileSecondaryNavItems = navItems.filter((item) => !item.mobilePrimary);

/** Secondary destinations grouped by section for the mobile "More" drawer. */
export const mobileSecondaryNavSections = navSections
  .map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.mobilePrimary),
  }))
  .filter((section) => section.items.length > 0);

export const settingsNavItem =
  navItems.find((item) => item.href === "/settings") ?? navItems[navItems.length - 1];

// Longest prefix first so /resources/new resolves before /resources and
// /currently-learning style prefixes cannot shadow a more specific route.
const navItemsByPathLength = navItems
  .filter((item) => item.href !== "/")
  .sort((a, b) => b.href.length - a.href.length);

/** True when `pathname` is the nav destination or one of its child routes. */
export function isActiveNavPath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function getNavItemByPath(pathname: string): NavItem | undefined {
  if (pathname === "/") return homeNavItem;
  return navItemsByPathLength.find((item) => isActiveNavPath(pathname, item.href));
}
