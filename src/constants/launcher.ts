/**
 * 登录器批处理脚本:清客户端 Cache、把三个语种目录的 realmlist 指向站点主机名并启动客户端。
 * 主机名由调用方传入(取 system_config 的 app.url):站点地址只存配置,换环境只改配置。
 * 用数组 join 保留末尾空行(模板字符串的尾随换行易被格式化器吃掉)。
 */
export function launcherBat(realmlistHost: string): string {
  return [
    '@echo y | rd /s "Cache"',
    `@echo SET realmlist "${realmlistHost}" > Data\\zhCN\\realmlist.wtf`,
    `@echo SET realmlist "${realmlistHost}" > Data\\zhTW\\realmlist.wtf`,
    `@echo SET realmlist "${realmlistHost}" > Data\\zhUS\\realmlist.wtf`,
    "start wow.exe",
    "goto end",
    "",
    "",
  ].join("\n");
}
