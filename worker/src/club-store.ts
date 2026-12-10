// Data club: keanggotaan opt-in dan pengambilan aktivitas anggota.
import type { Activity } from "./store";

export const CLUB_ID = "pelarian-funtake";
export const CLUB_NAME = "Pelarian Funtake";

export async function ensureClub(db: D1Database): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO clubs (id, name, created_at) VALUES (?, ?, ?)")
    .bind(CLUB_ID, CLUB_NAME, new Date().toISOString())
    .run();
}

export async function joinClub(
  db: D1Database,
  userId: string,
  displayName: string,
): Promise<void> {
  await ensureClub(db);
  await db
    .prepare(
      "INSERT INTO club_members (club_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(club_id, user_id) DO UPDATE SET display_name = excluded.display_name",
    )
    .bind(CLUB_ID, userId, displayName, new Date().toISOString())
    .run();
}

export async function leaveClub(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare("DELETE FROM club_members WHERE club_id = ? AND user_id = ?")
    .bind(CLUB_ID, userId)
    .run();
}

export async function membership(
  db: D1Database,
  userId: string,
): Promise<{ display_name: string; joined_at: string } | null> {
  const row = await db
    .prepare("SELECT display_name, joined_at FROM club_members WHERE club_id = ? AND user_id = ?")
    .bind(CLUB_ID, userId)
    .first<{ display_name: string; joined_at: string }>();
  return row ?? null;
}

export async function memberNames(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT display_name FROM club_members WHERE club_id = ? ORDER BY display_name")
    .bind(CLUB_ID)
    .all<{ display_name: string }>();
  return (results ?? []).map((r) => r.display_name);
}

export type MemberActivity = Activity & { display_name: string };

/** Aktivitas lari semua anggota club sejak tanggal tertentu. */
export async function memberActivities(
  db: D1Database,
  sinceDate: string,
): Promise<MemberActivity[]> {
  const { results } = await db
    .prepare(
      "SELECT a.*, m.display_name FROM activities a " +
        "JOIN club_members m ON m.user_id = a.user_id AND m.club_id = ? " +
        "WHERE a.date >= ? ORDER BY a.date ASC",
    )
    .bind(CLUB_ID, sinceDate)
    .all<MemberActivity>();
  return (results ?? []) as MemberActivity[];
}
