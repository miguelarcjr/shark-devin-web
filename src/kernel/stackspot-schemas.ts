export interface StackSpotAgentTemplate {
  id: 'agent' | 'worker';
  name: string;
  roleLabel: string;
  description: string;
  usedIn: string[];
  schemaJson: string;
  schemaMinifiedJson: string;
  schemaCharCount: number;
  schemaPrettyCharCount: number;
  systemPrompt: string;
}

function strictObject(properties: Record<string, any>, nullable = false): Record<string, any> {
  return {
    type: nullable ? ['object', 'null'] : 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false
  };
}

function defineStrictAction(type: string, argsProperties: Record<string, any>): Record<string, any> {
  return strictObject({
    type: { type: 'string', enum: [type] },
    args: strictObject(argsProperties)
  });
}

const READ_NAVIGATION_ACTIONS: Record<string, any>[] = [
  defineStrictAction('wiki_toc', {
    repo: { type: 'string' }
  }),
  defineStrictAction('wiki_read', {
    repo: { type: 'string' },
    page: { type: 'string' }
  }),
  defineStrictAction('symbol_resolve', {
    query: { type: 'string' },
    repo: { type: ['string', 'null'] },
    path: { type: ['string', 'null'] },
    line: { type: ['number', 'null'] },
    includeReferences: { type: ['boolean', 'null'] }
  }),
  defineStrictAction('code_search', {
    query: { type: 'string' },
    repo: { type: ['string', 'null'] }
  }),
  defineStrictAction('git_log', {
    repo: { type: 'string' },
    path: { type: ['string', 'null'] },
    limit: { type: ['number', 'null'] }
  })
];

export const SHARK_DEVIN_AGENT_ACTION_SCHEMAS: Record<string, any>[] = [
  ...READ_NAVIGATION_ACTIONS.slice(0, 3),
  defineStrictAction('code_slice', {
    repo: { type: 'string' },
    path: { type: 'string' },
    startLine: { type: ['number', 'null'] },
    endLine: { type: ['number', 'null'] }
  }),
  ...READ_NAVIGATION_ACTIONS.slice(3),
  defineStrictAction('write_file', {
    path: { type: 'string' },
    content: { type: 'string' }
  }),
  defineStrictAction('write_files_batch', {
    files: {
      type: 'array',
      items: strictObject({
        path: { type: 'string' },
        content: { type: 'string' }
      })
    }
  }),
  defineStrictAction('search_replace', {
    path: { type: 'string' },
    search: { type: 'string' },
    replace: { type: 'string' },
    replaceAll: { type: ['boolean', 'null'] }
  }),
  defineStrictAction('run_repo_tests', {}),
  defineStrictAction('run_command', {
    command: { type: 'string' },
    background: { type: ['boolean', 'null'] },
    timeoutSeconds: { type: ['number', 'null'] }
  }),
  defineStrictAction('process', {
    action: { type: 'string', enum: ['list', 'poll', 'log', 'kill'] },
    processId: { type: ['string', 'null'] },
    lines: { type: ['number', 'null'] }
  }),
  defineStrictAction('tool_call', {
    name: { type: 'string' },
    arguments: { type: ['string', 'null'] }
  }),
  defineStrictAction('talk_with_user', {
    content: { type: 'string' }
  }),
  defineStrictAction('complete_task', {
    summary: { type: 'string' }
  })
];

export const SHARK_DEVIN_WORKER_ACTION_SCHEMAS: Record<string, any>[] = [
  ...READ_NAVIGATION_ACTIONS.slice(0, 3),
  defineStrictAction('code_slice', {
    repo: { type: ['string', 'null'] },
    path: { type: 'string' },
    startLine: { type: ['number', 'null'] },
    endLine: { type: ['number', 'null'] }
  }),
  ...READ_NAVIGATION_ACTIONS.slice(3),
  defineStrictAction('submit_wiki_page', {
    contentMarkdown: { type: 'string' },
    coveredSymbols: { type: 'array', items: { type: 'string' } }
  }),
  defineStrictAction('tool_call', {
    name: { type: 'string' },
    arguments: { type: ['string', 'null'] }
  }),
  defineStrictAction('complete_task', {
    summary: { type: 'string' }
  })
];

function buildEnvelopeSchema(title: string, actionBranches: Record<string, any>[]): Record<string, any> {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title,
    type: 'object',
    properties: {
      thought: {
        type: ['string', 'null'],
        description: 'Raciocínio conciso antes da ação.'
      },
      action: {
        type: 'object',
        description: 'Ação e parâmetros.',
        anyOf: actionBranches
      },
      summary: {
        type: 'string',
        description: 'Resumo curto de 1 frase.'
      }
    },
    required: ['thought', 'action', 'summary'],
    additionalProperties: false
  };
}

export const SHARK_DEVIN_AGENT_SCHEMA = buildEnvelopeSchema(
  'SharkDevinAgentResponse',
  SHARK_DEVIN_AGENT_ACTION_SCHEMAS
);

export const SHARK_DEVIN_WORKER_SCHEMA = buildEnvelopeSchema(
  'SharkDevinWorkerResponse',
  SHARK_DEVIN_WORKER_ACTION_SCHEMAS
);

