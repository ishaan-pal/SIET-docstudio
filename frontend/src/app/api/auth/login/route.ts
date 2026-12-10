// Starts sign-in: /api/auth/login?next=/import/<id> redirects to the identity provider's hosted login page.
import { handleLogin } from "@/lib/auth/handlers";
export const GET = handleLogin;
