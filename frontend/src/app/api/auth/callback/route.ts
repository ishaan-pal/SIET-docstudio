// Redirect URI to register at the identity provider: https://<host>/api/auth/callback
import { handleCallback } from "@/lib/auth/handlers";
export const GET = handleCallback;
