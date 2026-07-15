import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

// Complex call-site: multi-step planning that justifies a frontier model.
export async function plan(goal: string) {
  const res = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 4096,
    messages: [
      { role: 'user', content: `Devise a detailed multi-step plan for: ${goal}` },
    ],
  });
  return res.content;
}
