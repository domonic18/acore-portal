"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { errorMessage, requestJson } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * 首页设置(form api-admin 契约):PUT /api/admin/settings group=home 带
 * carouselIntervalSec(1-60 秒)与 redirectUrl(首页跳转地址);其余 home 字段
 * 缺省=服务端保持现值,与成就嵌入表单互不覆写。保存即 reloadSystemConfig 热生效。
 */
export function CarouselSettingsForm({
  initial,
}: {
  initial: { carouselIntervalSec: number; redirectUrl: string };
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [sec, setSec] = useState(String(initial.carouselIntervalSec));
  const [redirectUrl, setRedirectUrl] = useState(initial.redirectUrl);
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
          values: { carouselIntervalSec: sec.trim(), redirectUrl: redirectUrl.trim() },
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
        首页轮播自动切换间隔(1-60 秒),物料仅一张时不轮播;首页跳转地址留空 =
        显示门户首页,填写后打开首页即跳转到该地址(如数据库站)。
      </p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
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
        <Button type="submit" variant="primary" disabled={busy || !hydrated}>
          保存
        </Button>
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
