/**
 * SELF-PUBLICATION.
 *
 * The change this whole phase exists for. Until now a public record reached
 * the website because an editor approved it and then published it —
 * `admin/src/server/publishing.ts` enforces that, and its rule map
 * deliberately makes `published` reachable only from `approved`.
 *
 * That rule is still correct for the curated archive and is untouched. This is
 * a second, narrower path that applies to member-owned rows only.
 *
 * ── WHY NOT REUSE `transitionContent()` ──────────────────────────────────
 *
 * Because its map is a governance statement, not an implementation detail:
 * "a record gets onto the website because a person approved it and then a
 * person published it, and there is no third way in". Making member profiles
 * flow through it would require adding `draft → published`, which would also
 * open that door for all 72 legacy builders and every project, story and
 * event. One shortcut for one entity type would become a shortcut for
 * everything.
 *
 * So there are two publish paths, and the thing that keeps them apart is a
 * column: this one refuses any row that is not `owner_member_id = <caller>`.
 * A member cannot reach a legacy record and an editor's queue does not fill up
 * with member profiles.
 *
 * ── THE TRANSACTION IS THE POINT ─────────────────────────────────────────
 *
 * Audit row and content change together, or neither — the same rule both
 * existing state machines follow, for the same reason. A profile that went
 * public with nothing accounting for it is exactly what the log exists to make
 * impossible.
 *
 * ── WHEN IT ACTUALLY BECOMES VISIBLE ─────────────────────────────────────
 *
 * After the next rebuild. `/builders/[slug]`, `/builders/`, the sitemap and
 * the search index are all built ahead of time from the prebuild's snapshot,
 * so publishing asks for a rebuild (`requestRebuild()`, never urgent) and the
 * profile shows when that build is promoted. If the limiter holds the request
 * back, it rides the next rebuild of any kind, the nightly one at the latest.
 *
 * The authenticated `/me` view reads Neon directly and is always immediate.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../../../db/schema';
import type { Member } from '../auth/member';
import { canPublish } from '../auth/member';
import { requestRebuild, type RebuildOptions, type RebuildOutcome } from '../rebuild';
import { isPlaceholderUsername } from './username';
import { projectToBuilder, type ProfileRow } from './profile';
import { changedFields } from './projects';

type AnyDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export type PublishFailure =
  | { ok: false; status: 403; error: string }
  | { ok: false; status: 409; error: string }
  | { ok: false; status: 422; error: string; field?: string };

export type PublishResult =
  | {
      ok: true;
      slug: string;
      builderId: string;
      created: boolean;
      auditId: string;
      /** What the rebuild limiter did. Absent when asking for a rebuild failed outright. */
      rebuild?: RebuildOutcome;
      /**
       * The public profile already said all of this: nothing a visitor can see
       * changed, so no rebuild was asked for.
       */
      unchanged?: true;
    }
  | PublishFailure;

/**
 * What a profile needs before it can be public.
 *
 * Deliberately short. A thin profile is honest — the existing builder page
 * already says plainly what a record is missing rather than padding it — so
 * this asks only for the things a page cannot render without: a handle that
 * somebody chose, a name to print, and a city, because `builders.city_id` is
 * NOT NULL and the atlas is what the site is organised around.
 */
