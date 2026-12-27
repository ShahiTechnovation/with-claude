/**
 * IS THIS CALL FROM OUR OWN GITHUB WORKFLOW?
 *
 * `.github/workflows/nightly-check.yml` calls `/api/cron/nightly-check/` from
 * GitHub's side. It holds no secret: only the repository's owner can add one,
 * and it does not need one. GitHub gives a job a short-lived token, signed by
 * GitHub, that says which workflow file on which branch is running. This checks
 * the signature against GitHub's published keys and accepts exactly that file
 * on `main`, so a fork, another branch or another workflow gets a 401.
 *
 * The token is good for a few minutes and for this address only (`aud`). It is
 * never logged.
 *
 * If the repository is renamed or moves to another owner, `NIGHTLY_WORKFLOW`
 * changes with it. Until then the workflow fails, and GitHub emails whoever set
 * its schedule.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

const ISSUER = 'https://token.actions.githubusercontent.com';
export const NIGHTLY_CHECK_URL = 'https://www.withclaude.in/api/cron/nightly-check/';
export const NIGHTLY_WORKFLOW =
  'ShahiTechnovation/with-claude/.github/workflows/nightly-check.yml@refs/heads/main';

let githubKeys: JWTVerifyGetKey | undefined;

export async function isNightlyWorkflow(authorization: string | null): Promise<boolean> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
  if (token.split('.').length !== 3) return false;
  githubKeys ??= createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
  try {
    const { payload } = await jwtVerify(token, githubKeys, {
      issuer: ISSUER,
      audience: NIGHTLY_CHECK_URL,
      algorithms: ['RS256'],
    });
    return payload.workflow_ref === NIGHTLY_WORKFLOW;
  } catch {
    return false;
  }
}
