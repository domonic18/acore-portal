import "server-only";
import { probeFeishuChat } from "./feishu-client";

/** 后台「测试连接」候选参数探测(只读探针:拉 token + 查群名,不发测试消息、不落库) */
export async function probeSupportFeishuCandidate(params: {
  appId: string;
  appSecret: string;
  chatId: string;
}): Promise<{ ok: boolean; message: string }> {
  if (!params.appId || !params.appSecret || !params.chatId) {
    return { ok: false, message: "请先填写 appId、appSecret 与客服群 chatId 后再测试" };
  }
  const startedAt = Date.now();
  try {
    const { chatName } = await probeFeishuChat({
      appId: params.appId,
      appSecret: params.appSecret,
      chatId: params.chatId,
      verificationToken: "",
      encryptKey: "",
    });
    return {
      ok: true,
      message: `连接成功(耗时 ${Date.now() - startedAt}ms),已识别群「${chatName}」`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "连接飞书失败";
    return { ok: false, message: msg };
  }
}
