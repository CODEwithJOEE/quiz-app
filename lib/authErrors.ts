// Map Supabase auth errors to a stable translation key (namespace "Login").
export type LoginErrorKey = "invalid" | "banned" | "rateLimited" | "network" | "generic";

export function loginErrorKey(err: { code?: string; status?: number; message?: string }): LoginErrorKey {
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  if (code === "invalid_credentials" || msg.includes("invalid login credentials")) return "invalid";
  if (code === "user_banned" || msg.includes("banned")) return "banned";
  if (code.includes("rate_limit") || err.status === 429 || msg.includes("rate limit")) return "rateLimited";
  if (msg.includes("fetch") || msg.includes("network") || err.status === 0) return "network";
  return "generic";
}
