/**
 * Offline end-to-end check.
 *
 *   npm run smoke
 *
 * Serves a deliberately flawed page on localhost, runs the full pipeline
 * against it with the mock SERP provider, and asserts that every module
 * produced sensible output. No API keys, no credits, no network.
 *
 * It also fabricates an older snapshot in the database so the review-velocity
 * path — which normally needs two runs days apart — actually gets exercised.
 */

import { createServer } from "node:http";
import { rmSync } from "node:fs";

process.env.SERP_PROVIDER = "mock";
process.env.DATABASE_PATH = "data/smoke-test.db";
process.env.ENABLE_BACKLINKS = "false";
process.env.AI_VISIBILITY_SAMPLES = "3";

const PORT = 4599;
const ORIGIN = `http://127.0.0.1:${PORT}`;

// A page with realistic problems: keyword-free title, no city anywhere in the
// title, thin content, a wrong phone number, and no LocalBusiness schema.
const TEST_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Home | Ironclad</title>
  <meta name="description" content="We fix pipes.">
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Organization","name":"Ironclad Plumbing"}
  </script>
  <script type="application/ld+json">{ this is not valid json }</script>
</head>
<body>
  <h1>Welcome to Ironclad</h1>
  <p>For over a decade we have been in the business of solving problems for
     people in their homes, and we pride ourselves on doing it well.</p>
  <p>Ironclad Plumbing has served Austin homeowners for twelve years. Call us on
     (512) 555-0999 for drain cleaning and water heater repair.</p>
  <h2>How much does drain cleaning cost?</h2>
  <p>Drain cleaning is priced per job.</p>
  <p>1200 Congress Ave, Austin, TX 78701</p>
  <img src="/van.jpg">
  <img src="/team.jpg" alt="Our team">
  <a href="/services">Services</a>
  <a href="https://example.org">Partner</a>
