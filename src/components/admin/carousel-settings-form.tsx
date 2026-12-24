"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { errorMessage, requestJson } from "@/lib/api-client";
import { parsePathPrefixes } from "@/lib/top-level-redirect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckRow } from "@/components/admin/settings-forms/common";

/**
 * 首页设置(form api-admin 契约):PUT /api/admin/settings group=home 带
 * carouselIntervalSec(1-60 秒)、redirectUrl(跳转地址)、siteRedirect(全站跳转)与
 * siteRedirectAllow(不跳转的路径);其余 home 字段缺省=服务端保持现值,与成就嵌入
 * 表单互不覆写。保存即 reloadSystemConfig 热生效。
 */
export function CarouselSettingsForm({
  initial,
}: {
  initial: {
    carouselIntervalSec: number;
    redirectUrl: string;
    siteRedirect: boolean;
    siteRedirectAllow: string;
  };
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [sec, setSec] = useState(String(initial.carouselIntervalSec));
  const [redirectUrl, setRedirectUrl] = useState(initial.redirectUrl);
  const [siteRedirect, setSiteRedirect] = useState(initial.siteRedirect);
  // 存库是换行拼接,单行输入框按逗号展示
  const [allow, setAllow] = useState(parsePathPrefixes(initial.siteRedirectAllow).join(", "));
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setOk(false);
    setError(null);
    try {
      await requestJson("/api/admin/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          group: "home",
          values: {
            carouselIntervalSec: sec.trim(),
            redirectUrl: redirectUrl.trim(),
            siteRedirect,
            siteRedirectAllow: parsePathPrefixes(allow).join("\n"),
          },
        }),
      });
      setOk(true);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-foreground">首页设置(轮播 / 跳转)</h2>
      <p className="text-xs text-faint-foreground">
        首页轮播自动切换间隔(1-60 秒),物料仅一张时不轮播。跳转地址留空 = 显示门户首页;
        填写后未开「全站跳转」时仅首页跳转,开启后除后台、登录相关页与「不跳转的路径」外,
        所有页面打开即跳转到该地址(如数据库站)。
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            轮播间隔(秒)
            <Input
              type="number"
              value={sec}
              onChange={(e) => setSec(e.target.value)}
              className="w-24 py-1"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            首页跳转地址
            <Input
              data-testid="settings-field-home-redirectUrl"
              type="text"
              value={redirectUrl}
              onChange={(e) => setRedirectUrl(e.target.value)}
              placeholder="留空 = 显示门户首页"
              className="w-72 py-1"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <CheckRow
            label="全站跳转"
            hint="跳转地址留空则本开关不生效"
            testid="settings-field-home-siteRedirect"
            checked={siteRedirect}
            onChange={setSiteRedirect}
          />
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            不跳转的路径
            <Input
              data-testid="settings-field-home-siteRedirectAllow"
              type="text"
              value={allow}
              onChange={(e) => setAllow(e.target.value)}
              placeholder="/forum, /news, /post, /account"
              className="w-72 py-1"
            />
            <span className="text-faint-foreground">
              英文逗号分隔的路径前缀(含子路径);后台与登录 / 找回 / 重置密码页始终不跳转
            </span>
          </label>
          <Button type="submit" variant="primary" disabled={busy || !hydrated}>
            保存
          </Button>
        </div>
      </form>
      {ok && <p className="text-xs text-success">已保存,首页即时生效。</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
