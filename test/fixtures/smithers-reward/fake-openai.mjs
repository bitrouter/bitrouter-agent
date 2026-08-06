/* global process */
import { createServer } from 'node:http';

const port = Number(process.env.FAKE_OPENAI_PORT ?? 45990);
let sequence = 0;
const server = createServer((request, response) => {
  if (request.method !== 'POST') {
    response.writeHead(404).end();
    return;
  }
  process.stdout.write(`${request.method} ${request.url}\n`);
  let raw = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => {
    raw += chunk;
  });
  request.on('end', () => {
    const body = JSON.parse(raw);
    sequence += 1;
    const payload = {
      id: `chatcmpl-local-${sequence}`,
      object: 'chat.completion',
      created: 1_700_000_000,
      model: body.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '{"answer":"ok"}' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    };
    if (body.stream === true) {
      const first = {
        id: payload.id,
        object: 'chat.completion.chunk',
        created: payload.created,
        model: payload.model,
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: '{"answer":"ok"}' },
            finish_reason: null,
          },
        ],
      };
      const last = {
        id: payload.id,
        object: 'chat.completion.chunk',
        created: payload.created,
        model: payload.model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: payload.usage,
      };
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });
      response.end(
        `data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`,
      );
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`fake OpenAI listening on 127.0.0.1:${port}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
