import { createAdminClient } from "@/lib/supabase/admin";

const AVATAR_BUCKET = "avatars";

/**
 * Permanently delete student accounts whose 7-day retention has passed.
 * Uses the service-role client, so it must only be called from trusted
 * server code (the cron route, or a super_admin-guarded action).
 *
 * Only role = 'student' is ever purged, whatever the table says.
 */
export async function purgeExpiredAccounts(now = new Date()) {
  const admin = createAdminClient();

  const { data: expired, error } = await admin
    .from("profiles")
    .select("id, email")
    .eq("role", "student")
    .not("deletion_scheduled_for", "is", null)
    .lt("deletion_scheduled_for", now.toISOString())
    .limit(200);

  if (error) return { ok: false as const, error: error.message };
  if (!expired || expired.length === 0) return { ok: true as const, purged: 0, failed: 0 };

  let purged = 0;
  const errors: string[] = [];

  for (const user of expired) {
    // Remove the photo files first (deleting the user does not touch storage)
    try {
      const { data: files } = await admin.storage.from(AVATAR_BUCKET).list(user.id);
      if (files && files.length > 0) {
        await admin.storage
          .from(AVATAR_BUCKET)
          .remove(files.map((f) => `${user.id}/${f.name}`));
      }
    } catch {
      /* orphaned file at worst; never block the purge */
    }

    const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
    if (delErr) errors.push(`${user.email}: ${delErr.message}`);
    else purged++;
  }

  return {
    ok: true as const,
    purged,
    failed: errors.length,
    errors: errors.length > 0 ? errors : undefined,
  };
}