export function missingForPublish(profile: ProfileRow): string[] {
  const name =
    profile.displayName?.trim() ||
    [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim();

  return [
    isPlaceholderUsername(profile.username) && 'a username',
    !name && 'a name',
    !profile.cityId && 'a city',
    !profile.primaryRole && 'a role',
  ].filter(Boolean) as string[];
}

/**
 * Publish, or update, the caller's own public profile.
 *
 * Three cases, and the difference between them is the safety property:
 *
 *   1. the member owns a builder row already (they claimed one, or published
 *      before) — the projection updates the fields it is allowed to
 *   2. no row, and the username is free — a new `source = 'user'` row
 *   3. anything else — refused
 *
 * Case 1 is where claiming pays off: the row keeps its verified name, its
 * roles, its ambassador link and its event credits, because
 * `projectToBuilder()` does not return those keys for a legacy row.
 */
export async function publishProfile(
  member: Member,
  db: AnyDatabase,
  /**
   * Injected by the tests. Production asks the rebuild limiter; a member's
   * publish is never urgent, and counts against that member's share of the day.
   */
  deploy: (options: RebuildOptions) => Promise<unknown> = (options) =>
    requestRebuild(options, { db }),
): Promise<PublishResult> {
  if (!canPublish(member)) {
    return { ok: false, status: 403, error: 'This account cannot publish right now.' };
  }

  const [profile] = (await db
    .select()
    .from(schema.memberProfiles)
    .where(eq(schema.memberProfiles.memberId, member.id))) as ProfileRow[];

  if (!profile) return { ok: false, status: 409, error: 'There is no profile to publish.' };

  const missing = missingForPublish(profile);
  if (missing.length > 0) {
    return {
      ok: false,
      status: 422,
      error: `Your passport still needs ${missing.join(', ')}.`,
    };
  }

  const [owned] = await db
    .select({
      id: schema.builders.id,
      slug: schema.builders.slug,
      source: schema.builders.source,
      // What a publish may write, as it is now, to tell an update from a repeat.
      name: schema.builders.name,
      bio: schema.builders.bio,
      role: schema.builders.role,
      cityId: schema.builders.cityId,
      imageId: schema.builders.imageId,
      status: schema.builders.status,
    })
    .from(schema.builders)
    .where(eq(schema.builders.ownerMemberId, member.id));

  const result = await db.transaction(async (tx) => {
    let finalBuilderId: string;
    let finalSlug: string;
    let finalCreated: boolean;
    let finalAuditId: string;
    /**
     * Whether anything a visitor can see changed. "Update public profile"
     * pressed again with nothing edited writes the same row: it must not ask
     * for a rebuild (each one reads the whole record from the database), and
     * it must not move `updated_at`, which the account area compares with the
     * website's copy to say "Live" or "Updating".
     */
    let changed = true;

    if (owned) {
      // ── Case 1: a row this member already owns ──────────────────────
      const patch = projectToBuilder(profile, owned.source);
      const { updatedAt: _stamp, ...projected } = patch;
      changed = owned.status !== 'published' || changedFields(owned, projected).length > 0;

      const [audit] = await tx
        .insert(schema.auditLog)
        .values({
          actorMemberId: member.id,
          action: 'member.profile.published',
          entityType: 'builder',
          entityId: owned.id,
          fromStatus: 'published',
          toStatus: 'published',
          after: patch as Record<string, unknown>,
          note: `Profile update published by its owner (source=${owned.source}).`,
        })
        .returning({ id: schema.auditLog.id });

      // Nothing to write when the row already says all of it.
      if (changed) {
        await tx
          .update(schema.builders)
          .set({ ...patch, status: 'published' })
          .where(
            // OWNERSHIP IN THE WHERE CLAUSE, not only in the check above. Even
            // if something upstream were wrong, this statement cannot touch a
            // row belonging to somebody else.
            and(eq(schema.builders.id, owned.id), eq(schema.builders.ownerMemberId, member.id)),
          );
      }

      finalBuilderId = owned.id;
      finalSlug = owned.slug;
      finalCreated = false;
      finalAuditId = audit.id;
    } else {
      // ── Case 2: a new row, named by the username ────────────────────────
      const name =
        profile.displayName?.trim() ||
        [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim();

      const [created] = await tx
        .insert(schema.builders)
        .values({
          /**
           * SLUG INVARIANT (Phase I): the slug is set from username at first
           * publication and is NEVER updated on re-publish. This is intentional:
           * /builders/{slug} is the member's permanent public URL, and public
           * URLs must not break when a member changes their username. The
           * username is their login handle; the builder slug is their public
           * identity. See projectToBuilder() — it deliberately omits 'slug'
           * from its update projection so re-publishes cannot change the URL.
           */
          slug: profile.username,
          name,
          cityId: profile.cityId!,
          role: profile.primaryRole ?? 'Builder',
          // NO ROLES ARE ASSIGNED HERE. `roles` stays empty for the same reason
          // the promotion path leaves it empty: it is curated, and the database
          // would refuse `ambassador` outright. Nobody arrives at standing
          // through a form.
          bio: profile.bio ?? null,
          imageId: profile.avatarMediaId ?? null,
          status: 'published',
          source: 'user',
          ownerMemberId: member.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning({ id: schema.builders.id, slug: schema.builders.slug });

      const [audit] = await tx
        .insert(schema.auditLog)
        .values({
          actorMemberId: member.id,
          action: 'member.profile.published',
          entityType: 'builder',
          entityId: created.id,
          fromStatus: null,
          toStatus: 'published',
          note: 'Builder Passport published by its owner. Self-service, no editorial review.',
        })
        .returning({ id: schema.auditLog.id });

      finalBuilderId = created.id;
      finalSlug = created.slug;
      finalCreated = true;
      finalAuditId = audit.id;
    }

    // ── A staged portrait becomes public with the profile ───────────────
    if (profile.avatarMediaId) {
      const published = await tx
        .update(schema.media)
        .set({ status: 'published', updatedAt: new Date() })
        .where(
          and(
            eq(schema.media.id, profile.avatarMediaId),
            eq(schema.media.ownerMemberId, member.id),
            eq(schema.media.status, 'staged'),
          ),
        )
        .returning({ id: schema.media.id });
      // A portrait that was staged is public from here on.
      if (published.length > 0) changed = true;
    }

    // ── Update publication timestamp atomically ──────────────────────────
    await tx
      .update(schema.memberProfiles)
      .set({ publishedAt: sql`now()`, updatedAt: new Date() })
      .where(eq(schema.memberProfiles.memberId, member.id));

    // ── Backfill project attribution ──────────────────────────────────────
    // The member might have published projects before they published their
    // Builder Passport. Now that they have one, they should get credit.
    const uncreditedProjects = await tx
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.ownerMemberId, member.id),
          eq(schema.projects.publicationStatus, 'published'),
        ),
      );

    if (uncreditedProjects.length > 0) {
      const credited = await tx
        .insert(schema.projectBuilders)
        .values(
          uncreditedProjects.map((p) => ({
            projectId: p.id,
            builderId: finalBuilderId,
            position: 0,
          })),
        )
        .onConflictDoNothing()
        .returning({ projectId: schema.projectBuilders.projectId });
      // A project that gained its credit shows it on its page.
      if (credited.length > 0) changed = true;
    }

    return {
      slug: finalSlug,
      builderId: finalBuilderId,
      created: finalCreated,
      auditId: finalAuditId,
      changed,
    };
  });

  const { changed, ...published } = result;
  // The public profile already said all of this: no rebuild, and the caller is told.
  if (!changed) return { ok: true, ...published, unchanged: true };

  // Outside the transaction, and its failure is not this call's failure.
  let rebuild: RebuildOutcome | undefined;
  try {
    const asked = await deploy({ member: member.id });
    if (asked && typeof asked === 'object' && 'triggered' in asked) {
      rebuild = asked as RebuildOutcome;
    }
  } catch (error) {
    console.error('[publish] the rebuild could not be asked for:', error);
  }

  return { ok: true, ...published, ...(rebuild ? { rebuild } : {}) };
}

/** The builder row this member owns, if any. */
export async function ownedBuilder(
  member: Member,
  db: AnyDatabase,
): Promise<{ id: string; slug: string; name: string; source: string } | null> {
  const [row] = await db
    .select({
      id: schema.builders.id,
      slug: schema.builders.slug,
      name: schema.builders.name,
      source: schema.builders.source,
    })
    .from(schema.builders)
    .where(eq(schema.builders.ownerMemberId, member.id));
  return row ?? null;
}

/** Unclaimed builder rows, for the claim UI. Never used to infer ownership. */
export async function isClaimable(builderId: string, db: AnyDatabase): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.builders.id })
    .from(schema.builders)
    .where(and(eq(schema.builders.id, builderId), isNull(schema.builders.ownerMemberId)));
  return Boolean(row);
}
