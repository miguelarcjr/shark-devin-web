import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  SharkAgent,
  SharkTracer,
  StackSpotProvider,
  TokenStorage,
  ToolRegistry,
  defineTool
} from 'shark-sdk';
import { PlatformDB } from '../src/kernel/db';
import { runStructuredTurn } from '../src/kernel/deepwiki';
import {
  SHARK_DEVIN_AGENT_SCHEMA,
  SHARK_DEVIN_WORKER_SCHEMA,
  getStackSpotAgentTemplates
} from '../src/kernel/stackspot-schemas';
import {
  createConcurrencyLimitedProvider,
  createPlatformProvider,
  getDecryptedAiProviderCredentials,
  getEffectiveAiProviderSettings,
  isStackSpotProvider,
  saveAiProviderCredentials,
  tagAsStackSpotProvider
} from '../src/kernel/provider-factory';

function assertStrictSchemaRecursive(node: any, trail = 'root'): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertStrictSchemaRecursive(item, `${trail}[${idx}]`));
    return;
  }

  const isObjectNode =
    node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object'));

  if (isObjectNode && node.properties && typeof node.properties === 'object') {
    assert.equal(node.additionalProperties, false, `Expected additionalProperties:false at ${trail}`);
    const propKeys = Object.keys(node.properties);
    assert.ok(Array.isArray(node.required), `Expected required array at ${trail}`);
    for (const key of propKeys) {
      assert.ok(node.required.includes(key), `Property '${key}' missing from required at ${trail}`);
      assertStrictSchemaRecursive(node.properties[key], `${trail}.properties.${key}`);
    }
  }

  if (Array.isArray(node.anyOf)) {
    node.anyOf.forEach((branch: any, idx: number) =>
      assertStrictSchemaRecursive(branch, `${trail}.anyOf[${idx}]`)
    );
  }
  if (node.items) {
    assertStrictSchemaRecursive(node.items, `${trail}.items`);
  }
}

test('StackSpot strict schemas satisfy Draft-07 strict constraints and stay compact', () => {
  assertStrictSchemaRecursive(SHARK_DEVIN_AGENT_SCHEMA, 'agent');
  assertStrictSchemaRecursive(SHARK_DEVIN_WORKER_SCHEMA, 'worker');

  const agentTypes: string[] = SHARK_DEVIN_AGENT_SCHEMA.properties.action.anyOf.map((b: any) => {
    assert.equal(b.properties.type.enum.length, 1);
    return b.properties.type.enum[0];
  });
  const expectedAgentTypes = [
    'wiki_toc',
    'wiki_read',
    'symbol_resolve',
    'code_slice',
    'code_search',
    'git_log',
    'write_file',
    'write_files_batch',
    'search_replace',
    'run_repo_tests',
    'run_command',
    'process',
    'tool_call',
    'talk_with_user',
    'complete_task'
  ];
  assert.deepEqual(agentTypes, expectedAgentTypes);

  const workerTypes: string[] = SHARK_DEVIN_WORKER_SCHEMA.properties.action.anyOf.map((b: any) => {
    assert.equal(b.properties.type.enum.length, 1);
    return b.properties.type.enum[0];
  });
  const expectedWorkerTypes = [
    'wiki_toc',
    'wiki_read',
    'symbol_resolve',
    'code_slice',
    'code_search',
    'git_log',
    'submit_wiki_page',
    'tool_call',
    'complete_task'
  ];
  assert.deepEqual(workerTypes, expectedWorkerTypes);

  const templates = getStackSpotAgentTemplates();
  assert.ok(templates.agent.systemPrompt.length > 100);
  assert.ok(templates.worker.systemPrompt.length > 100);
  assert.equal(JSON.parse(templates.agent.schemaMinifiedJson).properties.action.anyOf.length, 15);
  assert.equal(JSON.parse(templates.worker.schemaMinifiedJson).properties.action.anyOf.length, 9);

  const agentMinLen = JSON.stringify(SHARK_DEVIN_AGENT_SCHEMA).length;
  const workerMinLen = JSON.stringify(SHARK_DEVIN_WORKER_SCHEMA).length;
  const agentPrettyLen = JSON.stringify(SHARK_DEVIN_AGENT_SCHEMA, null, 2).length;
  const workerPrettyLen = JSON.stringify(SHARK_DEVIN_WORKER_SCHEMA, null, 2).length;

  assert.ok(agentMinLen <= 5800, `Agent minified schema too large: ${agentMinLen}`);
  assert.ok(workerMinLen <= 3800, `Worker minified schema too large: ${workerMinLen}`);
  assert.ok(agentPrettyLen <= 15000, `Agent pretty schema too large: ${agentPrettyLen}`);
  assert.ok(workerPrettyLen <= 9500, `Worker pretty schema too large: ${workerPrettyLen}`);
});

