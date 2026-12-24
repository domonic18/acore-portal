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
 * 注册总闸(低调模式,2026-12-23)+ 关闸期邀请码放行通道:
 * - 限速最先(未鉴权端点防 DB 放大,畸形请求体同样计数;关闸期也是无效码洪水第一道闸);
 * - 关闸且无码 → 403 REGISTRATION_DISABLED,人机校验/注册服务不被触达;
 * - 关闸凭码 → 人机校验先行(无效码与有效码都要先过人机验证,避免响应形态差异被当码值探针),
 *   invite_invalid 与关闸同码同文案,不区分原因防探测;
 * - 开闸期 invitation_code 兼容接收但忽略。
 */
function post(extra: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "lowprofile",
      email: "lowprofile@test.local",
      ...extra,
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

describe("POST /api/auth/register 注册总闸与邀请码放行", () => {
  it("关闸无码 → 403 REGISTRATION_DISABLED;限速先行,人机校验 / 注册服务不被调用", async () => {
    getConfigMock.mockResolvedValue(configWith(false));

    const res = await POST(post());

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "REGISTRATION_DISABLED", message: "注册暂未开放。" },
    });
    expect(throttleMock).toHaveBeenCalledTimes(1);
    expect(captchaMock).not.toHaveBeenCalled();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("限速不可用 → 503 失败关闭,后续环节不被触达", async () => {
    getConfigMock.mockResolvedValue(configWith(false));
    throttleMock.mockResolvedValue({ allowed: false, reason: "unavailable" });

    const res = await POST(post());

    expect(res.status).toBe(503);
    expect(captchaMock).not.toHaveBeenCalled();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("关闸凭码但 invite_invalid → 与关闸同码同文案 403;人机校验先于注册服务", async () => {
    getConfigMock.mockResolvedValue(configWith(false));
    registerMock.mockResolvedValue({ ok: false, reason: "invite_invalid" });

    const res = await POST(post({ invitation_code: "TMP-expired-code" }));

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "REGISTRATION_DISABLED", message: "注册暂未开放。" },
    });
    expect(captchaMock).toHaveBeenCalledTimes(1);
    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(captchaMock.mock.invocationCallOrder[0]!).toBeLessThan(
      registerMock.mock.invocationCallOrder[0]!,
    );
  });

  it("关闸凭有效码 → 注册服务收到 trim 后的 inviteCode,202 受理", async () => {
    getConfigMock.mockResolvedValue(configWith(false));

    const res = await POST(post({ invitation_code: "  TMP-XYZ123  " }));

    expect(res.status).toBe(202);
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({ inviteCode: "TMP-XYZ123" }),
      expect.objectContaining({ ip: "203.0.113.9" }),
    );
  });

  it("开闸期 invitation_code 兼容接收但忽略(inviteCode=undefined)", async () => {
    getConfigMock.mockResolvedValue(configWith(true));

    const res = await POST(post({ invitation_code: "TMP-anything" }));

    expect(res.status).toBe(202);
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({ inviteCode: undefined }),
      expect.anything(),
    );
  });
});
