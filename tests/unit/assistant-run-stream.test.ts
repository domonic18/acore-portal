import { AIMessageChunk } from "@langchain/core/messages";
import type { DeepAgent } from "deepagents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAssistantRunStream } from "@/server/services/assistant/run";

/**
 * 助手流式执行的服务端收尾契约(与 tests/integration/assistant-run 互补,
 * 这里不起真 agent / 真库):推理静默期的心跳注释帧、客户端中止后 finish 必达
 * (审计 / 用量 / 会话台账靠 done 落账,断开不能让它们静默漏记)。
 */

type Step = ["messages", [AIMessageChunk]] | (() => Promise<void>);

/** 假 agent:按脚本吐事件,函数步可把流停住(模拟推理模型长时间无可见输出) */
function fakeAgent(steps: Step[]): DeepAgent {
  return {
    async stream() {
      return (async function* () {
        for (const step of steps) {
          if (typeof step === "function") await step();
          else yield step;
        }
      })();
    },
  } as unknown as DeepAgent;
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const chunk = (text: string) => new AIMessageChunk({ content: text, id: `id-${text}` });

describe("createAssistantRunStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("当模型两段输出之间静默超过心跳间隔时应在流上看到 : ping 注释帧且 stats.ok 为 true", async () => {
    const agent = fakeAgent([["messages", [chunk("a")]], () => sleep(25_000), ["messages", [chunk("b")]]]);
    const { stream, done } = createAssistantRunStream(agent, { threadId: "t-heartbeat" });
    const textPromise = readStream(stream);

    await vi.advanceTimersByTimeAsync(25_000);
    const text = await textPromise;
    const { stats } = await done;

    // 25s 静默期落在 10s / 20s 两个心跳点上
    expect(text.match(/: ping\n\n/g)?.length).toBe(2);
    expect(text).toContain('event: metadata');
    expect(text).toContain('"content":"a"');
    expect(text).toContain('"content":"b"');
    expect(text.trimEnd().endsWith('event: end\ndata: []')).toBe(true);
    expect(stats.ok).toBe(true);
    expect(stats.aborted).toBe(false);
  });

  it("当客户端中途断开(流被 cancel + signal abort)时应在 agent 仍吐事件后 done 仍落定且不发 error 帧", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const agent = fakeAgent([["messages", [chunk("a")]], () => gate, ["messages", [chunk("b")]]]);
    const controller = new AbortController();
    const { stream, done } = createAssistantRunStream(
      agent,
      { threadId: "t-abort" },
      { signal: controller.signal },
    );

    // 读到首帧(metadata)后模拟停止按钮:abort + 底层流被 cancel,之后 enqueue 必抛
    const reader = stream.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("metadata");
    controller.abort();
    await reader.cancel();
    release();

    const { stats, durationMs } = await done;
    expect(stats.aborted).toBe(true);
    expect(stats.ok).toBe(false);
    expect(durationMs).toBeGreaterThanOrEqual(0);
  });

  it("当请求进入前 signal 已 abort 时应直接以 end 收尾(aborted=true、ok=false、无 error 帧)", async () => {
    const agent = fakeAgent([["messages", [chunk("a")]]]);
    const controller = new AbortController();
    controller.abort();
    const { stream, done } = createAssistantRunStream(
      agent,
      { threadId: "t-abort-early" },
      { signal: controller.signal },
    );

    const text = await readStream(stream);
    const { stats } = await done;

    expect(text).toContain("metadata");
    expect(text).not.toContain("event: error");
    expect(text).not.toContain('"content":"a"');
    expect(text.trimEnd().endsWith('event: end\ndata: []')).toBe(true);
    expect(stats.aborted).toBe(true);
    expect(stats.ok).toBe(false);
  });
});
