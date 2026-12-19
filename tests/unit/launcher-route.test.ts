import { describe, expect, it } from "vitest";
import { GET } from "@/app/download/login.bat/route";
import { LAUNCHER_BAT } from "@/constants/launcher";

describe("登录器下载路由(/download/login.bat)", () => {
  it("当匿名 GET 时应返回真实登录器脚本并带附件下载头", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="login.bat"');
    const body = await res.text();
    expect(body).toBe(LAUNCHER_BAT);
    // 与生产 wow_wrapper 的 login.bat 逐字节一致,防止误改脚本内容
    expect(new TextEncoder().encode(body).length).toBe(219);
    expect(body).toContain('@echo SET realmlist "portal.example" > Data\\zhCN\\realmlist.wtf');
    expect(body).toContain("start wow.exe");
    expect(body.endsWith("goto end\n\n")).toBe(true);
  });
});
