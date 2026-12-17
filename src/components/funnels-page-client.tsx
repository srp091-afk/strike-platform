"use client";

import useSWR from "swr";

import { SitesHub, type SitesHubEntitlement } from "@/components/sites/sites-hub";
import { SitesRouteSkeleton } from "@/components/route-loading-skeleton";
import type { LandingListItem } from "@/lib/landing-types";
import { jsonFetcher } from "@/lib/swr";

type LandingsResponse = {
  landings: LandingListItem[];
  entitlement?: SitesHubEntitlement;
};

export function FunnelsPageClient() {
  const { data, error, isLoading, mutate } = useSWR<LandingsResponse>("/api/landings", jsonFetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });

  if (isLoading && !data) {
    return <SitesRouteSkeleton />;
  }

  return (
    <SitesHub
      sites={data?.landings ?? []}
      entitlement={data?.entitlement}
      loadError={error ? error.message : null}
      onSites={(next) => { void mutate({ ...data, landings: next }, { revalidate: false }); }}
    />
  );
}
