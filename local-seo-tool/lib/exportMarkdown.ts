import type { AuditResult } from "./types";

/**
 * Renders an audit as a Markdown report.
 *
 * Pure and dependency-free so it can run in the browser for the download
 * button and on the server if you ever want to write reports to disk.
 */
export function auditToMarkdown(result: AuditResult): string {
  const { input, scores, ai, onPage, citations, reviews, backlinks, entity, aeo, aiVisibility, issues } =
    result;
  const lines: string[] = [];
  const add = (line = "") => lines.push(line);

  add(`# Local SEO audit — ${input.name}`);
  add();
  add(`**Keyword:** ${input.keyword}  `);
  add(`**Location:** ${[input.city, input.state].filter(Boolean).join(", ")}  `);
  add(`**Run:** ${new Date(result.createdAt).toLocaleString()}  `);
  if (input.website) add(`**Website:** ${input.website}  `);
  add();

  add("## Scores");
  add();
  add("| Pillar | Score |");
  add("| --- | --- |");
  const pillar = (score: number, measured: boolean) => (measured ? `${score}/100` : "not measured");
  add(`| Overall | ${scores.overall}/100 |`);
  add(`| On-page | ${pillar(scores.onPage, scores.measured.onPage)} |`);
  add(`| Local relevance | ${pillar(scores.local, scores.measured.local)} |`);
  add(`| GMB & reviews | ${pillar(scores.gmb, scores.measured.gmb)} |`);
  add(`| Off-page | ${pillar(scores.offPage, scores.measured.offPage)} |`);
  add(`| Answer engines | ${pillar(scores.aeo, scores.measured.aeo)} |`);
  add(`| AI visibility | ${pillar(scores.aiVisibility, scores.measured.aiVisibility)} |`);
  add();

  if (result.warnings.length > 0) {
    add("## Run notes");
    add();
    for (const warning of result.warnings) add(`- ${warning}`);
    add();
  }

  if (ai?.executiveSummary) {
    add("## Summary");
    add();
    add(ai.executiveSummary);
    add();
  }

  if (ai?.priorityActions?.length) {
    add("## Priority actions");
    add();
    ai.priorityActions.forEach((action, index) => {
      add(`### ${index + 1}. ${action.title}`);
      add();
      add(`*${action.area} · ${action.impact} impact · ${action.effort} effort*`);
      add();
      add(`**Why:** ${action.why}`);
      add();
      add(`**How:** ${action.how}`);
      add();
    });
  }

  if (issues.length > 0) {
    add("## Findings");
    add();
    for (const issue of issues) {
      add(`- **[${issue.severity}] ${issue.title}** — ${issue.detail}`);
      if (issue.observed) add(`  - Observed: \`${issue.observed}\``);
    }
    add();
  }

  if (result.localPack?.competitors.length) {
    add("## Map pack");
    add();
    add("| # | Business | Rating | Reviews | Categories |");
    add("| --- | --- | --- | --- | --- |");
    for (const competitor of result.localPack.competitors) {
      add(
        `| ${competitor.position} | ${competitor.name} | ${competitor.rating ?? "—"} | ${
          competitor.reviews ?? "—"
        } | ${competitor.categories?.join(", ") || "—"} |`,
      );
    }
    add();
  }

  if (reviews) {
    add("## Review signals");
    add();
    add(`- Your reviews: ${reviews.yourReviews ?? "not in pack"}`);
    add(`- Pack median: ${reviews.packMedianReviews} · leader: ${reviews.leaderReviews} (${reviews.leaderName})`);
    if (reviews.reviewsToMedian !== null) add(`- Reviews to reach median: +${reviews.reviewsToMedian}`);
    if (reviews.velocity) {
      add(`- Velocity over ${reviews.velocity.daysElapsed} days:`);
      for (const entry of reviews.velocity.entries) {
        add(`  - ${entry.name}${entry.isYou ? " (you)" : ""}: +${entry.delta} (${entry.perMonth}/mo)`);
      }
    }
    add();
  }

  if (onPage) {
    add("## On-page");
    add();
    add(`- URL: ${onPage.finalUrl}`);
    add(`- Title (${onPage.titleLength}): ${onPage.title ?? "MISSING"}`);
    add(`- Meta description (${onPage.metaDescriptionLength}): ${onPage.metaDescription ?? "MISSING"}`);
    add(`- H1: ${onPage.h1.join(" | ") || "MISSING"}`);
    add(`- Words: ${onPage.wordCount} · internal links: ${onPage.links.internal}`);
    add(`- LocalBusiness schema: ${onPage.jsonLd.hasLocalBusiness ? "present" : "missing"}`);
    add();
  }

  if (citations) {
    add("## Citations");
    add();
    add(`${citations.listedCount} of ${citations.totalChecked} directories, ${citations.inconsistencies} inconsistencies.`);
    add();
    add("| Directory | Listed | Phone seen |");
    add("| --- | --- | --- |");
    for (const check of citations.checks) {
      add(`| ${check.directory} | ${check.listed ? "yes" : "no"} | ${check.phonesSeen.join(", ") || "—"} |`);
    }
    add();
  }

  if (backlinks?.enabled) {
    add("## Backlinks");
    add();
    if (backlinks.you) {
      add(`- You (${backlinks.you.domain}): ${backlinks.you.referringDomains} referring domains`);
    }
    for (const competitor of backlinks.competitors) {
      add(`- ${competitor.domain}: ${competitor.referringDomains} referring domains`);
    }
    if (backlinks.gapDomains.length) {
      add(`- Gap targets: ${backlinks.gapDomains.map((g) => g.domain).join(", ")}`);
    }
    add();
  }

  if (entity) {
    add("## Entity consistency");
    add();
    add(`${entity.checkedCount - entity.inconsistentCount} of ${entity.checkedCount} facets agree.`);
    add();
    for (const facet of entity.facets) {
      const status = facet.note ? "not comparable" : facet.consistent ? "consistent" : "DISAGREES";
      add(`- **${facet.facet}** (${status})`);
      for (const value of facet.values) add(`  - ${value.source}: ${value.value}`);
    }
    add();
  }

  if (aeo) {
    add("## Answer engines");
    add();
    add(`Question coverage: ${aeo.coveredCount} of ${aeo.questions.length}.`);
    add();
    const uncovered = aeo.questions.filter((question) => !question.covered);
    if (uncovered.length) {
      add("Not answered on the page:");
      add();
      for (const question of uncovered) {
        add(`- ${question.question}${question.source === "people-also-ask" ? " *(People Also Ask)*" : ""}`);
      }
      add();
    }
    if (aeo.readiness) {
      add(
        `Opening third — definitive: ${aeo.readiness.hasDefinitiveOpening}, name present: ${aeo.readiness.nameInOpening}, city present: ${aeo.readiness.cityInOpening}, ${aeo.readiness.openingWordCount} words, content age ${aeo.readiness.contentAgeDays ?? "unknown"} days.`,
      );
      add();
    }
    if (ai?.answerEngine?.openingRewrite) {
      add("**Suggested opening:**");
      add();
      add(ai.answerEngine.openingRewrite);
      add();
    }
    for (const entry of ai?.answerEngine?.priorityAnswers ?? []) {
      add(`### ${entry.question}`);
      add();
      add(entry.answer);
      add();
    }
  }

  if (aiVisibility?.enabled) {
    add("## AI visibility");
    add();
    add(aiVisibility.note);
    add();
    add("| Surface | Mention rate | Your domain cited | Samples |");
    add("| --- | --- | --- | --- |");
    for (const surface of aiVisibility.surfaces) {
      if (!surface.available) {
        add(`| ${surface.label} | not run | — | — |`);
        continue;
      }
      add(
        `| ${surface.label} | ${
          surface.mentionRate === null ? "n/a" : `${Math.round(surface.mentionRate * 100)}%`
        } | ${
          surface.citationRate === null ? "n/a" : `${Math.round(surface.citationRate * 100)}%`
        } | ${surface.samplesRun} |`,
      );
    }
    add();
    for (const surface of aiVisibility.surfaces.filter((s) => s.available)) {
      const named = surface.competitorShareOfVoice.filter((entry) => entry.mentions > 0);
      if (named.length === 0) continue;
      add(
        `- ${surface.label} share of voice: ${named
          .map((entry) => `${entry.name} ${Math.round(entry.rate * 100)}%`)
          .join(", ")}`,
      );
    }
    add();
    if (ai?.aiVisibility) {
      add(ai.aiVisibility.assessment);
      add();
      for (const action of ai.aiVisibility.actions) add(`- ${action}`);
      add();
    }
  }

  if (ai?.gmb) {
    add("## Google Business Profile");
    add();
    add(`**Primary category:** ${ai.gmb.primaryCategoryRecommendation}`);
    add();
    if (ai.gmb.secondaryCategories.length) {
      add(`**Secondary categories:** ${ai.gmb.secondaryCategories.join(", ")}`);
      add();
    }
    if (ai.gmb.servicesToAdd.length) {
      add(`**Services to list:** ${ai.gmb.servicesToAdd.join(", ")}`);
      add();
    }
    add("**Business description:**");
    add();
    add(ai.gmb.businessDescription);
    add();
  }

  if (ai?.onPage) {
    add("## Copy");
    add();
    add(`**Meta title:** ${ai.onPage.metaTitle}`);
    add();
    add(`**Meta description:** ${ai.onPage.metaDescription}`);
    add();
    add(`**H1:** ${ai.onPage.h1}`);
    add();
    if (ai.onPage.h2Outline.length) {
      add("**Outline:**");
      add();
      for (const heading of ai.onPage.h2Outline) add(`- ${heading}`);
      add();
    }
    add("**Service copy:**");
    add();
    add(ai.onPage.serviceCopy);
    add();
  }

  add("## Schema");
  add();
  add("```html");
  add(result.schema);
  add("```");
  add();

  return lines.join("\n");
}

/** Filename-safe slug for the download. */
export function auditFilename(result: AuditResult, extension: string): string {
  const slug = `${result.input.name}-${result.input.keyword}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const date = result.createdAt.slice(0, 10);
  return `${slug}-${date}.${extension}`;
}
