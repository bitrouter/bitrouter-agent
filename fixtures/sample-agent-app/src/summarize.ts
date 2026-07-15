import OpenAI from 'openai';

const client = new OpenAI();

// Routine call-site: cheap summarization that does not need a frontier model.
export async function summarize(text: string): Promise<string | null> {
  const res = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: `Summarize the following:\n${text}` }],
  });
  return res.choices[0]?.message.content ?? null;
}
