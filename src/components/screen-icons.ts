// Menu icons, one per screen id (src/screens.ts).
import { Database, FileChartColumn, Gauge, History, LayoutDashboard, SlidersHorizontal, Upload, Users, type LucideIcon } from "lucide-react";

export const SCREEN_ICONS: Record<string, LucideIcon> = {
  home: LayoutDashboard, runs: Gauge, reports: FileChartColumn, settings: SlidersHorizontal, master: Database, upload: Upload, users: Users, audit: History,
};
