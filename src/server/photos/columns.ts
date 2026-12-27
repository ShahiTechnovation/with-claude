/**
 * THE COLUMNS OF MIGRATION 0023 THAT THE PHOTO CODE USES, KEPT OUT OF `db/schema.ts`.
 *
 * Drizzle names every column it knows in a whole-row select and in every insert. Declared on the
 * shared `media` table, these would stop the site build and member uploads on a database that
 * does not have them yet. So until 0023 has been applied in production, this file is the only
 * one that names them: without them a read gives null, and a write checks `hasPhotoColumns`.
 *
 * Once it has been applied, move them into `media` in `db/schema.ts` and delete this file.
 */
import { sql } from 'drizzle-orm';
import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { media } from '../../../db/schema';

/** Whether 0023 has been applied here. Its last column stands for all four. */
export const hasPhotoColumns = sql<boolean>`exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'media' and column_name = 'consent_confirmed_at'
)`;

/** Who ticked the consent box and when, for writing. */
export const consentRecord = pgTable('media', {
  id: uuid('id').primaryKey(),
  confirmedBy: uuid('consent_confirmed_by'),
  confirmedAt: timestamp('consent_confirmed_at', { withTimezone: true }),
});

/**
 * The same two, for reading. The row is read as JSON, where a column that does not exist is null
 * instead of an error.
 */
export const consentConfirmedBy = sql<
  string | null
>`(to_jsonb(${media}) ->> 'consent_confirmed_by')::uuid`;
export const consentConfirmedAt = sql<string | null>`to_jsonb(${media}) ->> 'consent_confirmed_at'`;
