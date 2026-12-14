// Groups students by academic year (Y23, Y24, Y25, then "other"), and inside each year by team.
// A team name typed with different case or spacing is still one team.
export const STUDENT_YEARS = ['Y23', 'Y24', 'Y25'] as const;
export type StudentYear = (typeof STUDENT_YEARS)[number] | 'other';

export interface GroupableStudent {
  id: string;
  year?: string | null;
  team_name?: string | null;
}

export interface TeamGroup<T> {
  key: string;
  name: string;
  members: T[];
}

export interface YearGroup<T> {
  year: StudentYear;
  count: number;
  teams: TeamGroup<T>[];
}

export function yearOf(value: string | null | undefined): StudentYear {
  const text = (value || '').trim().toUpperCase();
  return (STUDENT_YEARS as readonly string[]).includes(text) ? (text as StudentYear) : 'other';
}

export function teamKey(name: string | null | undefined): string {
  return (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function groupByYearAndTeam<T extends GroupableStudent>(students: T[]): YearGroup<T>[] {
  const years: StudentYear[] = [...STUDENT_YEARS, 'other'];
  return years
    .map((year) => {
      const inYear = students.filter((s) => yearOf(s.year) === year);
      const teams = new Map<string, TeamGroup<T>>();
      for (const s of inYear) {
        const key = teamKey(s.team_name);
        const team = teams.get(key) ?? {
          key,
          name: (s.team_name || '').trim().replace(/\s+/g, ' ') || 'No team',
          members: []
        };
        team.members.push(s);
        teams.set(key, team);
      }
      // Students without a team go last.
      const sorted = [...teams.values()].sort((a, b) => {
        if (a.key === '') return 1;
        if (b.key === '') return -1;
        return a.name.localeCompare(b.name);
      });
      return { year, count: inYear.length, teams: sorted };
    })
    .filter((g) => g.count > 0);
}
