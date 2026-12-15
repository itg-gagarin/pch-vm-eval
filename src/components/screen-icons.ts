// Menu icons, one per screen id (src/screens.ts).
import { History, House, SlidersHorizontal, Upload, Users, type LucideIcon } from "lucide-react";

export const SCREEN_ICONS: Record<string, LucideIcon> = { home: House, upload: Upload, settings: SlidersHorizontal, users: Users, audit: History };
