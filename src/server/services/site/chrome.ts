import "server-only";
import { cookies } from "next/headers";
import { SITE_NAV, type SiteNavItem } from "@/constants/navigation";
import { SESSION } from "@/constants/session";
import { ADMIN_ROLE } from "@/constants/roles";
import { USER_GROUP_KEY } from "@/constants/user-group";
import { getSessionFromToken } from "@/lib/auth/session";
import { getConfig, getWowdbConfig } from "@/lib/config";
import { prisma } from "@/lib/db";
import { getBalance } from "@/server/services/shared/ledger";
import { getActiveTheme } from "@/server/services/site/theme";

export type SiteHeaderView = {
  items: readonly SiteNavItem[];
  /** 登录态头像名(昵称优先,空则用户名);未登录为空串 */
  avatarName: string;
  authed: boolean;
  /** 管理员:页头头像下拉给出「进入后台」快捷入口(#97) */
  isAdmin: boolean;
  points: number;
  logoUrl: string;
  /** 注册总闸(低调模式):false = 页头不出「注册」入口;配置不可用时按关闭降级 */
  registerEnabled: boolean;
};

export type SiteFooterView = {
  /** 站点名(页脚版权行首段) */
  name: string;
  /** 站点副标题(留空=页脚不渲染该段) */
  tagline: string | null;
  icp: string | null;
  copyrightEn: string | null;
};

/** 全站页脚取数(FR-204):站点名/副标题/备案号/英文版权声明(留空不渲染) */
export async function getSiteFooterView(): Promise<SiteFooterView> {
  const site = await getConfig()
    .then((c) => c.site)
    .catch(() => null);
  return {
    name: site?.name || "",
    tagline: site?.tagline || null,
    icp: site?.icp || null,
    copyrightEn: site?.copyrightEn || null,
  };
}

/**
 * 全站页头取数(FR-201/203/312 相关):按登录态过滤 authOnly 菜单、
 * 按赞助者成员资格过滤 sponsorOnly 菜单(用户组门;管理员免门控)、
 * 用户头像名(昵称优先)、积分 chip 与页头 logo。交互在 header-client。
 */
export async function getSiteHeaderView(): Promise<SiteHeaderView> {
  const token = cookies().get(SESSION.ACCESS_COOKIE)?.value;
  const session = await getSessionFromToken(token).catch(() => null);
  const [user, points, theme, registerEnabled] = await Promise.all([
    session
      ? prisma.user
          .findUnique({
            where: { id: BigInt(session.userId) },
            // 成员资格随同一次用户查询取回(顺带过滤页头「积分商店」),不另发一轮回环
            select: {
              nickname: true,
              username: true,
              groupMemberships: {
                where: { group: { key: USER_GROUP_KEY.SPONSOR } },
                select: { id: true },
              },
            },
          })
          .catch(() => null)
      : null,
    session ? getBalance(BigInt(session.userId)).catch(() => 0) : 0,
    getActiveTheme(),
    getConfig()
      .then((c) => c.security.registerEnabled)
      .catch(() => false),
  ]);
  const shopAccess = session?.role === ADMIN_ROLE || (user?.groupMemberships.length ?? 0) > 0;
  // 「游戏数据库」外链:地址来自配置;未接入该站 ⇒ 该项整个不出现在导航里
  const wowdb = await getWowdbConfig().catch(() => undefined);
  const items = SITE_NAV.filter(
    (n) => (!n.authOnly || session) && (!n.sponsorOnly || shopAccess),
  ).map((n) =>
    n.children
      ? {
          ...n,
          children: n.children
            .map((c) =>
              c.feature === "wowdb"
                ? wowdb
                  ? { ...c, href: wowdb.baseUrl }
                  : null
                : c,
            )
            .filter((c): c is NonNullable<typeof c> => c !== null),
        }
      : n,
  );
  return {
    items,
    // 头像口径:名字缩略图(与账号总览一致),不做随机角色图(60s 一换且两处不一致)
    avatarName: user?.nickname || user?.username || "",
    authed: !!session,
    // 后台入口仅 admin 可见(/admin 由 requireAdmin 把关,moderator 不可达)
    isAdmin: session?.role === "admin",
    points,
    // logo 走主题槽(主题槽 → appearance 通用 logo → 内置),整页预览随之切换;
    // 页面背景与页头背景同由主题变量驱动
    logoUrl: theme.assets.logoUrl || "/logo.png",
    registerEnabled,
  };
}
