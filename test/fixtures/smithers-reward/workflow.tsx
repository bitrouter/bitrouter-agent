/** @jsxImportSource smithers-orchestrator */
import path from 'node:path';
import { createSmithers } from 'smithers-orchestrator';
import { z } from 'zod/v4';
import { createBitRouterSmithersAgent } from '@bitrouter/agent/smithers';

const input = z.object({ token: z.string() });
const result = z.object({ answer: z.literal('ok') });
const { Workflow, Task, smithers, outputs } = createSmithers(
  { input, result },
  {
    dbPath:
      process.env.SMITHERS_DB_PATH ??
      path.join(process.cwd(), '.smithers', 'reward-e2e.db'),
  },
);
const agent = createBitRouterSmithersAgent({
  workflowId: 'bitrouter-reward-e2e',
  model: '@smithers',
});

export default smithers((ctx) => (
  <Workflow name="bitrouter-reward-e2e">
    <Task id="answer" output={outputs.result} agent={agent} retries={0}>
      {`Return JSON with answer="ok". Case token: ${ctx.input.token}`}
    </Task>
  </Workflow>
));