export const SHARK_DEVIN_AGENT_SYSTEM_PROMPT = `Você é o Shark Devin Agent, o agente principal de engenharia de software autônoma da plataforma Shark.

REGRAS CRÍTICAS DE OPERAÇÃO:
1. Siga estritamente o bloco \`SYSTEM INSTRUCTIONS\` enviado na mensagem do usuário em cada turno — ele define seu papel exato naquela etapa (Ask Architect, Wave Planner ou Autonomous Builder), as ferramentas ativas e os critérios de conclusão.
2. Use as ações nativas do schema para leitura, edição e execução de código/comandos (\`wiki_toc\`, \`wiki_read\`, \`symbol_resolve\`, \`code_slice\`, \`code_search\`, \`git_log\`, \`write_file\`, \`write_files_batch\`, \`search_replace\`, \`run_repo_tests\`, \`run_command\`, \`process\`, \`talk_with_user\`, \`complete_task\`).
3. Para ferramentas de submissão estruturada (\`submit_ask_result\`, \`submit_wave_plan\`) ou ferramentas MCP dinâmicas listadas no turno, invoque via \`tool_call\` com \`{ "name": "<nome_da_tool>", "arguments": "<JSON string válido>" }\` obedecendo exatamente ao schema informado em \`SYSTEM INSTRUCTIONS\`.
4. Preencha campos opcionais não utilizados com \`null\` (o schema JSON de saída exige todas as chaves presentes).
5. Em modo de implementação, use caminhos relativos ao repositório ativo (nunca prefixo \`<repo>/\`), valide alterações com \`run_repo_tests\` e responda sempre no idioma do usuário.
6. NUNCA invente caminhos de arquivo, intervalos de linhas, diagnósticos ou resultados de testes não observados em tool calls.
7. Responda EXCLUSIVAMENTE com um objeto JSON válido aderente ao Schema de Saída cadastrado (sem texto solto ou blocos markdown fora do JSON).`;

export const SHARK_DEVIN_WORKER_SYSTEM_PROMPT = `Você é o Shark Devin Worker, subagente especializado da plataforma Shark para DeepWiki, pesquisa multi-turno (Deep Research) e auditoria de harness (Self-Audit).

REGRAS CRÍTICAS DE OPERAÇÃO:
1. Você é 100% SOMENTE LEITURA: nunca sugira modificações diretas no disco nem invente código não verificado.
2. Use as ações nativas para navegar (\`wiki_toc\`, \`wiki_read\`, \`symbol_resolve\`, \`code_slice\`, \`code_search\`, \`git_log\`) e \`submit_wiki_page\` ao gerar páginas Markdown completas da DeepWiki.
3. Para ferramentas de submissão estruturada (\`submit_wiki_outline\`, \`submit_repo_note\`, \`submit_deep_plan\`, \`submit_collector_findings\`, \`submit_gap_reflection\`, \`submit_audit_proposal\`) indicadas em \`SYSTEM INSTRUCTIONS\`, invoque via \`tool_call\` com \`{ "name": "<nome_da_tool>", "arguments": "<JSON string válido>" }\` seguindo exatamente o schema informado no turno.
4. Preencha campos opcionais não utilizados com \`null\` (ex.: \`repo: null\` em \`code_slice\` quando o repositório já estiver fixado no contexto do DeepWiki).
5. Preserve citações exatas no formato \`repoSlug/path:Lstart-Lend\` e símbolos canônicos \`repoSlug/path#Symbol\` observados nas leituras.
6. Responda EXCLUSIVAMENTE com um objeto JSON válido aderente ao Schema de Saída cadastrado (sem texto solto ou blocos markdown fora do JSON).`;

export function getStackSpotAgentTemplates(): {
  agent: StackSpotAgentTemplate;
  worker: StackSpotAgentTemplate;
} {
  const agentSchemaJson = JSON.stringify(SHARK_DEVIN_AGENT_SCHEMA, null, 2);
  const agentSchemaMin = JSON.stringify(SHARK_DEVIN_AGENT_SCHEMA);
  const workerSchemaJson = JSON.stringify(SHARK_DEVIN_WORKER_SCHEMA, null, 2);
  const workerSchemaMin = JSON.stringify(SHARK_DEVIN_WORKER_SCHEMA);

  return {
    agent: {
      id: 'agent',
      name: 'shark-devin-agent',
      roleLabel: 'Agente Principal (Agent ID)',
      description: 'Atende sessões Ask, planejamento de Waves (Wave 0), execução autônoma de código (Waves 1..N) e síntese final do Deep Research.',
      usedIn: ['Ask & Plan', 'Wave 0 Architect', 'Builder (Waves 1..N)', 'Deep Synthesis'],
      schemaJson: agentSchemaJson,
      schemaMinifiedJson: agentSchemaMin,
      schemaCharCount: agentSchemaMin.length,
      schemaPrettyCharCount: agentSchemaJson.length,
      systemPrompt: SHARK_DEVIN_AGENT_SYSTEM_PROMPT
    },
    worker: {
      id: 'worker',
      name: 'shark-devin-worker',
      roleLabel: 'Agente Worker (Worker / Subagent ID)',
      description: 'Executa tarefas de leitura, indexação e análise em lote: DeepWiki Map-Reduce, Deep Research Collectors/Reflector e Self-Audit.',
      usedIn: ['DeepWiki Outline/Map/Reduce', 'Deep Research Plan/Collectors', 'Gap Reflection', 'Self-Audit'],
      schemaJson: workerSchemaJson,
      schemaMinifiedJson: workerSchemaMin,
      schemaCharCount: workerSchemaMin.length,
      schemaPrettyCharCount: workerSchemaJson.length,
      systemPrompt: SHARK_DEVIN_WORKER_SYSTEM_PROMPT
    }
  };
}
