import type { QueryClient } from '@tanstack/react-query';
import {
  getGetActiveCampaignQueryKey,
  getGetCoverageQueryKey,
  getGetCoverageStatsQueryKey,
  getGetWalkStatsQueryKey,
  getListCommunityWalksQueryKey,
  getListMyWalksQueryKey,
} from '@workspace/api-client-react';

/**
 * Everything an uploaded walk changes: the member's history and stats, both
 * map layers, the community totals and feed, and campaign progress. Keys are
 * called without params so they prefix-match every variant (personal or
 * community coverage, any campus's campaign).
 */
export function refreshAfterUpload(queryClient: QueryClient): void {
  for (const queryKey of [
    getListMyWalksQueryKey(),
    getGetWalkStatsQueryKey(),
    getGetCoverageQueryKey(),
    getGetCoverageStatsQueryKey(),
    getListCommunityWalksQueryKey(),
    getGetActiveCampaignQueryKey(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