test('ToolRegistry.execute accepts null for optional Zod properties', async () => {
  const registry = new ToolRegistry([
    defineTool({
      name: 'code_slice',
      description: 'Read slice',
      schema: z.object({
        repo: z.string().optional(),
        path: z.string(),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional()
      }),
      execute: async (args) => `${args.repo ?? 'single'}:${args.path}:${args.startLine ?? 1}`
    })
  ]);

  const res = await registry.execute(
    'code_slice',
    { repo: null, path: 'src/index.ts', startLine: null, endLine: null },
    { projectRoot: process.cwd(), sessionId: 's1', emitOutbound: () => {} }
  );
  assert.equal(res.success, true);
  assert.equal(res.output, 'single:src/index.ts:1');
});

test('SharkAgent unwraps tool_call bridge into registered tool execution', async () => {
  let calledArgs: any = null;
  const mockProvider = {
    async streamChat(_prompt: string) {
      if (!calledArgs) {
        return {
          thought: 'Using dynamic tool via tool_call',
          action: {
            type: 'tool_call',
            args: { name: 'submit_custom', arguments: JSON.stringify({ ok: true, count: 3 }) }
          },
          actions: [
            {
              type: 'tool_call',
              args: { name: 'submit_custom', arguments: JSON.stringify({ ok: true, count: 3 }) }
            }
          ],
          summary: 'Submitting custom result'
        };
      }
      return {
        thought: 'Done',
        action: { type: 'complete_task', args: { summary: 'Finished' } },
        actions: [{ type: 'complete_task', args: { summary: 'Finished' } }],
        summary: 'Finished'
      };
    }
  };

  const agent = new SharkAgent({
    name: 'test-unwrap',
    provider: mockProvider,
    loadDiskHooks: false,
    skipMemorySnapshot: true,
    tools: [
      defineTool({
        name: 'submit_custom',
        description: 'Custom submit',
        schema: z.object({ ok: z.boolean(), count: z.number() }),
        execute: async (args) => {
          calledArgs = args;
          return 'Recorded';
        }
      })
    ],
    maxIterations: 4
  });

  const events: string[] = [];
  for await (const ev of agent.stream('Run custom submit')) {
    events.push(ev.type);
  }
  assert.deepEqual(calledArgs, { ok: true, count: 3 });
  assert.ok(events.includes('tool_progress'));
  assert.ok(events.includes('turn_completed'));
});

