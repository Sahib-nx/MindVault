import * as React from "react";
import {
  Archive,
  BellRing,
  BookMarked,
  CircleCheck,
  Clock,
  Compass,
  FolderKanban,
  GraduationCap,
  Highlighter,
  LayoutDashboard,
  Library,
  NotebookPen,
  Search,
  Settings,
  Share2,
  Sparkles,
  Star,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";

/** Maps the icon names in `siteConfig.navItems` to Lucide components. */
export const navIconMap: Record<string, LucideIcon> = {
  LayoutDashboard,
  Library,
  Sparkles,
  FolderKanban,
  Share2,
  Clock,
  Star,
  BookMarked,
  GraduationCap,
  CircleCheck,
  Archive,
  Search,
  Settings,
  NotebookPen,
  Highlighter,
  BellRing,
  Compass,
};

export function getNavIcon(name: string): LucideIcon {
  return navIconMap[name] ?? LayoutDashboard;
}

/** Renders a navigation icon from its config name without creating a component during render. */
export function NavIcon({ name, ...props }: { name: string } & LucideProps) {
  return React.createElement(getNavIcon(name), props);
}
