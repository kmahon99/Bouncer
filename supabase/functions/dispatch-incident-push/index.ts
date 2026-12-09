import { handleDispatchRequest } from '../_shared/dispatchIncidentPush.mjs';

Deno.serve((request: Request) => handleDispatchRequest(request, {
  env: {
    SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
    SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'),
    SUPABASE_PUBLISHABLE_KEY: Deno.env.get('SUPABASE_PUBLISHABLE_KEY'),
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    EXPO_ACCESS_TOKEN: Deno.env.get('EXPO_ACCESS_TOKEN'),
  },
}));