test('runStructuredTurn injects tool_call submit protocol for StackSpot and captures output', async () => {
  let capturedSystemPrompt = '';
  const mockStackSpotProvider = tagAsStackSpotProvider({
    async streamChat(_prompt: string, opts: any) {
      capturedSystemPrompt = opts.systemPrompt || '';
      const planPayload = {
        modeAction: 'build',
        selectedRepos: ['app'],
        ignoredRepos: [],
        rationale: 'Update helper',
        waves: [
          {
            waveIndex: 1,
            repo: 'app',
            objective: 'Add greet',
            targetFiles: ['src/index.ts']
          }
        ]
      };
      return {
        thought: 'Submitting wave plan via tool_call',
        action: {
          type: 'tool_call',
          args: { name: 'submit_wave_plan', arguments: JSON.stringify(planPayload) }
        },
        actions: [
          {
            type: 'tool_call',
            args: { name: 'submit_wave_plan', arguments: JSON.stringify(planPayload) }
          }
        ],
        summary: 'Submitted wave plan'
      };
    }
  });

  const WaveSchema = z.object({
    modeAction: z.enum(['chat', 'plan', 'build']),
    selectedRepos: z.array(z.string()),
    ignoredRepos: z.array(z.string()),
    rationale: z.string(),
    waves: z.array(
      z.object({
        waveIndex: z.number().int(),
        repo: z.string(),
        objective: z.string(),
        targetFiles: z.array(z.string())
      })
    )
  });

  const res = await runStructuredTurn({
    name: 'test-wave0',
    systemPrompt: 'Plan the change.',
    prompt: 'Add greet',
    provider: mockStackSpotProvider,
    tracer: new SharkTracer({ exporters: [] }),
    submitToolName: 'submit_wave_plan',
    schema: WaveSchema,
    fallback: {
      modeAction: 'chat',
      selectedRepos: [],
      ignoredRepos: [],
      rationale: 'fallback',
      waves: []
    }
  });

  assert.ok(capturedSystemPrompt.includes('[STACKSPOT STRUCTURED SUBMIT PROTOCOL]'));
  assert.ok(capturedSystemPrompt.includes('submit_wave_plan'));
  assert.equal(res.data.modeAction, 'build');
  assert.equal(res.data.waves.length, 1);
  assert.equal(res.data.waves[0].repo, 'app');
});

