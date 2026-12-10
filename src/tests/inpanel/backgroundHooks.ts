// The in-panel runner's side of background's DEV-only test hooks - see
// src/managers/shared/backgroundTestHooksApi.ts for what they are and why.
// Each function sends one hook message and turns a failed reply into a throw,
// so a step that uses one fails with background's own reason.

import {
  BACKGROUND_TEST_HOOK_ACTION,
  BackgroundTestHookRequest,
  BackgroundTestHookResponse,
  TestGateNameType,
} from '../../managers/shared/backgroundTestHooksApi';
import { WindowAssociationBackup } from '../../managers/shared/tabAssociationsApi';

// Longer than any hook takes, waitForGate's own timeout aside (added on top).
// Without a limit, a message background never answers would leave the case
// (and the panel's Running... state) waiting forever.
const HOOK_REPLY_TIMEOUT_MS = 5000;

// Hooks that do the same thing when they arrive twice, so a message that got
// no reply can be sent again. The first message after the worker was stopped
// from chrome://serviceworker-internals has twice gone unanswered (E.6, then
// the "reset" of the next run), and a second message is a fresh delivery.
// failNextCall and broadcast are left out: if the first one did arrive and
// only its reply was lost, a second would arm two failures or send twice.
const RETRYABLE_OPS = new Set<BackgroundTestHookRequest['op']>([
  'armGate',
  'releaseGate',
  'reset',
  'getWorkerStartId',
  'hasShortcutListener',
  'readTabAssociationBackup',
]);

/** One send, failing after `limitMs` without a reply. */
async function sendHookOnce(request: BackgroundTestHookRequest, limitMs: number): Promise<BackgroundTestHookResponse | undefined>
{
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) =>
  {
    timer = setTimeout(
      () => reject(new Error(`test hook "${request.op}" got no reply within ${limitMs}ms - background did not answer`)),
      limitMs
    );
  });

  try
  {
    return await Promise.race([
      chrome.runtime.sendMessage({ action: BACKGROUND_TEST_HOOK_ACTION, request }) as Promise<BackgroundTestHookResponse | undefined>,
      timeout,
    ]);
  }
  finally
  {
    clearTimeout(timer);
  }
}

async function sendHook(request: BackgroundTestHookRequest): Promise<unknown>
{
  const limitMs = HOOK_REPLY_TIMEOUT_MS + (request.op === 'waitForGate' ? request.timeoutMs : 0);

  let response: BackgroundTestHookResponse | undefined;
  try
  {
    response = await sendHookOnce(request, limitMs);
  }
  catch (firstError)
  {
    if (!RETRYABLE_OPS.has(request.op)) throw firstError;

    // One more try; the error says it was the second attempt
    if (import.meta.env.DEV)
    {
      console.log(`[TestRunner] test hook "${request.op}" got no reply, sending it again`);
    }
    try
    {
      response = await sendHookOnce(request, limitMs);
    }
    catch (secondError)
    {
      throw new Error(`${secondError instanceof Error ? secondError.message : String(secondError)} (sent twice)`);
    }
  }

  if (!response) throw new Error(`test hook "${request.op}" got no reply - is this a debug build?`);
  if (!response.ok) throw new Error(`test hook "${request.op}" failed: ${response.error}`);
  return response.value;
}

/** Make background hold the next arrival at `gate` until releaseGate. */
export async function armGate(gate: TestGateNameType): Promise<void>
{
  await sendHook({ op: 'armGate', gate });
}

/** Wait until background is held at `gate`; throws if nothing arrives in time. */
export async function waitForGate(gate: TestGateNameType, timeoutMs: number): Promise<void>
{
  const held = await sendHook({ op: 'waitForGate', gate, timeoutMs });
  if (held !== true) throw new Error(`background never reached gate "${gate}" within ${timeoutMs}ms`);
}

export async function releaseGate(gate: TestGateNameType): Promise<void>
{
  await sendHook({ op: 'releaseGate', gate });
}

/** Make the next routed call to managerId.method fail as if the manager had thrown. */
export async function failNextCall(managerId: string, method: string): Promise<void>
{
  await sendHook({ op: 'failNextCall', managerId, method });
}

/**
 * Have background send `message` to every extension context. A sidebar's own
 * sendMessage never reaches its own listeners, so a case that needs this panel
 * to receive a particular broadcast has to ask background to send it.
 */
export async function broadcastFromBackground(message: Record<string, unknown>): Promise<void>
{
  await sendHook({ op: 'broadcast', message });
}

/** Empty one window's live associations but keep its backup, as a browser restart would. */
export async function forgetTabAssociationSession(windowId: number): Promise<void>
{
  await sendHook({ op: 'forgetTabAssociationSession', windowId });
}

/** Run TabAssociationManager's startup restore now, and wait for it to finish. */
export async function runTabAssociationRestore(): Promise<void>
{
  await sendHook({ op: 'runTabAssociationRestore' });
}

/** One window's association backup, after every backup write queued before this call. */
export async function readTabAssociationBackup(windowId: number): Promise<WindowAssociationBackup>
{
  return await sendHook({ op: 'readTabAssociationBackup', windowId }) as WindowAssociationBackup;
}

/** Whether background has a chrome.commands.onCommand listener, so a real key press would reach handleCommand. */
export async function hasShortcutListener(): Promise<boolean>
{
  return await sendHook({ op: 'hasShortcutListener' }) === true;
}

/**
 * The id background picked when its service worker last started. Two reads
 * return the same id unless the worker stopped and started again in between.
 */
export async function getWorkerStartId(): Promise<string>
{
  return await sendHook({ op: 'getWorkerStartId' }) as string;
}

/**
 * Have background record its memory usage sample: now (the Memory Usage
 * dialog's "Record Now"), or with onlyIfDue only when the last one is over an
 * hour old (the sidebars' hourly timer).
 */
export async function recordBackgroundMemoryUsage(onlyIfDue = false): Promise<void>
{
  await sendHook({ op: 'recordMemoryUsage', onlyIfDue });
}

/** Release every gate and drop every armed failure, so one case can't leak into the next. */
export async function resetBackgroundTestHooks(): Promise<void>
{
  await sendHook({ op: 'reset' });
}
