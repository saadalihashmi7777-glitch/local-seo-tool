import type { BacklinkGapReport, BacklinkProfile, Issue } from "./types";
import { fetchWithTimeout, isoNow } from "./utils";

/**
 * Competitor backlink gap, via the DataForSEO Backlinks API.
 *
 * This is the one module that costs real money per run, so it is opt-in
 * (ENABLE_BACKLINKS=true) and degrades to a clearly-labelled disabled report
 * rather than failing the audit.
 *
 * Credentials are the same DataForSEO pair used by the SERP provider, so you
 * can run SerpApi for search and DataForSEO for backlinks if you prefer.
 */

const BASE = "https://api.dataforseo.com/v3";
const REFERRER_SAMPLE = 200;

interface SummaryResult {
  target?: string;
  referring_domains?: number;
  backlinks?: number;
  rank?: number;
}

interface ReferringDomainItem {
  domain?: string;
  target?: string;
}

interface DfsEnvelope<T> {
  status_code: number;
  status_message: string;
  tasks?: {
    status_code: number;
    status_message: string;
    result?: (T & { items?: ReferringDomainItem[] })[] | null;
  }[];
}

function credentials(): { login: string; password: string } | null {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  return login && password ? { login, password } : null;
}

async function post<T>(path: string, body: unknown): Promise<DfsEnvelope<T>> {
  const creds = credentials();
  if (!creds) throw new Error("DataForSEO credentials are required for backlink analysis.");

  const auth = Buffer.from(`${creds.login}:${creds.password}`).toString("base64");
  const response = await fetchWithTimeout(`${BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    timeoutMs: 60_000,
  });

  if (!response.ok) {
    throw new Error(`DataForSEO backlinks returned ${response.status} ${response.statusText}.`);
  }

  const payload = (await response.json()) as DfsEnvelope<T>;
  if (payload.status_code !== 20000) throw new Error(`DataForSEO: ${payload.status_message}`);
  return payload;
}

async function profileFor(domain: string): Promise<BacklinkProfile> {
  const summaryPayload = await post<SummaryResult>("/backlinks/summary/live", [
    { target: domain, internal_list_limit: 1, backlinks_status_type: "live" },
  ]);
  const summary = summaryPayload.tasks?.[0]?.result?.[0];

  const referrersPayload = await post<unknown>("/backlinks/referring_domains/live", [
    { target: domain, limit: REFERRER_SAMPLE, order_by: ["rank,desc"] },
  ]);
  const items = referrersPayload.tasks?.[0]?.result?.[0]?.items ?? [];

  return {
    domain,
    referringDomains: summary?.referring_domains ?? 0,
    backlinks: summary?.backlinks ?? 0,
    rank: summary?.rank,
    topReferrers: items
      .map((item) => item.domain ?? item.target)
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLowerCase().replace(/^www\./, "")),
  };
}

export interface BacklinkOptions {
  yourDomain?: string;
  competitorDomains: string[];
}

export async function runBacklinkGap({
  yourDomain,
  competitorDomains,
}: BacklinkOptions): Promise<BacklinkGapReport> {
  const disabled = (note: string): BacklinkGapReport => ({
    enabled: false,
    competitors: [],
    gapDomains: [],
    note,
  });

  if (process.env.ENABLE_BACKLINKS !== "true") {
    return disabled("Backlink analysis is off. Set ENABLE_BACKLINKS=true to enable it.");
  }
  if (!credentials()) {
    return disabled(
      "Backlink analysis needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD, which are not set.",
    );
  }

  const targets = [...new Set(competitorDomains.filter(Boolean))].slice(0, 3);
  if (targets.length === 0) {
    return disabled("No competitor websites were returned in the map pack, so there is nothing to compare against.");
  }

  const [you, ...competitors] = await Promise.all([
    yourDomain ? profileFor(yourDomain) : Promise.resolve(undefined),
    ...targets.map((domain) => profileFor(domain)),
  ]);

  const validCompetitors = competitors.filter((c): c is BacklinkProfile => Boolean(c));
  const yours = new Set(you?.topReferrers ?? []);

  // A domain linking to two or more competitors but not to you is the classic
  // "everyone in this market has this link except you" signal.
  const linkCounts = new Map<string, string[]>();
  for (const competitor of validCompetitors) {
    for (const referrer of competitor.topReferrers) {
      if (yours.has(referrer)) continue;
      if (referrer === yourDomain) continue;
      const list = linkCounts.get(referrer) ?? [];
      list.push(competitor.domain);
      linkCounts.set(referrer, list);
    }
  }

  const gapDomains = [...linkCounts.entries()]
    .filter(([, competitorsLinking]) => competitorsLinking.length >= 2)
    .map(([domain, competitorsLinking]) => ({ domain, linksToCompetitors: competitorsLinking }))
    .sort((a, b) => b.linksToCompetitors.length - a.linksToCompetitors.length)
    .slice(0, 40);

  const competitorMedian =
    validCompetitors.length > 0
      ? Math.round(
          validCompetitors.reduce((sum, c) => sum + c.referringDomains, 0) /
            validCompetitors.length,
        )
      : 0;

  return {
    enabled: true,
    checkedAt: isoNow(),
    you,
    competitors: validCompetitors,
    gapDomains,
    referringDomainDeficit: you ? competitorMedian - you.referringDomains : undefined,
    note: `Compared the top ${REFERRER_SAMPLE} referring domains per site. Gap domains link to at least two competitors but not to you.`,
  };
}

export function buildBacklinkIssues(report: BacklinkGapReport): Issue[] {
  if (!report.enabled) return [];
  const issues: Issue[] = [];

  if (typeof report.referringDomainDeficit === "number" && report.referringDomainDeficit > 0) {
    issues.push({
      severity: report.referringDomainDeficit > 50 ? "critical" : "warning",
      area: "off-page",
      title: "Fewer referring domains than the map pack average",
      detail: "Referring-domain count is the closest thing to a link-authority proxy here.",
      observed: `You: ${report.you?.referringDomains ?? 0} · pack average: ${
        (report.you?.referringDomains ?? 0) + report.referringDomainDeficit
      }`,
    });
  }

  if (report.gapDomains.length > 0) {
    issues.push({
      severity: "info",
      area: "off-page",
      title: "Shared competitor link sources you are missing",
      detail: "These domains link to multiple competitors but not to you — the most winnable targets.",
      observed: report.gapDomains
        .slice(0, 8)
        .map((gap) => gap.domain)
        .join(", "),
    });
  }

  return issues;
}
