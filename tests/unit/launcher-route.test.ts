import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/config", () => ({
  getConfig: async () => ({ app: { url: "https://portal.example" } }),
}));

import { GET } from "@/app/download/login.bat/route";
import { launcherBat } from "@/constants/launcher";

describe("登录器下载路由(/download/login.bat)", () => {
  it("当匿名 GET 时应返回真实登录器脚本并带附件下载头", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="login.bat"');
    const body = await res.text();
    expect(body).toBe(launcherBat("portal.example"));
    // 登录器脚本写入 realm 列表地址(真实值属产品配置,不入测试断言)
    expect(body).toContain("SET realmlist");
    expect(body).toContain("realmlist.wtf");
    expect(body).toContain("start wow.exe");
    expect(body.endsWith("goto end\n\n")).toBe(true);
    // 三条 realmlist 都只写配置里的主机名,不夹带其他主机
    const hosts = [...body.matchAll(/SET realmlist "([^"]+)"/g)].map((m) => m[1]);
    expect(hosts).toEqual(["portal.example", "portal.example", "portal.example"]);
  });
});

describe("launcherBat(纯函数)", () => {
  it("三条 realmlist 均指向传入主机;换主机只有这三行变化", () => {
    const lines = launcherBat("portal.example").split("\n");
    const other = launcherBat("portal-beta.example").split("\n");
    expect(lines).toHaveLength(8);
    expect(lines[0]).toBe('@echo y | rd /s "Cache"');
    expect(lines.slice(1, 4).every((l) => l.includes('SET realmlist "portal.example" > Data\\'))).toBe(
      true,
    );
    expect(other[1]).toBe('@echo SET realmlist "portal-beta.example" > Data\\zhCN\\realmlist.wtf');
    expect(lines.slice(4)).toEqual(other.slice(4));
    expect(lines.slice(-3)).toEqual(["goto end", "", ""]);
  });
});
