// Menu icons, one per screen id (src/screens.ts).
import { History, House, Upload, Users, type LucideIcon } from "lucide-react";

export const SCREEN_ICONS: Record<string, LucideIcon> = { home: House, upload: Upload, users: Users, audit: History };
