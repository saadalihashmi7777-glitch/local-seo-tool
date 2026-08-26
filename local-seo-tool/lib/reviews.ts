import type {
  BusinessInput,
  Issue,
  LocalCompetitor,
  LocalPackResult,
  ReviewSignals,
  ReviewVelocity,
} from "./types";
import { nameSimilarity } from "./nap";
import { daysBetween, frequency, median } from "./utils";

/**
 * Review-signal analysis.
 *
 * Everything here comes free with the map-pack call you already made. The one
 * genuinely new thing is velocity: a single SERP snapshot cannot tell you how
 * fast anyone is gaining reviews, but two snapshots can — which is what the
 * local audit history is for.
 */

export interface PreviousSnapshot {
  createdAt: string;
  entries: { name: string; reviews: number; isYou: boolean }[];
}

/** Finds your own business inside the pack, if it ranked. */
export function findYourListing(
  competitors: LocalCompetitor[],
  business: BusinessInput,
): LocalCompetitor | undefined {
  return competitors.find((competitor) => nameSimilarity(competitor.name, business.name) >= 0.7);
}

export interface ReviewOptions {
  business: BusinessInput;
  localPack: LocalPackResult;
  /** Your own review count and rating, if you are not in the returned pack. */
  yourReviews?: number | null;
  yourRating?: number | null;
  previous?: PreviousSnapshot | null;
}

export function analyseReviews({
  business,
  localPack,
  yourReviews,
  yourRating,
  previous,
}: ReviewOptions): ReviewSignals {
  const you = findYourListing(localPack.competitors, business);
  const rivals = localPack.competitors.filter((competitor) => competitor !== you);

  const reviewCounts = rivals
    .map((competitor) => competitor.reviews)
    .filter((count): count is number => typeof count === "number");
  const ratings = rivals
    .map((competitor) => competitor.rating)
    .filter((rating): rating is number => typeof rating === "number");

  const packMedianReviews = Math.round(median(reviewCounts));
  const packMedianRating = Number(median(ratings).toFixed(2));

  const leader = rivals.reduce<LocalCompetitor | null>((best, competitor) => {
    if (typeof competitor.reviews !== "number") return best;
    if (!best || (best.reviews ?? 0) < competitor.reviews) return competitor;
    return best;
  }, null);

  const myReviews = you?.reviews ?? yourReviews ?? null;
  const myRating = you?.rating ?? yourRating ?? null;

  const categoryFrequency = frequency(
    localPack.competitors.flatMap((competitor) => competitor.categories ?? []),
  ).map(({ value, count }) => ({ category: value, count }));

  const commonServiceOptions = frequency(
    localPack.competitors.flatMap((competitor) => competitor.serviceOptions ?? []),
  ).map(({ value, count }) => ({ option: value, count }));

  return {
    yourReviews: myReviews,
    yourRating: myRating,
    packMedianReviews,
    packMedianRating,
    leaderReviews: leader?.reviews ?? 0,
    leaderName: leader?.name ?? "—",
    reviewsToMedian: myReviews === null ? null : Math.max(0, packMedianReviews - myReviews),
    reviewsToLeader: myReviews === null ? null : Math.max(0, (leader?.reviews ?? 0) - myReviews),
    ratingGapToMedian:
      myRating === null ? null : Number((packMedianRating - myRating).toFixed(2)),
    velocity: previous ? computeVelocity(localPack, business, previous) : null,
    categoryFrequency,
    commonServiceOptions,
  };
}

function computeVelocity(
  localPack: LocalPackResult,
  business: BusinessInput,
  previous: PreviousSnapshot,
): ReviewVelocity | null {
  const days = daysBetween(previous.createdAt, localPack.fetchedAt);

  // Under a day apart, any delta is noise rather than a trend.
  if (days < 1) return null;

  const you = findYourListing(localPack.competitors, business);

  const entries = localPack.competitors
    .map((competitor) => {
      const match = previous.entries.find(
        (entry) => nameSimilarity(entry.name, competitor.name) >= 0.7,
      );
      if (!match || typeof competitor.reviews !== "number") return null;

      const delta = competitor.reviews - match.reviews;
      return {
        name: competitor.name,
        isYou: competitor === you,
        previousReviews: match.reviews,
        currentReviews: competitor.reviews,
        delta,
        perMonth: Number(((delta / days) * 30).toFixed(1)),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (entries.length === 0) return null;

  return {
    comparedToAuditAt: previous.createdAt,
    daysElapsed: Number(days.toFixed(1)),
    entries: entries.sort((a, b) => b.perMonth - a.perMonth),
    note: `Measured against your audit from ${new Date(previous.createdAt).toLocaleDateString()}. Run this audit on a schedule to build a real trend line.`,
  };
}

export function buildReviewIssues(signals: ReviewSignals, business: BusinessInput): Issue[] {
  const issues: Issue[] = [];

  if (signals.yourReviews === null) {
    issues.push({
      severity: "info",
      area: "gmb",
      title: "Your business did not appear in the map pack",
      detail: `No listing closely matching "${business.name}" ranked in the top results for this keyword, so review comparisons use the pack only.`,
    });
  } else {
    if (signals.reviewsToMedian !== null && signals.reviewsToMedian > 0) {
      issues.push({
        severity: signals.reviewsToMedian > 50 ? "critical" : "warning",
        area: "gmb",
        title: "Review count below the map pack median",
        detail: "Review count is one of the strongest prominence signals in local rankings.",
        observed: `You: ${signals.yourReviews} · pack median: ${signals.packMedianReviews} · leader (${signals.leaderName}): ${signals.leaderReviews}`,
      });
    }
    if (signals.ratingGapToMedian !== null && signals.ratingGapToMedian > 0.2) {
      issues.push({
        severity: "warning",
        area: "gmb",
        title: "Rating below the map pack median",
        detail: "Closing a rating gap generally means fixing the operational complaint behind it.",
        observed: `You: ${signals.yourRating} · pack median: ${signals.packMedianRating}`,
      });
    }
  }

  if (signals.velocity) {
    const you = signals.velocity.entries.find((entry) => entry.isYou);
    const fastest = signals.velocity.entries[0];
    if (you && fastest && !fastest.isYou && fastest.perMonth > you.perMonth) {
      issues.push({
        severity: "warning",
        area: "gmb",
        title: "Competitors are gaining reviews faster than you",
        detail: "The gap is widening, not closing, at the current rate.",
        observed: `${fastest.name}: +${fastest.perMonth}/month · you: +${you.perMonth}/month`,
      });
    }
  }

  const topCategory = signals.categoryFrequency[0];
  if (topCategory && business.category && topCategory.category.toLowerCase() !== business.category.toLowerCase()) {
    issues.push({
      severity: "info",
      area: "gmb",
      title: "Your primary category may not match the pack",
      detail: "The most common category among ranking competitors differs from yours.",
      observed: `Pack favours "${topCategory.category}" (${topCategory.count} of ${signals.categoryFrequency.reduce((s, c) => s + c.count, 0)} category slots) · yours: "${business.category}"`,
    });
  }

  return issues;
}
