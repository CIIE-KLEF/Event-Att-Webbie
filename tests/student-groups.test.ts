import { describe, it, expect } from 'vitest';
import { groupByYearAndTeam } from '../frontend/src/lib/studentGroups';

const s = (id: string, year: string | null, team: string | null) => ({ id, year, team_name: team });

describe('student grouping by year and team', () => {
  it('keeps academic years apart', () => {
    const groups = groupByYearAndTeam([s('1', 'Y23', 'Alpha'), s('2', 'Y24', 'Alpha')]);
    expect(groups.map((g) => g.year)).toEqual(['Y23', 'Y24']);
  });

  it('puts one team under one heading, ignoring case and extra spaces', () => {
    const [y23] = groupByYearAndTeam([s('1', 'Y23', 'Team  Alpha'), s('2', 'y23', 'team alpha'), s('3', 'Y23', 'Beta')]);
    expect(y23.teams.map((t) => t.name)).toEqual(['Beta', 'Team Alpha']);
    expect(y23.teams[1].members.map((m) => m.id)).toEqual(['1', '2']);
  });

  it('shows students without a team last, and unknown years as other', () => {
    const groups = groupByYearAndTeam([s('1', null, null), s('2', 'Y25', null), s('3', 'Y25', 'Zeta')]);
    const y25 = groups.find((g) => g.year === 'Y25')!;
    expect(y25.teams.map((t) => t.name)).toEqual(['Zeta', 'No team']);
    expect(groups.find((g) => g.year === 'other')?.count).toBe(1);
  });
});
