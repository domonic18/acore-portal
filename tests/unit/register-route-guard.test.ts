import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getConfigMock, throttleMock, registerMock, captchaMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  throttleMock: vi.fn(),
  registerMock: vi.fn(),
  captchaMock: vi.fn(),
}));

vi.mock("@/lib/config", () => ({ getConfig: getConfigMock }));
vi.mock("@/server/services/shared/client-ip", () => ({ getClientIp: async () => "203.0.113.9" }));
vi.mock("@/server/services/shared/ip-throttle", () => ({
  throttleByClientIp: throttleMock,
}));
vi.mock("@/server/services/auth/register", () => ({ registerAccount: registerMock }));
vi.mock("@/lib/captcha/tencent", () => ({ verifyCaptcha: captchaMock }));

import { POST } from "@/app/api/auth/register/route";

/**
 * 注册总闸(低调模式,2026-12-23):security.registerEnabled=false 时
 * 注册接口一律 403 REGISTRATION_DISABLED,且排在限速 / 人机校验 / 注册服务之前——
 * 已关闭的入口不为任何后续环节消耗预算或触达游戏库。
 */
function post() {
  return new NextRequest("http://localhost/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "lowprofile",
      email: "lowprofile@test.local",
    }),
  });
}

function configWith(registerEnabled: boolean) {
  return {
    app: { url: "http://localhost:3000" },
    security: { registerEnabled, registerIpMaxPerHour: 10 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  throttleMock.mockResolvedValue({ allowed: true });
  captchaMock.mockResolvedValue({ ok: true });
  registerMock.mockResolvedValue({ ok: true });
});

describe("POST /api/auth/register 注册总闸", () => {
  it("registerEnabled=false → 403 REGISTRATION_DISABLED,限速 / 人机校验 / 注册服务均不被调用", async () => {
    getConfigMock.mockResolvedValue(configWith(false));

    const res = await POST(post());

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "REGISTRATION_DISABLED", message: "注册暂未开放。" },
    });
    expect(throttleMock).not.toHaveBeenCalled();
    expect(captchaMock).not.toHaveBeenCalled();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("registerEnabled=true → 照常进入限速与注册链路(202 受理)", async () => {
    getConfigMock.mockResolvedValue(configWith(true));

    const res = await POST(post());

    expect(res.status).toBe(202);
    expect(throttleMock).toHaveBeenCalledTimes(1);
    expect(registerMock).toHaveBeenCalledTimes(1);
  });
});
