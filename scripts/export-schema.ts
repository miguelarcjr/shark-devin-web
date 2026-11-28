import { getStackSpotAgentTemplates } from '../src/kernel/stackspot-schemas';

const args = process.argv.slice(2);
const roleArg = args.find((a) => !a.startsWith('-')) || 'agent';
const minified = args.includes('--minified') || args.includes('-m');
const promptOnly = args.includes('--prompt') || args.includes('-p');

const templates = getStackSpotAgentTemplates();
const target = roleArg === 'worker' || roleArg === 'subagent' ? templates.worker : templates.agent;

if (promptOnly) {
  console.log(target.systemPrompt);
} else {
  console.log(minified ? target.schemaMinifiedJson : target.schemaJson);
}
