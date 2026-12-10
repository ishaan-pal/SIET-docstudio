// POST only (a plain link cannot sign you out by accident or by a hostile page).
import { handleLogout } from "@/lib/auth/handlers";
export const POST = handleLogout;
