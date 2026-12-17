// Which students can still be invited to a room?
//  - not yet in the room            -> available
//  - invited and DECLINED           -> available again (tagged), so the teacher can re-invite
//  - pending or accepted            -> not available
type P = { id?: string } | null | undefined;
// Supabase may type the joined profile as an object or a one-item array.
export type MemberLike = { status: string; profiles?: P | P[] };

export function splitAvailable<T extends { id: string }>(
  students: T[],
  members: MemberLike[],
): (T & { inviteStatus?: "declined" })[] {
  const blocked = new Set<string>();
  const declined = new Set<string>();
  for (const m of members) {
    const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
    const id = prof?.id;
    if (!id) continue;
    if (m.status === "declined") declined.add(id);
    else blocked.add(id);
  }
  return students
    .filter((s) => !blocked.has(s.id))
    .map((s) => (declined.has(s.id) ? { ...s, inviteStatus: "declined" as const } : s));
}