</body>
</html>`;

let failures = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`  ok    ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  rmSync("data/smoke-test.db", { force: true });
  rmSync("data/smoke-test.db-wal", { force: true });
  rmSync("data/smoke-test.db-shm", { force: true });

  const server = createServer((request, response) => {
    if (request.url === "/robots.txt") {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("User-agent: *\nAllow: /\n");
      return;
    }
    if (request.url === "/sitemap.xml") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(TEST_PAGE);
  });

  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));

  try {
    const { runAudit } = await import("../lib/audit");
    const { getDb } = await import("../lib/db");
    const { auditToMarkdown } = await import("../lib/exportMarkdown");

    const input = {
      name: "Ironclad Plumbing",
      street: "1200 Congress Ave",
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      country: "US",
      phone: "(512) 555-0142",
      website: `${ORIGIN}/austin-plumbing`,
      category: "Plumber",
      services: ["Drain cleaning", "Water heater repair"],
      hours: "Mo-Fr 08:00-18:00, Sa 09:00-13:00",
      keyword: "emergency plumber",
    };

    console.log("\n1. First run (no API key — the model step should degrade, not crash)\n");
    const first = await runAudit({ input, onProgress: () => {}, onWarning: () => {} });

    check("map pack returned 3 competitors", first.localPack?.competitors.length === 3);
    check("crawl succeeded", first.onPage !== null);
    check("crawl read the title", first.onPage?.title === "Home | Ironclad");
    check("keyword absent from title detected", first.onPage?.keywordInTitle === false);
    check("city absent from title detected", first.onPage?.cityInTitle === false);
    check("city found in body copy", first.onPage?.cityOnPage === true);
    check("thin content detected", (first.onPage?.wordCount ?? 999) < 300);
    check(
      "wrong phone number caught",
      first.onPage?.napOnPage.phoneMatches === false,
      `saw ${JSON.stringify(first.onPage?.napOnPage.phonesSeen)}`,
    );
    check("address matched on page", first.onPage?.napOnPage.addressFound === true);
    check("missing LocalBusiness schema detected", first.onPage?.jsonLd.hasLocalBusiness === false);
    check("broken JSON-LD detected", (first.onPage?.jsonLd.parseErrors ?? 0) === 1);
    check("missing alt text counted", first.onPage?.images.missingAlt === 1);
    check("internal vs external links split", first.onPage?.links.internal === 1 && first.onPage?.links.external === 1);
    check("sitemap absence detected", first.onPage?.hasSitemap === false);
    check("robots.txt found", first.onPage?.hasRobotsTxt === true);

    check("citation sweep ran", first.citations !== null);
    check("citation sweep found listings", (first.citations?.listedCount ?? 0) > 0);
    check("citation sweep flagged an inconsistency", (first.citations?.inconsistencies ?? 0) > 0);

    check("review signals computed", first.reviews !== null);
    check("pack median computed", (first.reviews?.packMedianReviews ?? 0) > 0);
    check("no velocity on the first run", first.reviews?.velocity === null);

    check("backlinks disabled cleanly", first.backlinks?.enabled === false);

    check("scores computed", first.scores.overall > 0 && first.scores.overall <= 100);
    check("score components emitted", first.scores.components.length > 15);
    check("findings generated", first.issues.length > 5);
    check("critical findings present", first.issues.some((i) => i.severity === "critical"));

    const schemaJson = first.schema.replace(/<\/?script[^>]*>/g, "").trim();
    let parsedSchema: Record<string, unknown> | null = null;
    try {
      parsedSchema = JSON.parse(schemaJson) as Record<string, unknown>;
    } catch {
      parsedSchema = null;
    }
    check("generated schema is valid JSON", parsedSchema !== null);
    check("schema picked the Plumber type", parsedSchema?.["@type"] === "Plumber");
    check("schema parsed the opening hours", Array.isArray(parsedSchema?.openingHoursSpecification));
    check(
      "schema normalised the phone",
      (parsedSchema?.telephone as string | undefined) === "(512) 555-0142",
    );

    check("model step degraded gracefully", first.ai === null);
    check("warning recorded for the failed model step", first.warnings.length > 0);

    // --- entity consistency ------------------------------------------------
    check("entity report produced", first.entity !== null);
    check(
      "entity checked several facets",
      (first.entity?.checkedCount ?? 0) >= 3,
      `checked ${first.entity?.checkedCount}`,
    );
    check(
      "phone disagreement caught as an entity inconsistency",
      first.entity?.facets.find((f) => f.facet === "Phone number")?.consistent === false,
    );

    // --- AEO ---------------------------------------------------------------
    check("AEO report produced", first.aeo !== null);
    check(
      "intent-labelled query set built",
      (first.aeo?.queries.length ?? 0) >= 5 &&
        new Set(first.aeo?.queries.map((q) => q.intent)).size >= 3,
    );
    check("People Also Ask questions mined", (first.aeo?.questions ?? []).some((q) => q.source === "people-also-ask"));
    check(
      "covered question detected via its heading",
      (first.aeo?.questions ?? []).some((q) => q.covered && q.matchedHeading),
    );
    check("uncovered questions detected", (first.aeo?.questions ?? []).some((q) => !q.covered));
    check(
      "waffly opening flagged as not definitive",
      first.aeo?.readiness?.hasDefinitiveOpening === false,
    );
    check("question-shaped heading found", (first.aeo?.readiness?.questionHeadings.length ?? 0) === 1);

    // The whole point of the research pass: none of these should be mentioned.
    const allIssueText = first.issues
      .map((issue) => `${issue.title} ${issue.detail}`)
      .join(" ")
      .toLowerCase();
    check(
      "no FAQPage markup recommendation",
      !/add .{0,20}faq.{0,20}(schema|markup)|faqpage.{0,20}(recommend|add)/.test(allIssueText),
    );
    check("no speakable recommendation", !allIssueText.includes("speakable"));
    check("no llms.txt recommendation", !allIssueText.includes("llms.txt"));

    // --- AI visibility -----------------------------------------------------
    check("AI visibility ran on fixtures", first.aiVisibility?.enabled === true);
    check(
      "all four surfaces present",
      (first.aiVisibility?.surfaces.length ?? 0) === 4,
      `${first.aiVisibility?.surfaces.length} surfaces`,
    );
    check(
      "AI Overview sampled once, LLM surfaces three times",
      first.aiVisibility?.surfaces.find((s) => s.surface === "ai-overview")?.prompts[0]?.samples
        .length === 1 &&
        first.aiVisibility?.surfaces.find((s) => s.surface === "claude")?.prompts[0]?.samples
          .length === 3,
    );
    check(
      "mention rate is a rate, not a boolean",
      (first.aiVisibility?.surfaces ?? [])
        .filter((s) => s.surface !== "ai-overview" && s.mentionRate !== null)
        .some((s) => (s.mentionRate ?? 0) > 0 && (s.mentionRate ?? 0) < 1),
      JSON.stringify(first.aiVisibility?.surfaces.map((s) => [s.surface, s.mentionRate])),
    );
    check(
      "competitor share of voice computed",
      (first.aiVisibility?.surfaces ?? []).some((s) =>
        s.competitorShareOfVoice.some((entry) => entry.mentions > 0),
      ),
    );
    check(
      "cited third-party sources collected",
      (first.aiVisibility?.surfaces ?? []).some((s) =>
        s.topCitedDomains.some((d) => d.domain === "reddit.com"),
      ),
    );
    check(
      "branded prompt included in the sample set",
      (first.aiVisibility?.surfaces ?? []).some((s) =>
        s.prompts.some((prompt) => prompt.intent === "branded"),
      ),
    );

    // --- scoring -----------------------------------------------------------
    check("AEO pillar measured", first.scores.measured.aeo === true);
    check("AI visibility pillar measured", first.scores.measured.aiVisibility === true);
    check(
      "new pillars scored in range",
      first.scores.aeo >= 0 &&
        first.scores.aeo <= 100 &&
        first.scores.aiVisibility >= 0 &&
        first.scores.aiVisibility <= 100,
    );

    // --- corrected schema rules --------------------------------------------
    check(
      "required vs recommended schema fields split",
      Array.isArray(first.onPage?.jsonLd.missingRequiredFields) &&
        Array.isArray(first.onPage?.jsonLd.missingRecommendedFields),
    );

    const markdown = auditToMarkdown(first);
    check("markdown export produced", markdown.includes("# Local SEO audit — Ironclad Plumbing"));
    check("markdown includes the new sections", markdown.includes("## AI visibility") && markdown.includes("## Answer engines"));

    // --- fabricate history so velocity has something to compare against ----
    console.log("\n2. Second run against a back-dated snapshot (review velocity)\n");
    const db = getDb();
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
    db.prepare(
      `UPDATE competitor_snapshots SET created_at = ?, reviews = MAX(reviews - 25, 0) WHERE audit_id = ?`,
    ).run(thirtyDaysAgo, first.id);

    const second = await runAudit({ input, onProgress: () => {}, onWarning: () => {} });

    check("velocity computed on the second run", second.reviews?.velocity != null);
    check(
      "velocity measured ~30 days",
      Math.abs((second.reviews?.velocity?.daysElapsed ?? 0) - 30) < 1,
      `got ${second.reviews?.velocity?.daysElapsed}`,
    );
    check(
      "velocity found a +25 delta",
      second.reviews?.velocity?.entries.every((entry) => entry.delta === 25) === true,
      JSON.stringify(second.reviews?.velocity?.entries.map((e) => e.delta)),
    );

    const rows = db.prepare(`SELECT COUNT(*) AS n FROM audits`).get() as { n: number };
    check("both audits persisted", rows.n === 2, `found ${rows.n}`);

    const { getAudit, listAudits } = await import("../lib/db");
    check("audit round-trips through the database", getAudit(second.id)?.input.name === "Ironclad Plumbing");
    check("history lists newest first", listAudits(10)[0]?.id === second.id);

    // --- no website: the on-page pillars must persist as NULL, not 0 --------
    console.log("\n3. Run without a website (unmeasured pillars)\n");
    const { website: _omitted, ...withoutSite } = input;
    const third = await runAudit({ input: withoutSite, onProgress: () => {}, onWarning: () => {} });

    check("crawl skipped", third.onPage === null);
    check("on-page reported as unmeasured", third.scores.measured.onPage === false);
    check("off-page still measured", third.scores.measured.offPage === true);
    // Without a page every question is trivially uncovered, so scoring AEO here
    // would report 0 — a failing grade for something never checked.
    check("AEO reported as unmeasured without a crawl", third.scores.measured.aeo === false);
    check("AEO score not reported as a failing zero", third.scores.aeo === 0 && !third.scores.measured.aeo);
    check("AI visibility still measured without a crawl", third.scores.measured.aiVisibility === true);
    check(
      "overall renormalised over measured pillars only",
      third.scores.overall > 0,
      `got ${third.scores.overall}`,
    );
    check(
      "saved without a NOT NULL failure",
      !third.warnings.some((w) => w.includes("Could not save")),
      third.warnings.join(" | "),
    );

    const stored = db
      .prepare(`SELECT on_page, off_page FROM audits WHERE id = ?`)
      .get(third.id) as { on_page: number | null; off_page: number | null } | undefined;
    check("unmeasured pillar stored as NULL", stored?.on_page === null);
    check("measured pillar stored as a number", typeof stored?.off_page === "number");

    // --- migration from the old NOT NULL schema ----------------------------
    console.log("\n4. Migrating a database created by an older version\n");
    const legacyPath = "data/smoke-legacy.db";
    rmSync(legacyPath, { force: true });

    const BetterSqlite = (await import("better-sqlite3")).default;
    const legacy = new BetterSqlite(legacyPath);
    legacy.exec(`
      CREATE TABLE audits (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL, business_name TEXT NOT NULL,
        city TEXT NOT NULL, keyword TEXT NOT NULL, website TEXT,
        overall INTEGER NOT NULL, on_page INTEGER NOT NULL, local_score INTEGER NOT NULL,
        gmb_score INTEGER NOT NULL, off_page INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE competitor_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        audit_id TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, keyword TEXT NOT NULL, city TEXT NOT NULL,
        name TEXT NOT NULL, place_id TEXT, position INTEGER, rating REAL,
        reviews INTEGER, is_you INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO audits
        (id, created_at, business_name, city, keyword, website,
         overall, on_page, local_score, gmb_score, off_page, payload)
      VALUES
        ('old-1','2026-01-01T00:00:00Z','Ironclad Plumbing','Austin','emergency plumber',
         NULL, 55, 50, 60, 45, 40, '{}');
      INSERT INTO competitor_snapshots
        (audit_id, created_at, keyword, city, name, reviews, is_you)
        VALUES ('old-1','2026-01-01T00:00:00Z','emergency plumber','Austin','Rival Co',120,0);
    `);
    legacy.close();

    // Point the module at the legacy file and reopen; getDb() migrates on open.
    const { closeDb } = await import("../lib/db");
    closeDb();
    process.env.DATABASE_PATH = legacyPath;
    const migrated = getDb();

    const info = migrated.prepare(`PRAGMA table_info(audits)`).all() as {
      name: string;
      notnull: number;
    }[];
    check(
      "NOT NULL dropped from pillar columns",
      info
        .filter((c) => ["on_page", "local_score", "gmb_score", "off_page"].includes(c.name))
        .every((c) => c.notnull === 0),
    );

    const keptAudits = migrated.prepare(`SELECT COUNT(*) AS n FROM audits`).get() as { n: number };
    const keptSnapshots = migrated.prepare(`SELECT COUNT(*) AS n FROM competitor_snapshots`).get() as {
      n: number;
    };
    check("existing audits preserved", keptAudits.n === 1, `found ${keptAudits.n}`);
    check(
      "velocity snapshots survived the table rebuild",
      keptSnapshots.n === 1,
      `found ${keptSnapshots.n} — a cascade delete would have wiped these`,
    );

    const fkOn = migrated.pragma("foreign_keys", { simple: true });
    check("foreign keys re-enabled after migration", fkOn === 1, `got ${fkOn}`);

    migrated
      .prepare(
        `INSERT INTO audits (id, created_at, business_name, city, keyword, overall, on_page, payload)
         VALUES ('new-1', '2026-02-01T00:00:00Z', 'X', 'Austin', 'k', 50, NULL, '{}')`,
      )
      .run();
    check("migrated table accepts NULL pillars", true);
    closeDb();
    rmSync(legacyPath, { force: true });
    rmSync(`${legacyPath}-wal`, { force: true });
    rmSync(`${legacyPath}-shm`, { force: true });
  } finally {
    server.close();
  }

  console.log(
    failures === 0
      ? "\nAll checks passed.\n"
      : `\n${failures} check(s) failed.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

void main();
