// The one thing every example needs from you: a model call. This one speaks the OpenAI chat format, which most services
// offer. neuron never sees the key or the service: it only gets this function.
export function modelFromEnv() {
  const { MODEL_URL, MODEL_NAME, MODEL_KEY } = process.env;
  if (!MODEL_URL || !MODEL_NAME) throw new Error("set MODEL_URL (ending in /chat/completions), MODEL_NAME and, when the service wants one, MODEL_KEY");
  return async ({ system, prompt, maxOutputTokens, signal }) => {
    const response = await fetch(MODEL_URL, {
      method: "POST", signal,
      headers: { "content-type": "application/json", ...(MODEL_KEY ? { authorization: `Bearer ${MODEL_KEY}` } : {}) },
      body: JSON.stringify({ model: MODEL_NAME, max_tokens: maxOutputTokens, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
    });
    if (!response.ok) throw new Error(`the model answered ${response.status}`);
    const { choices: [choice], usage } = await response.json();
    // Say when the answer was cut off, so neuron never stores half a text, and what it cost, so onEvent can count it.
    return { text: choice.message.content ?? "", truncated: choice.finish_reason === "length", ...(usage ? { usage: { input: usage.prompt_tokens, output: usage.completion_tokens } } : {}) };
  };
}
