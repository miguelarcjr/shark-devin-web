import fs from 'node:fs';
import path from 'node:path';
import { ProcessManager } from 'shark-sdk/tools';

export interface BrowserVerificationResult {
  ran: boolean;
  ok: boolean;
  summary: string;
  consoleErrors: string[];
  networkErrors: string[];
  screenshotPath?: string;
}

export async function runBrowserVerifier(opts: {
  sessionId: string;
  worktreeDir: string;
  startCmd?: string | null;
  targetUrl?: string | null;
  artifactsDir: string;
}): Promise<BrowserVerificationResult> {
  if (!opts.targetUrl) {
    return { ran: false, ok: true, summary: 'Browser URL not configured; Gate 3 skipped.', consoleErrors: [], networkErrors: [] };
  }

  const manager = ProcessManager.getInstance();
  let procId: string | undefined;

  try {
    if (opts.startCmd?.trim()) {
      const proc = await manager.spawn(opts.startCmd.trim(), {
        sessionId: `${opts.sessionId}:browser`,
        cwd: opts.worktreeDir,
        notifyOnComplete: false
      });
      procId = proc.id;
    }

    // Wait up to 20s for HTTP endpoint readiness
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(opts.targetUrl, { signal: AbortSignal.timeout(1000) });
        if (res.status < 500) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!ready) {
      return {
        ran: true,
        ok: false,
        summary: `Target URL ${opts.targetUrl} did not become reachable within 20s.`,
        consoleErrors: [],
        networkErrors: [`Unreachable: ${opts.targetUrl}`]
      };
    }

    // Optional Playwright runtime check if installed globally/locally
    try {
      const pwName = 'playwright';
      const pw: any = await import(/* webpackIgnore: true */ pwName).catch(() => null);
      if (pw?.chromium) {
        const browser = await pw.chromium.launch({ headless: true });
        try {
          const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
          const consoleErrors: string[] = [];
          const networkErrors: string[] = [];
          page.on('console', (msg: any) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text());
          });
          page.on('response', (res: any) => {
            if (res.status() >= 400) networkErrors.push(`${res.status()} ${res.url()}`);
          });
          await page.goto(opts.targetUrl, { waitUntil: 'networkidle', timeout: 15_000 });
          fs.mkdirSync(opts.artifactsDir, { recursive: true });
          const screenshotPath = path.join(opts.artifactsDir, 'preview.png');
          await page.screenshot({ path: screenshotPath });
          const ok = consoleErrors.length === 0 && networkErrors.length === 0;
          return {
            ran: true,
            ok,
            summary: ok ? `Browser Verifier PASSED on ${opts.targetUrl}` : `Browser Verifier caught ${consoleErrors.length} console + ${networkErrors.length} HTTP errors.`,
            consoleErrors,
            networkErrors,
            screenshotPath
          };
        } finally {
          await browser.close();
        }
      }
    } catch {}

    // Lightweight HTTP smoke fallback when Playwright is not installed
    const res = await fetch(opts.targetUrl, { signal: AbortSignal.timeout(5000) });
    return {
      ran: true,
      ok: res.ok,
      summary: res.ok
        ? `HTTP smoke check PASSED (${res.status}) on ${opts.targetUrl}`
        : `HTTP smoke check FAILED (${res.status}) on ${opts.targetUrl}`,
      consoleErrors: [],
      networkErrors: res.ok ? [] : [`HTTP ${res.status} ${opts.targetUrl}`]
    };
  } finally {
    if (procId) {
      await manager.kill(procId).catch(() => {});
    }
  }
}
