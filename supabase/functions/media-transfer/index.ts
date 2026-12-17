import { createHandler } from "./handler.mjs";

Deno.serve(createHandler({
  origin: Deno.env.get("CLIPSME_APP_ORIGIN") ?? "",
  serviceUrl: Deno.env.get("SUPABASE_URL") ?? "",
  publicKey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
}));
