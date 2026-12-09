import { prisma } from '../server/lib/prisma.js';

/** Read-only recovery sweep count used by Netlify's minute scheduler. */
export async function countReadyAgentRunsForNetlify(): Promise<number> {
  if (process.env.RYANAI_NETLIFY_SERVER !== 'true') {
    throw new Error('Netlify AgentRun recovery is available only in the Netlify runtime.');
  }
  const rows = await prisma.$queryRaw<Array<{ count: bigint | number }>>`
    SELECT COUNT(*)::bigint AS count
      FROM public.agent_runs
     WHERE queue_type = 'reasoning'
       AND approval_status = 'approved'
       AND (
         (status = 'running' AND lease_expires_at <= NOW() AND attempts >= max_attempts)
         OR (
           cancel_requested_at IS NULL
           AND (
             plan_snapshot IS NULL
             OR (
               approved_plan_hash = plan_hash
               AND approved_commit_sha = base_commit_sha
               AND approved_diff_hash = proposed_diff_hash
             )
           )
           AND (
             (status = 'queued' AND next_attempt_at <= NOW())
             OR (
               status = 'running'
               AND lease_expires_at <= NOW()
               AND attempts < max_attempts
               AND next_attempt_at <= NOW()
             )
           )
         )
       )
  `;
  return Number(rows[0]?.count ?? 0);
}
