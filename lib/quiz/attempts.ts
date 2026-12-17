import { createClient } from "@/lib/supabase/server";
import { summarizeAttempts } from "@/lib/quiz/summary";

export async function getQuizAttempts(quizId: string) {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("attempts")
    .select(
      `
      id, quiz_id, status, score, total_points, started_at, submitted_at,
      termination_reason, grading_status,
      profiles:student_id ( id, full_name, email ),
      integrity_events ( id, event_type, occurred_at, metadata )
    `,
    )
    .eq("quiz_id", quizId)
    .order("submitted_at", { ascending: false, nullsFirst: false });

  if (error) throw error;

  return (data ?? []).map((a: any) => ({
    ...a,
    integrity_count: a.integrity_events?.length ?? 0,
  }));
}

export async function getQuizSummary(quizId: string) {
  return summarizeAttempts(await getQuizAttempts(quizId));
}