test('DB ai_provider override switches provider and selects agent vs worker IDs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-ss-db-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new PlatformDB(dbPath);
  try {
    db.setSetting('ai_provider', {
      provider: 'stackspot',
      stackspot: {
        realm: 'test-realm',
        agentId: 'AGENT_MAIN_123',
        workerAgentId: 'AGENT_WORKER_456',
        agentVersion: '1',
        workerAgentVersion: '2',
        useServerConversation: false,
        maxConcurrency: 2
      }
    });

    const eff = getEffectiveAiProviderSettings(db);
    assert.equal(eff.provider, 'stackspot');
    assert.equal(eff.stackspot.realm, 'test-realm');
    assert.equal(eff.stackspot.agentId, 'AGENT_MAIN_123');
    assert.equal(eff.stackspot.workerAgentId, 'AGENT_WORKER_456');

    const agentProv = createPlatformProvider({ db, role: 'agent' });
    const workerProv = createPlatformProvider({ db, role: 'worker' });
    assert.equal(isStackSpotProvider(agentProv), true);
    assert.equal(isStackSpotProvider(workerProv), true);

    db.setSetting('ai_provider', { provider: 'openai-compatible', stackspot: eff.stackspot });
    const openaiEff = getEffectiveAiProviderSettings(db);
    assert.equal(openaiEff.provider, 'openai-compatible');
    const openaiProv = createPlatformProvider({ db, role: 'agent' });
    assert.equal(isStackSpotProvider(openaiProv), false);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Provider credentials are AES-256-GCM encrypted in DB and isolated from shell secret env', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-ss-credstore-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const keyPath = path.join(tmpDir, '.secret.key');
  const db = new PlatformDB(dbPath, keyPath);
  try {
    db.setSetting('ai_provider', {
      provider: 'stackspot',
      stackspot: {
        realm: 'fresh-user-realm',
        agentId: 'AGENT_FRESH',
        workerAgentId: '',
        agentVersion: '',
        workerAgentVersion: '',
        useServerConversation: false,
        maxConcurrency: 2
      }
    });

    const plainClientId = 'client_id_abc123456789';
    const plainClientKey = 'super_secret_stackspot_key_xyz';
    saveAiProviderCredentials(db, {
      stackspot: { clientId: plainClientId, clientKey: plainClientKey }
    });

    // Stored raw JSON must be encrypted and must not contain plaintext secrets
    const rawStored = JSON.stringify(db.getSetting('ai_provider_credentials', {}));
    assert.ok(!rawStored.includes(plainClientId), 'Client ID leaked in plaintext');
    assert.ok(!rawStored.includes(plainClientKey), 'Client Key leaked in plaintext');

    // Isolated from terminal runner env
    const runnerEnv = db.getDecryptedSecretEnv();
    assert.equal(Object.values(runnerEnv).includes(plainClientKey), false);

    const eff = getEffectiveAiProviderSettings(db);
    assert.equal(eff.stackspotAuth.configured, true);
    assert.equal(eff.stackspotAuth.hasSavedCredentials, true);
    assert.equal(eff.stackspotAuth.maskedClientId, 'clie••••6789');

    const dec = getDecryptedAiProviderCredentials(db);
    assert.equal(dec.stackspot.clientId, plainClientId);
    assert.equal(dec.stackspot.clientKey, plainClientKey);

    const prov = createPlatformProvider({ db, role: 'agent' });
    assert.equal(isStackSpotProvider(prov), true);

    saveAiProviderCredentials(db, { stackspot: { clear: true } });
    const clearedDec = getDecryptedAiProviderCredentials(db);
    assert.equal(clearedDec.stackspot.clientId, undefined);
    assert.equal(clearedDec.stackspot.clientKey, undefined);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Concurrency limiter caps simultaneous active calls', async () => {
  let inFlight = 0;
  let maxObserved = 0;
  const fakeProvider = {
    async streamChat() {
      inFlight++;
      maxObserved = Math.max(maxObserved, inFlight);
      await new Promise((r) => setTimeout(r, 40));
      inFlight--;
      return {
        thought: 'ok',
        action: { type: 'complete_task', args: { summary: 'done' } },
        actions: [{ type: 'complete_task', args: { summary: 'done' } }],
        summary: 'done'
      };
    }
  };

  const limited = createConcurrencyLimitedProvider(fakeProvider, 2);
  await Promise.all([
    limited.streamChat('1', {}),
    limited.streamChat('2', {}),
    limited.streamChat('3', {}),
    limited.streamChat('4', {})
  ]);
  assert.equal(maxObserved, 2);
});

test('StackSpotProvider sends SYSTEM INSTRUCTIONS on turn 1 even when SharkAgent provides conversationId', async () => {
  const capturedBodies: any[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      capturedBodies.push({ url: req.url, body: JSON.parse(raw) });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const payload = JSON.stringify({
        thought: 'Answering directly',
        action: { type: 'talk_with_user', args: { content: 'Olá do mock StackSpot!' } },
        summary: 'Respondido via mock StackSpot.'
      });
      res.write(`data: ${JSON.stringify({ message: payload, conversation_id: 'srv-conv-99' })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const tmpCredsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-ss-creds-'));
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (input: any, init?: any) => {
    const urlStr = typeof input === 'string' ? input : input.url;
    const rewritten = urlStr.replace('https://genai-inference-app.stackspot.com', `http://127.0.0.1:${addr.port}`);
    return origFetch(rewritten, init);
  }) as typeof fetch;

  try {
    const provider = new StackSpotProvider({
      realm: 'mock-realm',
      agentId: 'MOCK_AGENT_ID',
      accessToken: 'mock-jwt-token',
      useServerConversation: true,
      tokenStorage: new TokenStorage(tmpCredsDir)
    });

    const res1 = await provider.streamChat('Pergunta 1', {
      conversationId: 'session_local_123',
      systemPrompt: 'CUSTOM SYSTEM INSTRUCTIONS TEST'
    });
    assert.equal(res1.action?.type, 'talk_with_user');
    assert.ok(capturedBodies[0].body.user_prompt.includes('SYSTEM INSTRUCTIONS:'));
    assert.ok(capturedBodies[0].body.user_prompt.includes('CUSTOM SYSTEM INSTRUCTIONS TEST'));
    assert.equal(capturedBodies[0].body.conversation_id, undefined);

    await provider.streamChat('Pergunta 2', {
      conversationId: 'session_local_123',
      systemPrompt: 'CUSTOM SYSTEM INSTRUCTIONS TEST'
    });
    assert.equal(capturedBodies[1].body.conversation_id, 'srv-conv-99');
  } finally {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpCredsDir, { recursive: true, force: true });
  }
});
