/** @jsxImportSource smithers-orchestrator */
import path from 'node:path';
import { stepCountIs } from 'ai';
import { createSmithers, tools } from 'smithers-orchestrator';
import { z } from 'zod/v4';
import { createBitRouterSmithersAgent } from '@bitrouter/agent/smithers';
import {
  captureDiff,
  implementPrompt,
  prepareRepo,
  scoreCandidate,
  toScoreRow,
  type PublicInstance,
} from './harness';

const AGENT_TIMEOUT_MS = Number(
  process.env.SWEEVO_AGENT_TIMEOUT_MS ?? 1_800_000,
);

const input = z.looseObject({
  instance_id: z.string(),
  repo: z.string(),
  base_commit: z.string(),
  image: z.string(),
  problem_statement: z.string(),
  start_version: z.string().optional(),
  end_version: z.string().optional(),
});
const summary = z.object({
  summary: z.string().default(''),
  filesChanged: z.array(z.string()).default([]),
});
const prepare = z.object({
  workdir: z.string(),
  baseCommit: z.string(),
  headLine: z.string(),
});
const diff = z.object({
  patch: z.string(),
  changedFiles: z.number(),
  insertions: z.number(),
  deletions: z.number(),
});
const score = z.object({
  instance_id: z.string(),
  repo: z.string(),
  image: z.string(),
  log_parser: z.string(),
  test_cmds: z.string(),
  resolved: z.number(),
  fix_rate_pct: z.number(),
  f2p_total: z.number(),
  f2p_passed: z.number(),
  p2p_total: z.number(),
  p2p_passed: z.number(),
  all_p2p_pass: z.boolean(),
  candidate_applied: z.boolean(),
  testpatch_applied: z.boolean(),
  timed_out: z.boolean(),
  duration_s: z.number(),
  parsed_test_count: z.number(),
  f2p_status: z.record(z.string(), z.string()).default({}),
  p2p_failures: z.record(z.string(), z.string()).default({}),
});

const { Workflow, Task, Sequence, smithers, outputs } = createSmithers(
  { input, prepare, summary, diff, score },
  {
    dbPath:
      process.env.SMITHERS_DB_PATH ??
      path.join(process.cwd(), '.smithers', 'swe-evo-bitrouter.db'),
  },
);
const agent = createBitRouterSmithersAgent({
  workflowId: 'swe-evo-bitrouter',
  model: '@smithers',
  agentOptions: {
    tools,
    stopWhen: stepCountIs(40),
    maxOutputTokens: 8192,
  },
});

export default smithers(
  (ctx) => {
    const instance = ctx.input as PublicInstance;
    return (
      <Workflow name="swe-evo-bitrouter">
        <Sequence>
          <Task id="prepare" output={outputs.prepare}>
            {() => prepareRepo(instance)}
          </Task>
          <Task
            id="implement"
            output={outputs.summary}
            agent={agent}
            timeoutMs={AGENT_TIMEOUT_MS}
            heartbeatTimeoutMs={900_000}
            retries={0}
          >
            {implementPrompt(instance)}
          </Task>
          <Task id="diff" output={outputs.diff}>
            {() => captureDiff(instance)}
          </Task>
          <Task id="score" output={outputs.score}>
            {() =>
              toScoreRow(
                scoreCandidate(
                  instance.instance_id,
                  captureDiff(instance).patch,
                ),
              )
            }
          </Task>
        </Sequence>
      </Workflow>
    );
  },
  { output: outputs.score },
);
