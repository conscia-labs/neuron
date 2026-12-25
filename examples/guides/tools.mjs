// Guide: neuron's tools in an agent.
//
// `tools` answers remember, recall and forget as plain definitions: a name, a description, a JSON schema and a handler.
// Map them to the format your agent framework uses. This file maps them to the OpenAI function-calling format and runs
// the calls a model makes. The scope is fixed when the tools are made and is never something the model fills in.
import { NeuronError, tools } from "@conscia-labs/neuron";

/** The definitions to send with a chat request, and a function that runs one tool call the model made. */
export function memoryTools(deps, { scope, thread }) {
  const made = tools(deps, { scope, ref: thread });
  return {
    definitions: made.map(tool => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })),
    /** Answers the text to send back to the model as the tool's result. */
    async run({ name, arguments: input }) {
      const tool = made.find(tool => tool.name === name);
      if (!tool) return JSON.stringify({ error: `there is no tool ${name}` });
      try { return JSON.stringify(await tool.handler(JSON.parse(input))); }
      catch (error) {
        // A wrong input is the model's to correct, so it is told what was wrong. Anything else is yours to handle.
        if (error instanceof SyntaxError || (error instanceof NeuronError && error.kind === "input")) return JSON.stringify({ error: error.message });
        throw error;
      }
    },
  };
}
