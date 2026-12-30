import { describe, expect, it, vi } from "vitest";
import { isSmtpImplicitTlsPort } from "@/constants/mail";
import { getTransporter } from "@/lib/mail";

const { createTransportMock, getConfigMock } = vi.hoisted(() => ({
  createTransportMock: vi.fn(),
  getConfigMock: vi.fn(),
}));

vi.mock("nodemailer", () => ({ default: { createTransport: createTransportMock } }));
vi.mock("@/lib/config", () => ({ getConfig: getConfigMock }));

type TransportOptions = { host: string; port: number; secure: boolean };

const SMTP_BASE = {
  host: "smtp.portal.example",
  user: "mailer",
  password: "fixture-only",
  from: "no-reply@portal.example",
};

/** 按给定端口取传输器,回传 nodemailer 最近一次收到的连接参数 */
async function transportFor(port: number): Promise<TransportOptions> {
  createTransportMock.mockReturnValue({ close: vi.fn() });
  getConfigMock.mockResolvedValue({ smtp: { ...SMTP_BASE, port } });
  await getTransporter();
  return createTransportMock.mock.calls.at(-1)?.[0] as TransportOptions;
}

/**
 * 端口 465 被主机出网策略封禁时,同一服务商的备用隐式 TLS 端口是 994——
 * 两者必须同等对待(secure=true),否则 994 会以明文 EHLO 撞上 TLS 握手而挂起。
 */
describe("SMTP 传输器的 TLS 判定", () => {
  it.each([465, 994])("端口 %i:隐式 TLS(连接即握手)", async (port) => {
    expect(isSmtpImplicitTlsPort(port)).toBe(true);
    const options = await transportFor(port);
    expect(options.secure).toBe(true);
    expect(options.port).toBe(port);
    expect(options.host).toBe(SMTP_BASE.host);
  });

  it.each([25, 587, 1025])("端口 %i:明文连接(是否升级 STARTTLS 由服务器决定)", async (port) => {
    expect(isSmtpImplicitTlsPort(port)).toBe(false);
    const options = await transportFor(port);
    expect(options.secure).toBe(false);
  });

  it("同一配置复用连接对象;配置变更才重建并关闭旧连接", async () => {
    // 传输器是模块级单例:用前序用例没出现过的端口,保证本次一定会新建连接
    const close = vi.fn();
    createTransportMock.mockReturnValue({ close });
    getConfigMock.mockResolvedValue({ smtp: { ...SMTP_BASE, port: 2525 } });

    const first = await getTransporter();
    const built = createTransportMock.mock.calls.length;
    const second = await getTransporter();
    expect(createTransportMock.mock.calls.length).toBe(built);
    expect(second).toBe(first);
    expect(close).not.toHaveBeenCalled();

    await transportFor(994);
    expect(createTransportMock.mock.calls.length).toBe(built + 1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
