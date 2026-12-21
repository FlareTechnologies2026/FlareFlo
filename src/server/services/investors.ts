import { AppError } from '@/lib/errors';
import { RaiseProfile } from '@/server/db/models/raise-profile';
import type { SearchFilters } from '@/server/integrations/apollo';
import { findPeople } from './leads';

const TITLES = ['Partner', 'General Partner', 'Managing Partner', 'Principal', 'Angel Investor'];

/**
 * Looks where the investors are, never where the company is. Most funds are in another country than
 * the startups they back, so `basedIn` isn't even a parameter here.
 */
export function investorFilters({
  sector,
  investorLocations,
}: {
  sector: string[];
  investorLocations: string[];
}): SearchFilters {
  return {
    titles: TITLES,
    places: investorLocations,
    sizes: [],
    industries: ['venture capital', ...sector.slice(0, 3)],
  };
}

/** Finds investors we don't have yet. Pressing it again continues on the next page. */
export async function findInvestors(workspaceId: string) {
  const profile = await RaiseProfile.findOne({ workspaceId }).lean();
  if (!profile?.what) {
    throw new AppError('no_raise', 'Write what your company does first, so we can judge the fit.');
  }
  return findPeople(workspaceId, {
    kind: 'investor',
    filters: investorFilters(profile),
    cursor: profile.searchCursor,
    saveCursor: (cursor) =>
      RaiseProfile.updateOne({ workspaceId }, { searchCursor: cursor }, { timestamps: false }),
  });
}
