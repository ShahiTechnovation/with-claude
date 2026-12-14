/**
 * THE PUBLIC KEYS NIGHTLY BACKUPS ARE ENCRYPTED TO.
 *
 * Public halves only. Each private half is generated and kept offline by the
 * person who holds it (`docs/runbook-backups.md`, "Keys"), and never enters
 * this repository, Vercel or a chat. Every backup can be opened by any ONE of
 * the keys listed when it was written.
 *
 * While this list is empty, `/api/cron/db-backup` refuses to run (503) rather
 * than store anything unencrypted.
 *
 * To add a key: `npx tsx db/backup/cli.ts keygen --out <path outside the
 * repo>`, then paste the PEM it prints here as a new entry, with a comment
 * naming the holder and the date. Removing a key only stops NEW backups being
 * readable by it; older ones stay encrypted to it until retention drops them.
 */
export const BACKUP_RECIPIENTS: readonly string[] = [
  // Vishal, key id 30ca709bdc09be7c, generated 2026-12-14.
  [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VuAyEAn81QdNI59jgqN3heei5M1V2N34287HVqD9QmkkcomUw=',
    '-----END PUBLIC KEY-----',
  ].join('\n'),
];
